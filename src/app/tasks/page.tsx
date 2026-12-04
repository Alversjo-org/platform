import { AppShell } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { getDb } from '@/db';
import type { Task, TaskStatus } from '@/db/schema';
import { inArray } from 'drizzle-orm';
import { schema } from '@/db';
import { visibleName } from '@/lib/members/privacy';
import { requirePaidMember } from '@/lib/session';
import Link from 'next/link';
import { listDeletedTasks, listTasks } from '@/lib/tasks/service';
import { claimTaskAction, createTaskAction, deleteTaskAction, releaseTaskAction, restoreTaskAction, updateTaskStatusAction } from './actions';

export const dynamic = 'force-dynamic';

const COLUMNS: { status: TaskStatus; label: string }[] = [
  { status: 'backlog', label: 'Backlog' },
  { status: 'doing', label: 'Doing' },
  { status: 'done', label: 'Done' },
];

const selectClass = 'h-8 rounded-md border bg-background px-2 text-sm';

const DELETED_PAGE = 10;

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ deleted?: string }> }) {
  const user = await requirePaidMember();
  const { deleted } = await searchParams;
  // `?deleted=10` opens the deleted list with that many rows; "Show more" raises it by 10.
  const deletedCount = deleted === undefined ? 0 : Math.min(Math.max(Math.floor(Number(deleted)) || DELETED_PAGE, DELETED_PAGE), 500);
  const db = await getDb();
  const tasks = await listTasks(db, { projectId: null });
  const deletedRows = deletedCount > 0 ? await listDeletedTasks(db, { limit: deletedCount + 1 }) : [];
  const hasMoreDeleted = deletedRows.length > deletedCount;
  const deletedTasks = deletedRows.slice(0, deletedCount);
  // Only the people the tasks mention are loaded, and their names are shown only if they are
  // public members (or you are them, or you manage members). Everyone else is "A member".
  const ids = [...new Set([...tasks, ...deletedTasks].flatMap((t) => [t.assigneeUserId, t.createdByUserId, t.deletedByUserId]).filter((id): id is string => !!id))];
  const people = ids.length
    ? await db.select({ id: schema.user.id, name: schema.user.name, nickname: schema.user.nickname, email: schema.user.email, isPublicMember: schema.user.isPublicMember })
      .from(schema.user).where(inArray(schema.user.id, ids))
    : [];
  const nameOf = (id: string | null) => (id ? visibleName(user, people.find((x) => x.id === id)) : null);

  return (
    <AppShell user={user}>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">Tasks</h1>
        {deletedCount === 0 && (
          <Button nativeButton={false} size="sm" variant="outline" render={<Link href={`/tasks?deleted=${DELETED_PAGE}`} />}>Deleted tasks</Button>
        )}
      </div>
      <form action={createTaskAction} className="mb-6 flex flex-wrap items-end gap-2">
        <label className="flex min-w-60 flex-1 flex-col gap-1 text-sm">
          New task
          <input name="description" required placeholder="What needs doing?" className="h-8 rounded-md border bg-background px-2" />
        </label>
        <label className="flex items-center gap-2 pb-1 text-sm">
          <input type="checkbox" name="assignToMe" /> Assign to me
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Image
          <input type="file" name="image" accept="image/*" className="text-sm" />
        </label>
        <Button type="submit">Add task</Button>
      </form>
      <div className="grid gap-4 md:grid-cols-3">
        {COLUMNS.map((col) => (
          <section key={col.status}>
            <h2 className="mb-2 font-medium">{col.label}</h2>
            <div className="flex flex-col gap-2">
              {tasks.filter((t) => t.status === col.status).map((t) => (
                <TaskCard key={t.id} task={t} me={user.id} assignee={nameOf(t.assigneeUserId)} creator={nameOf(t.createdByUserId)} />
              ))}
            </div>
          </section>
        ))}
      </div>
      {deletedCount > 0 && (
        <section className="mt-8" aria-label="Deleted tasks">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-medium">Deleted tasks</h2>
            <Button nativeButton={false} size="sm" variant="ghost" render={<Link href="/tasks" />}>Hide</Button>
          </div>
          {deletedTasks.length === 0 && <p className="text-sm text-muted-foreground">Nothing has been deleted.</p>}
          <ul className="flex flex-col gap-2">
            {deletedTasks.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
                <div className="min-w-0">
                  <p className="whitespace-pre-wrap">{t.description}</p>
                  <p className="text-xs text-muted-foreground">
                    Deleted {t.deletedAt?.toLocaleString('en-GB', { timeZone: 'Europe/Stockholm' })} by {nameOf(t.deletedByUserId) ?? 'a member'}
                  </p>
                </div>
                <form action={restoreTaskAction}>
                  <input type="hidden" name="taskId" value={t.id} />
                  <Button type="submit" size="sm" variant="outline">Restore</Button>
                </form>
              </li>
            ))}
          </ul>
          {hasMoreDeleted && (
            <Button nativeButton={false} size="sm" variant="outline" className="mt-3" render={<Link href={`/tasks?deleted=${deletedCount + DELETED_PAGE}`} />}>
              Show 10 more
            </Button>
          )}
        </section>
      )}
    </AppShell>
  );
}

function TaskCard({ task, me, assignee, creator }: { task: Task; me: string; assignee: string | null; creator: string | null }) {
  return (
    <div className="rounded-lg border p-3 text-sm">
      <p className="mb-1 whitespace-pre-wrap">{task.description}</p>
      {task.imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={task.imageUrl} alt="" className="mb-2 max-h-40 rounded-md object-cover" />
      )}
      <p className="mb-2 text-xs text-muted-foreground">{assignee ?? 'Unassigned'} · added by {creator}</p>
      <div className="flex flex-wrap items-center gap-2">
        <form action={updateTaskStatusAction} className="flex gap-1">
          <input type="hidden" name="taskId" value={task.id} />
          <select name="status" defaultValue={task.status} className={selectClass} aria-label="Status">
            {COLUMNS.map((c) => <option key={c.status} value={c.status}>{c.label}</option>)}
          </select>
          <Button type="submit" size="sm" variant="outline">Move</Button>
        </form>
        {task.assigneeUserId === me ? (
          <form action={releaseTaskAction}>
            <input type="hidden" name="taskId" value={task.id} />
            <Button type="submit" size="sm" variant="outline">Unassign me</Button>
          </form>
        ) : !task.assigneeUserId && (
          <form action={claimTaskAction}>
            <input type="hidden" name="taskId" value={task.id} />
            <Button type="submit" size="sm" variant="outline">Assign to me</Button>
          </form>
        )}
        <form action={deleteTaskAction}>
          <input type="hidden" name="taskId" value={task.id} />
          <Button type="submit" size="sm" variant="destructive">Delete</Button>
        </form>
      </div>
    </div>
  );
}
