import Link from 'next/link';
import { CardAssignee } from '@/components/tasks/card/card-assignee';
import { CardDeletedBanner } from '@/components/tasks/card/card-deleted-banner';
import { CardDue } from '@/components/tasks/card/card-due';
import { CardHeader } from '@/components/tasks/card/card-header';
import { CardLabels } from '@/components/tasks/card/card-labels';
import { CardPlace } from '@/components/tasks/card/card-place';
import { CardStatus } from '@/components/tasks/card/card-status';
import { boardHref, type BoardCard, type BoardFilters } from '@/lib/tasks/board';
import type { CardDetail } from '@/lib/tasks/card';
import { dueState } from '@/lib/tasks/due';

const frame = 'fixed inset-y-0 right-0 z-50 flex w-full flex-col overflow-y-auto bg-background shadow-xl md:w-[480px] md:border-l';

function Shell({ filters, label, children }: { filters: BoardFilters; label: string; children: React.ReactNode }) {
  const close = boardHref(filters);
  return (
    <>
      <Link href={close} aria-label="Close card" tabIndex={-1} className="fixed inset-0 z-40 hidden bg-black/40 md:block" />
      <aside role="dialog" aria-modal="true" aria-label={label} className={frame}>
        <div className="flex items-center justify-between border-b p-4">
          <h2 className="text-lg font-semibold">Card</h2>
          <Link href={close} className="rounded-md border px-3 py-1 text-sm hover:bg-muted">Close</Link>
        </div>
        <div className="flex flex-col gap-5 p-4">{children}</div>
      </aside>
    </>
  );
}

export function CardPanel({ detail, filters, viewer, nameOf, error, confirmLabelId = null, now = new Date() }: {
  detail: CardDetail | null;
  filters: BoardFilters;
  viewer: { id: string; roles: string[] };
  nameOf: (userId: string | null) => string | null;
  error?: string;
  confirmLabelId?: string | null;
  now?: Date;
}) {
  if (!detail) {
    return (
      <Shell filters={filters} label="Task not found">
        <p>Task not found</p>
      </Shell>
    );
  }
  const { task } = detail;
  const deleted = task.deletedAt !== null;
  const card: BoardCard = {
    ...task,
    labels: detail.labels,
    checklistDone: detail.checklist.filter((i) => i.done).length,
    checklistTotal: detail.checklist.length,
    commentCount: detail.comments.length,
    attachmentCount: detail.attachments.length,
    dueState: task.status === 'done' ? 'none' : dueState(task.dueDate, now),
    placeLabel: detail.placeLabel,
  };
  const here = boardHref(filters, task.id);
  const confirmHref = (labelId: string) => `${here}&confirmLabel=${encodeURIComponent(labelId)}`;

  return (
    <Shell filters={filters} label={task.description}>
      {error && <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-2 text-sm text-destructive">{error}</p>}
      {deleted && task.deletedAt && (
        <CardDeletedBanner taskId={task.id} deletedAt={task.deletedAt} deletedByName={nameOf(task.deletedByUserId)} />
      )}
      {deleted ? (
        <p className="whitespace-pre-wrap">{task.description}</p>
      ) : (
        <>
          <CardHeader task={task} />
          <CardStatus task={task} />
          <CardAssignee task={task} me={viewer.id} assigneeName={nameOf(task.assigneeUserId)} />
          <CardPlace taskId={task.id} placeLabel={detail.placeLabel} />
          <CardLabels
            taskId={task.id}
            labels={detail.labels}
            allLabels={detail.allLabels}
            viewer={viewer}
            confirmDeleteLabelHref={confirmHref}
            confirmingLabelId={confirmLabelId}
          />
          <CardDue card={card} />
          {/* Task 16b slots: checklist, attachments, comments, activity render from `detail` here. */}
          <div data-slot="checklist" />
          <div data-slot="attachments" />
          <div data-slot="comments" />
          <div data-slot="activity" />
        </>
      )}
    </Shell>
  );
}
