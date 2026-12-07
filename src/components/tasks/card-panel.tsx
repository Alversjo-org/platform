import Link from 'next/link';
import type { Role } from '@/db/schema';
import { CardActivity } from '@/components/tasks/card/card-activity';
import { CardAttachments } from '@/components/tasks/card/card-attachments';
import { CardChecklist } from '@/components/tasks/card/card-checklist';
import { CardComments } from '@/components/tasks/card/card-comments';
import { CardAssignee } from '@/components/tasks/card/card-assignee';
import { CardDelete } from '@/components/tasks/card/card-delete';
import { CardDeletedBanner } from '@/components/tasks/card/card-deleted-banner';
import { CardDetails } from '@/components/tasks/card/card-details';
import { CardDue } from '@/components/tasks/card/card-due';
import { CardHeader } from '@/components/tasks/card/card-header';
import { CardLabels } from '@/components/tasks/card/card-labels';
import type { PointFeatureOption } from '@/components/tasks/card/pin-picker';
import { CardPlace } from '@/components/tasks/card/card-place';
import { CardStatus } from '@/components/tasks/card/card-status';
import type { BoardCard } from '@/lib/tasks/board';
import type { CardDetail } from '@/lib/tasks/card';
import { dueState } from '@/lib/tasks/due';

const frame = 'fixed inset-y-0 right-0 z-50 flex w-full flex-col overflow-y-auto bg-background shadow-xl md:w-[480px] md:border-l';

function Shell({ close, label, actions, children }: { close: string; label: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <>
      <Link href={close} aria-label="Close card" tabIndex={-1} className="fixed inset-0 z-40 hidden bg-black/40 md:block" />
      <aside role="dialog" aria-modal="true" aria-label={label} className={frame}>
        <div className="flex items-center justify-between border-b p-4">
          <h2 className="text-lg font-semibold">Card</h2>
          <div className="flex items-center gap-2">
            {actions}
            <Link href={close} className="rounded-md border px-3 py-1 text-sm hover:bg-muted">Close</Link>
          </div>
        </div>
        <div className="flex flex-col gap-5 p-4">{children}</div>
      </aside>
    </>
  );
}

export function CardPanel({ backHref, closeHref, pointFeatures = [], detail, viewer, nameOf, error, confirmLabelId = null, now = new Date() }: {
  /** The board URL with this card open and the current view/filters; carried by every form. */
  backHref: string;
  /** The same board URL without the card: the Close link, and where "Delete task" returns to. */
  closeHref: string;
  /** Point-shaped map features to pin the task to; loaded only when a card is open. */
  pointFeatures?: PointFeatureOption[];
  detail: CardDetail | null;
  viewer: { id: string; roles: Role[] };
  nameOf: (userId: string | null) => string | null;
  error?: string;
  confirmLabelId?: string | null;
  now?: Date;
}) {
  if (!detail) {
    return (
      <Shell close={closeHref} label="Task not found">
        <p>Task not found</p>
      </Shell>
    );
  }
  const { task } = detail;
  const deleted = task.deletedAt !== null;
  const { details, ...taskFields } = task;
  const card: BoardCard = {
    ...taskFields,
    labels: detail.labels,
    checklistDone: detail.checklist.filter((i) => i.done).length,
    checklistTotal: detail.checklist.length,
    commentCount: detail.comments.length,
    attachmentCount: detail.attachments.length,
    dueState: task.status === 'done' ? 'none' : dueState(task.dueDate, now),
    placeLabel: detail.placeLabel,
    hasDetails: details !== null,
  };
  const here = backHref;
  const confirmHref = (labelId: string) => `${here}&confirmLabel=${encodeURIComponent(labelId)}`;

  return (
    <Shell close={closeHref} label={task.description} actions={deleted ? null : <CardDelete taskId={task.id} boardHref={closeHref} />}>
      {error && <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-2 text-sm text-destructive">{error}</p>}
      {deleted && task.deletedAt && (
        <CardDeletedBanner backHref={backHref} taskId={task.id} deletedAt={task.deletedAt} deletedByName={nameOf(task.deletedByUserId)} />
      )}
      {deleted ? (
        <>
          <p className="whitespace-pre-wrap">{task.description}</p>
          {task.details && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{task.details}</p>}
        </>
      ) : (
        <>
          <CardHeader backHref={backHref} task={task} />
          <CardDetails backHref={backHref} task={task} />
          <CardStatus backHref={backHref} task={task} />
          <CardAssignee backHref={backHref} task={task} me={viewer.id} assigneeName={nameOf(task.assigneeUserId)} />
          <CardPlace backHref={backHref} taskId={task.id} placeLabel={detail.placeLabel} features={pointFeatures} />
          <CardLabels
            backHref={backHref}
            taskId={task.id}
            labels={detail.labels}
            allLabels={detail.allLabels}
            viewer={viewer}
            confirmDeleteLabelHref={confirmHref}
            confirmingLabelId={confirmLabelId}
          />
          <CardDue backHref={backHref} card={card} />
          <CardChecklist backHref={backHref} taskId={task.id} items={detail.checklist} />
          <CardAttachments backHref={backHref} taskId={task.id} attachments={detail.attachments} legacyImageUrl={task.imageUrl} nameOf={nameOf} />
          <CardComments backHref={backHref} taskId={task.id} comments={detail.comments} viewer={viewer} />
          <CardActivity activity={detail.activity} nameOf={nameOf} />
        </>
      )}
    </Shell>
  );
}
