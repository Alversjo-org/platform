'use client';

import { unstable_rethrow } from 'next/navigation';
import { useId, useOptimistic, useRef, useState, useTransition } from 'react';
import {
  closestCorners, DndContext, KeyboardSensor, PointerSensor, TouchSensor, useDroppable, useSensor, useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { moveFeedbackAction } from '@/app/feedback/actions';
import type { FeedbackStatus } from '@/db/schema';
import type { FeedbackCard } from '@/lib/feedback/board';
import { FEEDBACK_COLUMNS } from '@/lib/feedback/labels';
import { computeDrop } from '@/lib/tasks/board-view-model';
import { FeedbackCardBody } from './feedback-card-body';

type ColumnStatus = (typeof FEEDBACK_COLUMNS)[number]['status'];
type Move = { id: string; status: ColumnStatus; afterId: string | null };

/** Moves one card in the flat, display-ordered list (same as the task board). */
function applyMove(cards: FeedbackCard[], m: Move): FeedbackCard[] {
  const card = cards.find((c) => c.id === m.id);
  if (!card) return cards;
  const rest = cards.filter((c) => c.id !== m.id);
  const moved = { ...card, status: m.status as FeedbackStatus };
  const after = m.afterId ? rest.findIndex((c) => c.id === m.afterId) : -1;
  let at: number;
  if (after >= 0) at = after + 1;
  else {
    const first = rest.findIndex((c) => c.status === m.status);
    at = first >= 0 ? first : rest.length;
  }
  return [...rest.slice(0, at), moved, ...rest.slice(at)];
}

function SortableCard({ card, href, justDragged }: { card: FeedbackCard; href: string; justDragged: React.RefObject<boolean> }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: card.id });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }}
      className="flex items-start gap-1"
    >
      {/* Only the handle starts a drag, so Enter on the link opens the card. */}
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={`Move: ${card.bodyPreview.slice(0, 60)}`}
        title="Drag, or press space and use the arrow keys"
        className="mt-2 shrink-0 cursor-grab touch-none rounded px-1 text-muted-foreground hover:bg-muted focus-visible:outline focus-visible:outline-2"
      >
        ⠿
      </button>
      <div className="min-w-0 flex-1">
        <FeedbackCardBody card={card} href={href} onLinkClick={(e) => { if (justDragged.current) e.preventDefault(); }} />
      </div>
    </li>
  );
}

function Column({ status, label, cards, hrefs, justDragged }: {
  status: ColumnStatus; label: string; cards: FeedbackCard[]; hrefs: Record<string, string>; justDragged: React.RefObject<boolean>;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section aria-label={label} className="flex min-w-60 flex-1 flex-col rounded-xl bg-muted/40 p-2">
      <h2 className="mb-2 px-1 font-medium">{label} <span className="text-sm font-normal text-muted-foreground">({cards.length})</span></h2>
      <SortableContext items={cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className={`flex min-h-24 flex-1 flex-col gap-2 rounded-lg ${isOver ? 'bg-muted' : ''}`}>
          {cards.map((c) => <SortableCard key={c.id} card={c} href={hrefs[c.id] ?? '/feedback'} justDragged={justDragged} />)}
        </ul>
      </SortableContext>
    </section>
  );
}

/** New, Planned, Doing, Done; dragging between columns changes the status (Won't do needs a reason, so it is not a column). */
export function FeedbackKanban({ cards, hrefs }: {
  cards: FeedbackCard[];
  /** Card id -> board link that opens it (built by the page). */
  hrefs: Record<string, string>;
}) {
  const [optimistic, applyOptimistic] = useOptimistic(cards, applyMove);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const justDragged = useRef(false);
  // A stable id keeps dnd-kit's generated aria ids the same on the server and the client (no hydration mismatch).
  const dndId = useId();

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function onDragEnd(e: DragEndEvent) {
    justDragged.current = true;
    setTimeout(() => { justDragged.current = false; }, 0);
    if (!e.over) return;
    const overId = String(e.over.id);
    const overStatus = FEEDBACK_COLUMNS.find((c) => c.status === overId)?.status ?? null;
    const drop = computeDrop<FeedbackStatus>(optimistic, String(e.active.id), overId, overStatus);
    if (!drop || drop.status === 'wont_do') return;
    const move: Move = { id: String(e.active.id), status: drop.status, afterId: drop.afterTaskId };
    setError(null);
    startTransition(async () => {
      applyOptimistic(move);
      try {
        const fd = new FormData();
        fd.set('feedbackId', move.id);
        fd.set('status', move.status);
        fd.set('afterId', move.afterId ?? '');
        await moveFeedbackAction(fd);
      } catch (err) {
        unstable_rethrow(err); // consent and typed-error redirects must reach Next
        setError('Could not move the feedback. Please try again.');
      }
    });
  }

  return (
    <div>
      {error && <p role="alert" className="mb-2 text-sm text-destructive">{error}</p>}
      <DndContext id={dndId} sensors={sensors} collisionDetection={closestCorners} onDragEnd={onDragEnd}>
        <div className="flex flex-col gap-3 md:flex-row md:items-start">
          {FEEDBACK_COLUMNS.map((c) => (
            <Column
              key={c.status}
              status={c.status}
              label={c.label}
              cards={optimistic.filter((x) => x.status === c.status)}
              hrefs={hrefs}
              justDragged={justDragged}
            />
          ))}
        </div>
      </DndContext>
    </div>
  );
}
