'use client';

import { unstable_rethrow } from 'next/navigation';
import { useCallback, useOptimistic, useRef, useState, useTransition } from 'react';
import {
  closestCorners, DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragMoveEvent, type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS, getEventCoordinates } from '@dnd-kit/utilities';
import { moveTaskAction } from '@/app/tasks/card-actions';
import type { TaskStatus } from '@/db/schema';
import type { BoardCard } from '@/lib/tasks/board';
import { computeDrop, STATUS_COLUMNS } from '@/lib/tasks/board-view-model';
import { createEdgePager } from '@/lib/tasks/edge-pager';
import { listIndexAt } from '@/lib/tasks/list-index';
import { KanbanCard } from './kanban-card';

type Move = { id: string; status: TaskStatus; afterTaskId: string | null };

/** Moves one card in the flat, display-ordered list. */
function applyMove(cards: BoardCard[], m: Move): BoardCard[] {
  const card = cards.find((c) => c.id === m.id);
  if (!card) return cards;
  const rest = cards.filter((c) => c.id !== m.id);
  const moved = { ...card, status: m.status };
  const after = m.afterTaskId ? rest.findIndex((c) => c.id === m.afterTaskId) : -1;
  let at: number;
  if (after >= 0) at = after + 1;
  else {
    const first = rest.findIndex((c) => c.status === m.status);
    at = first >= 0 ? first : rest.length;
  }
  return [...rest.slice(0, at), moved, ...rest.slice(at)];
}

function SortableCard({ card, href, assignee, justDragged }: {
  card: BoardCard; href: string; assignee: string | null; justDragged: React.RefObject<boolean>;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: card.id });
  return (
    // The whole card is the handle: hold it (touch), drag it (mouse), or focus it and press Space.
    // It is also the activator node, so Enter on the title link opens the card instead of picking it up.
    <li
      ref={(el) => { setNodeRef(el); setActivatorNodeRef(el); }}
      {...attributes}
      {...listeners}
      aria-label={`${card.description}. Hold to move, or press space and use the arrow keys.`}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : 1 }}
      // touch-action: manipulation lets a quick swipe scroll the board; a hold picks the card up.
      // No callout or text selection, so iOS doesn't show a link preview on the hold.
      className="cursor-grab touch-manipulation select-none rounded-lg [-webkit-touch-callout:none] focus-visible:outline focus-visible:outline-2"
    >
      <KanbanCard
        card={card}
        href={href}
        assignee={assignee}
        onLinkClick={(e) => { if (justDragged.current) e.preventDefault(); }}
      />
    </li>
  );
}

function Column({ status, label, cards, hrefs, assignees, justDragged }: {
  status: TaskStatus; label: string; cards: BoardCard[];
  hrefs: Record<string, string>; assignees: Record<string, string | null>; justDragged: React.RefObject<boolean>;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section aria-label={label} className="flex w-[85%] shrink-0 snap-start flex-col rounded-xl bg-muted/40 p-2 md:w-auto md:min-w-64 md:flex-1 md:shrink">
      <h2 className="mb-2 px-1 font-medium">{label} <span className="text-sm font-normal text-muted-foreground">({cards.length})</span></h2>
      <SortableContext items={cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
        {/* On phones each list scrolls on its own, above the tab bar; on desktop the page scrolls. */}
        <ul ref={setNodeRef} className={`flex max-h-[calc(100svh-16rem)] min-h-24 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain rounded-lg md:max-h-none md:overflow-visible ${isOver ? 'bg-muted' : ''}`}>
          {cards.map((c) => (
            <SortableCard key={c.id} card={c} href={hrefs[c.id] ?? '/tasks'} assignee={assignees[c.id] ?? null} justDragged={justDragged} />
          ))}
        </ul>
      </SortableContext>
    </section>
  );
}

export function KanbanView({ cards, canWrite, hrefs, assignees }: {
  cards: BoardCard[];
  canWrite: boolean;
  /** Card id -> board link that opens the card (built by the page; functions cannot cross to a client component). */
  hrefs: Record<string, string>;
  /** Card id -> assignee name already passed through `visibleName`, or null. */
  assignees: Record<string, string | null>;
}) {
  const [optimistic, applyOptimistic] = useOptimistic(cards, applyMove);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const justDragged = useRef(false);
  // Phones: the lists sit side by side in a horizontal scroller that snaps to one list at a time.
  const boardRef = useRef<HTMLDivElement>(null);
  const [activeList, setActiveListState] = useState(0);
  const activeListRef = useRef(0);
  const setActiveList = useCallback((i: number) => { activeListRef.current = i; setActiveListState(i); }, []);
  const [snap, setSnap] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const pager = useRef<ReturnType<typeof createEdgePager> | null>(null);

  const scrollToList = useCallback((i: number, smooth = true) => {
    const board = boardRef.current;
    const list = board?.children[i] as HTMLElement | undefined;
    if (!board || !list) return;
    const pad = parseFloat(getComputedStyle(board).scrollPaddingLeft) || 0;
    board.scrollTo({ left: list.offsetLeft - pad, behavior: smooth ? 'smooth' : 'instant' });
    setActiveList(i);
  }, [setActiveList]);

  function onBoardScroll() {
    const board = boardRef.current;
    const first = board?.children[0] as HTMLElement | undefined;
    if (!board || !first) return;
    const gap = parseFloat(getComputedStyle(board).columnGap) || 0;
    setActiveList(listIndexAt(board.scrollLeft, first.offsetWidth, gap, STATUS_COLUMNS.length));
  }

  const sensors = useSensors(
    // Not PointerSensor: it treats touch like a mouse, so a swipe across a card would start a drag.
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function onDragStart(e: DragStartEvent) {
    setActiveId(String(e.active.id));
    // Snapping would fight the edge paging and the drop; it comes back after the drop.
    setSnap(false);
    pager.current?.stop();
    pager.current = createEdgePager({
      page: (d) => scrollToList(Math.min(Math.max(activeListRef.current + d, 0), STATUS_COLUMNS.length - 1)),
    });
    if (e.activatorEvent.type.startsWith('touch')) navigator.vibrate?.(10);
  }

  function onDragMove(e: DragMoveEvent) {
    const start = getEventCoordinates(e.activatorEvent);
    if (start) pager.current?.update(start.x + e.delta.x, window.innerWidth);
  }

  /** After a drag: stop paging, settle on `list` (where the card landed), snap again. */
  function endDrag(list: number) {
    pager.current?.stop();
    pager.current = null;
    setActiveId(null);
    justDragged.current = true;
    setTimeout(() => { justDragged.current = false; }, 0);
    scrollToList(list, false);
    requestAnimationFrame(() => setSnap(true));
  }

  function onDragEnd(e: DragEndEvent) {
    const overId = e.over ? String(e.over.id) : null;
    const overStatus = STATUS_COLUMNS.find((c) => c.status === overId)?.status ?? null;
    const drop = overId ? computeDrop(optimistic, String(e.active.id), overId, overStatus) : null;
    endDrag(drop ? STATUS_COLUMNS.findIndex((c) => c.status === drop.status) : activeListRef.current);
    if (!drop) return;
    const move: Move = { id: String(e.active.id), ...drop };
    setError(null);
    startTransition(async () => {
      applyOptimistic(move);
      try {
        const fd = new FormData();
        fd.set('taskId', move.id);
        fd.set('status', move.status);
        fd.set('afterTaskId', move.afterTaskId ?? '');
        await moveTaskAction(fd);
      } catch (e) {
        unstable_rethrow(e); // redirects (gate -> /consent, typed errors) must reach Next, not show an error
        // The server state did not change, so the optimistic move reverts on its own.
        setError('Could not move the task. Please try again.');
      }
    });
  }

  const activeCard = activeId ? optimistic.find((c) => c.id === activeId) ?? null : null;

  return (
    <div>
      {!canWrite && (
        <p className="mb-2 text-sm text-muted-foreground">You&apos;ll be asked to show your name when you first make a change.</p>
      )}
      {error && <p role="alert" className="mb-2 text-sm text-destructive">{error}</p>}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={onDragStart}
        onDragMove={onDragMove}
        onDragEnd={onDragEnd}
        onDragCancel={() => endDrag(activeListRef.current)}
        // Lists auto-scroll up and down near their ends; sideways is the edge pager's job.
        autoScroll={{ threshold: { x: 0, y: 0.15 } }}
      >
        <div role="tablist" aria-label="Lists" className="mb-2 flex gap-1 md:hidden">
          {STATUS_COLUMNS.map((c, i) => (
            <button
              key={c.status}
              type="button"
              role="tab"
              aria-selected={activeList === i}
              onClick={() => scrollToList(i)}
              className={`rounded-full px-3 py-1 text-sm ${activeList === i ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}
            >
              {c.label} <span className="opacity-70">{optimistic.filter((x) => x.status === c.status).length}</span>
            </button>
          ))}
        </div>
        <div
          ref={boardRef}
          onScroll={onBoardScroll}
          className={`relative -mx-4 flex scroll-px-4 gap-3 overflow-x-auto px-4 pb-2 [scrollbar-width:none] md:mx-0 md:items-start md:overflow-visible md:px-0 ${snap ? 'snap-x snap-mandatory' : 'snap-none'} md:snap-none`}
        >
          {STATUS_COLUMNS.map((c) => (
            <Column
              key={c.status}
              status={c.status}
              label={c.label}
              cards={optimistic.filter((x) => x.status === c.status)}
              hrefs={hrefs}
              assignees={assignees}
              justDragged={justDragged}
            />
          ))}
        </div>
        <DragOverlay>
          {activeCard && (
            <div className="rotate-2 cursor-grabbing rounded-lg shadow-lg">
              <KanbanCard card={activeCard} href={hrefs[activeCard.id] ?? '/tasks'} assignee={assignees[activeCard.id] ?? null} />
            </div>
          )}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
