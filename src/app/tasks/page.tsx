import { CardPanel } from '@/components/tasks/card-panel';
import { AppShell } from '@/components/app-shell';
import { FilterBar } from '@/components/tasks/filter-bar';
import { KanbanView } from '@/components/tasks/kanban-view';
import { ListView } from '@/components/tasks/list-view';
import { ViewSwitcher } from '@/components/tasks/view-switcher';
import { Button } from '@/components/ui/button';
import { getDb, schema } from '@/db';
import { inArray } from 'drizzle-orm';
import { visibleName } from '@/lib/members/privacy';
import { isPublicMember, requirePaidMember } from '@/lib/session';
import Link from 'next/link';
import { boardHref, getBoard, parseBoardFilters } from '@/lib/tasks/board';
import { parseSort, resolveAssignee } from '@/lib/tasks/board-view-model';
import { getCardDetail } from '@/lib/tasks/card';
import { FEATURE_KINDS } from '@/lib/map/feature-kinds';
import { listMapFeatures, toMapFeatureData } from '@/lib/map/features';
import { listDeletedTasks } from '@/lib/tasks/service';
import { createTaskAction, restoreTaskAction } from './actions';

export const dynamic = 'force-dynamic';

const DELETED_PAGE = 10;

/** `href` (a board link) with one more query parameter. */
function withParam(href: string, key: string, value: string | number): string {
  return `${href}${href.includes('?') ? '&' : '?'}${key}=${value}`;
}

export default async function TasksPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePaidMember();
  const sp = await searchParams;
  const filters = parseBoardFilters(resolveAssignee(sp));
  const sort = parseSort(sp.sort);
  const deletedParam = Array.isArray(sp.deleted) ? sp.deleted[0] : sp.deleted;
  // `?deleted=10` opens the deleted list with that many rows; "Show more" raises it by 10.
  const deletedCount = deletedParam === undefined ? 0 : Math.min(Math.max(Math.floor(Number(deletedParam)) || DELETED_PAGE, DELETED_PAGE), 500);
  const db = await getDb();
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const cardId = one(sp.card)?.trim() || null;
  const error = one(sp.error);
  const confirmLabel = one(sp.confirmLabel) ?? null;
  const [{ cards, doneHidden, places, labels }, canWrite, deletedRows, detail, mapFeatures] = await Promise.all([
    getBoard(db, filters, user.id, new Date()),
    isPublicMember(user.id),
    deletedCount > 0 ? listDeletedTasks(db, { limit: deletedCount + 1 }) : Promise.resolve([]),
    cardId ? getCardDetail(db, cardId) : Promise.resolve(null),
    // Only needed by the pin picker in an open card.
    cardId ? listMapFeatures(db) : Promise.resolve([]),
  ]);
  const pointFeatures = toMapFeatureData(mapFeatures)
    .filter((f) => FEATURE_KINDS[f.kind].shape === 'point')
    .map((f) => ({ id: f.id, label: f.name.trim() || FEATURE_KINDS[f.kind].label }));
  const hasMoreDeleted = deletedRows.length > deletedCount;
  const deletedTasks = deletedRows.slice(0, deletedCount);
  // Only the people the tasks mention are loaded, and their names are shown only if they are
  // public members (or you are them, or you manage members). Everyone else is "A member".
  const cardPeople = detail ? [...detail.activity.map((a) => a.actorUserId), ...detail.attachments.map((a) => a.uploadedByUserId)] : [];
  const ids = [...new Set([
    ...[...cards, ...deletedTasks, ...(detail ? [detail.task] : [])].flatMap((t) => [t.assigneeUserId, t.createdByUserId, t.deletedByUserId]),
    ...cardPeople,
  ].filter((id): id is string => !!id))];
  const people = ids.length
    ? await db.select({ id: schema.user.id, name: schema.user.name, nickname: schema.user.nickname, email: schema.user.email, isPublicMember: schema.user.isPublicMember })
      .from(schema.user).where(inArray(schema.user.id, ids))
    : [];
  const nameOf = (id: string | null) => (id ? visibleName(user, people.find((x) => x.id === id)) : null);
  const here = boardHref(filters);
  // The board as it is now (view, filters, sort) without the card: Close, and where deleting a card returns to.
  const closeHref = sort ? withParam(here, 'sort', sort) : here;

  return (
    <AppShell user={user}>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">Tasks</h1>
        {deletedCount === 0 && (
          <Button nativeButton={false} size="sm" variant="outline" render={<Link href={withParam(here, 'deleted', DELETED_PAGE)} />}>Deleted tasks</Button>
        )}
      </div>
      {!canWrite && filters.view !== 'kanban' && (
        <p className="-mt-2 mb-4 text-sm text-muted-foreground">You&apos;ll be asked to show your name the first time you change something here.</p>
      )}
      {!cardId && error && (
        <p role="alert" className="mb-4 rounded-md border border-destructive/50 bg-destructive/10 p-2 text-sm text-destructive">{error}</p>
      )}
      <form action={createTaskAction} className="mb-6 flex flex-wrap items-end gap-2">
        <input type="hidden" name="back" value={closeHref} />
        <label className="flex min-w-60 flex-1 flex-col gap-1 text-sm">
          New task
          <input name="description" required maxLength={500} placeholder="What needs doing?" className="h-8 rounded-md border bg-background px-2" />
        </label>
        <label className="flex items-center gap-2 pb-1 text-sm">
          <input type="checkbox" name="assignToMe" /> Assign to me
        </label>
        <Button type="submit">Add task</Button>
      </form>
      <div className="mb-4 flex flex-col gap-3">
        <ViewSwitcher filters={filters} />
        <FilterBar filters={filters} places={places} labels={labels} />
      </div>
      {filters.view === 'kanban' ? (
        <KanbanView
          cards={cards}
          canWrite={canWrite}
          hrefs={Object.fromEntries(cards.map((c) => [c.id, boardHref(filters, c.id)]))}
          assignees={Object.fromEntries(cards.map((c) => [c.id, nameOf(c.assigneeUserId)]))}
        />
      ) : (
        <ListView cards={cards} filters={filters} sort={sort} me={user.id} nameOf={nameOf} />
      )}
      {doneHidden > 0 && (
        <p className="mt-4 text-sm">
          <Link href={boardHref({ ...filters, showAllDone: true })} className="underline">Show all {doneHidden + cards.filter((c) => c.status === 'done').length} done</Link>
        </p>
      )}
      {deletedCount > 0 && (
        <section className="mt-8" aria-label="Deleted tasks">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-medium">Deleted tasks</h2>
            <Button nativeButton={false} size="sm" variant="ghost" render={<Link href={here} />}>Hide</Button>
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
                  <input type="hidden" name="back" value={withParam(here, 'deleted', deletedCount)} />
                  <input type="hidden" name="taskId" value={t.id} />
                  <Button type="submit" size="sm" variant="outline">Restore</Button>
                </form>
              </li>
            ))}
          </ul>
          {hasMoreDeleted && (
            <Button nativeButton={false} size="sm" variant="outline" className="mt-3" render={<Link href={withParam(here, 'deleted', deletedCount + DELETED_PAGE)} />}>
              Show 10 more
            </Button>
          )}
        </section>
      )}
      {cardId && <CardPanel pointFeatures={pointFeatures} backHref={`${boardHref(filters, cardId)}${sort ? `&sort=${sort}` : ''}`} closeHref={closeHref} detail={detail} viewer={user} nameOf={nameOf} error={error} confirmLabelId={confirmLabel} />}
    </AppShell>
  );
}
