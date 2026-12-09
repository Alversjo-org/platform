'use client';

import { moveFeedbackAction } from '@/app/feedback/actions';
import { KanbanBoard } from '@/components/board/kanban-board';
import type { FeedbackCard } from '@/lib/feedback/board';
import { FEEDBACK_COLUMNS } from '@/lib/feedback/labels';
import type { Move } from '@/lib/tasks/board-view-model';
import { FeedbackCardBody } from './feedback-card-body';

async function saveMove(move: Move<FeedbackCard['status']>) {
  const fd = new FormData();
  fd.set('feedbackId', move.id);
  fd.set('status', move.status);
  fd.set('afterId', move.afterTaskId ?? '');
  await moveFeedbackAction(fd);
}

/**
 * New, Planned, Doing, Done; dragging between columns changes the status. Won't do needs a reason,
 * so it is not a column (it is set from the card panel). Same board as the task board.
 */
export function FeedbackKanban({ cards, hrefs }: {
  cards: FeedbackCard[];
  /** Card id -> board link that opens it (built by the page). */
  hrefs: Record<string, string>;
}) {
  return (
    <KanbanBoard
      cards={cards}
      columns={FEEDBACK_COLUMNS}
      moveLabel={(c) => c.bodyPreview.slice(0, 60)}
      renderCard={(c, onLinkClick) => <FeedbackCardBody card={c} href={hrefs[c.id] ?? '/feedback'} onLinkClick={onLinkClick} />}
      onMove={saveMove}
      errorText="Could not move the feedback. Please try again."
    />
  );
}
