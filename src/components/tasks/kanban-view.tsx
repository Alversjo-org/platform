'use client';

import { moveTaskAction } from '@/app/tasks/card-actions';
import { KanbanBoard } from '@/components/board/kanban-board';
import type { BoardCard } from '@/lib/tasks/board';
import { STATUS_COLUMNS, type Move } from '@/lib/tasks/board-view-model';
import { KanbanCard } from './kanban-card';

async function saveMove(move: Move) {
  const fd = new FormData();
  fd.set('taskId', move.id);
  fd.set('status', move.status);
  fd.set('afterTaskId', move.afterTaskId ?? '');
  await moveTaskAction(fd);
}

export function KanbanView({ cards, canWrite, hrefs, assignees }: {
  cards: BoardCard[];
  canWrite: boolean;
  /** Card id -> board link that opens the card (built by the page; functions cannot cross to a client component). */
  hrefs: Record<string, string>;
  /** Card id -> assignee name already passed through `visibleName`, or null. */
  assignees: Record<string, string | null>;
}) {
  return (
    <KanbanBoard
      cards={cards}
      columns={STATUS_COLUMNS}
      moveLabel={(c) => c.description}
      renderCard={(c, onLinkClick) => (
        <KanbanCard card={c} href={hrefs[c.id] ?? '/tasks'} assignee={assignees[c.id] ?? null} onLinkClick={onLinkClick} />
      )}
      onMove={saveMove}
      errorText="Could not move the task. Please try again."
      notice={!canWrite && (
        <p className="mb-2 text-sm text-muted-foreground">You&apos;ll be asked to show your name when you first make a change.</p>
      )}
    />
  );
}
