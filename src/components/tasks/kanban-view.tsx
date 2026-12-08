'use client';

import { unstable_rethrow } from 'next/navigation';
import { useCallback, useEffect, useId, useOptimistic, useRef, useState, useTransition } from 'react';
import {
  closestCorners, DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragOverEvent, type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS, getEventCoordinates } from '@dnd-kit/utilities';
import { moveTaskAction } from '@/app/tasks/card-actions';
import type { TaskStatus } from '@/db/schema';
import type { BoardCard } from '@/lib/tasks/board';
import { applyMove, dragOver, dropMove, STATUS_COLUMNS } from '@/lib/tasks/board-view-model';
import { createEdgePager } from '@/lib/tasks/edge-pager';
import { listIndexAt } from '@/lib/tasks/list-index';
import { KanbanCard } from './kanban-card';

function SortableCard({ card, href, assignee, justDragged }: {
  card: BoardCard; href: string; assignee: string | null; justDragged: React.RefObject<boolean>;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: card.id });
  return (
    // The whole card is the handle for touch (hold) and mouse (drag). Keyboard and screen-reader
    // users get a Move button (shown when focused): the card itself stays a plain list item, so its
    // link and content are read out as usual. The button is the activator node, so Space/Enter
    // elsewhere in the card (e.g. on the title link) don't pick it up.
    <li
      ref={setNodeRef}
      {...listeners}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : 1 }}
      // touch-action: manipulation lets a quick swipe scroll the board; a hold picks the card up.
      // No callout or text selection, so iOS doesn't show a link preview on the hold.
      className="relative cursor-grab touch-manipulation select-none rounded-lg [-webkit-touch-callout:none]"
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        aria-label={`Move: ${card.description}`}
        title="Press space, then use the arrow keys"
        className="sr-only focus:not-sr-only focus:absolute focus:top-1 focus:right-1 focus:z-10 focus:rounded focus:bg-background focus:px-2 focus:py-0.5 focus:text-xs focus:shadow"
      >
        Move
      </button>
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
        <ul ref={setNodeRef} className={`flex max-h-[calc(100svh-21rem-env(safe-area-inset-bottom))] min-h-24 flex-1 flex-col gap-2 overflow-y-auto overscroll-y-contain rounded-lg md:max-h-none md:overflow-visible ${isOver ? 'bg-muted' : ''}`}>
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
  const dndId = useId(); // a stable id, so server and client render the same aria-describedby
  // Phones: the lists sit side by side in a horizontal scroller that snaps to one list at a time.
  const boardRef = useRef<HTMLDivElement>(null);
  const [activeList, setActiveListState] = useState(0);
  const activeListRef = useRef(0);
  const setActiveList = useCallback((i: number) => { activeListRef.current = i; setActiveListState(i); }, []);
  const [snap, setSnap] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  // While a card is held over another list, the board as it would look with the card there.
  const [preview, setPreview] = useState<BoardCard[] | null>(null);
  const shown = preview ?? optimistic;
  const pager = useRef<ReturnType<typeof createEdgePager> | null>(null);
  const stopFollowing = useRef<(() => void) | null>(null);
  const movedListAt = useRef(0);

  // A click right after a drag (e.g. lifting the finger after a hold) must not open the card.
  // dnd-kit stops that click's propagation at the document, so React's onClick never sees it and
  // the link would follow its href natively; catch it first, on window, in the capture phase.
  useEffect(() => {
    const guard = (e: MouseEvent) => {
      if (!justDragged.current) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('click', guard, true);
    return () => window.removeEventListener('click', guard, true);
  }, []);

  const scrollToList = useCallback((i: number, smooth = true) => {
    const board = boardRef.current;
    const list = board?.children[i] as HTMLElement | undefined;
    if (!board || !list) return;
    const pad = parseFloat(getComputedStyle(board).scrollPaddingLeft) || 0;
    board.scrollTo({ left: list.offsetLeft - pad, behavior: smooth ? 'smooth' : 'auto' });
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
    // Follow the finger/mouse on screen. (dnd-kit's drag delta includes how far the board has
    // scrolled, so after one page it would still look like the edge and keep paging.)
    // Touch events keep going to the element the touch started on, even after it is unmounted
    // (the card moves to another list while held), and then no longer bubble to window.
    const touch = e.activatorEvent.type.startsWith('touch');
    const target: EventTarget = touch ? e.activatorEvent.target ?? window : window;
    const type = touch ? 'touchmove' : 'mousemove';
    const follow = (ev: Event) => {
      const at = getEventCoordinates(ev);
      if (at) pager.current?.update(at.x, window.innerWidth);
    };
    target.addEventListener(type, follow, { passive: true });
    stopFollowing.current = () => target.removeEventListener(type, follow);
    if (touch) navigator.vibrate?.(10);
  }

  /** After a drag: stop paging, settle on `list` (where the card landed), snap again. */
  function endDrag(list: number) {
    pager.current?.stop();
    pager.current = null;
    stopFollowing.current?.();
    stopFollowing.current = null;
    setActiveId(null);
    justDragged.current = true;
    // Long enough for the click a touch sends after it ends (swallowed by the guard below).
    setTimeout(() => { justDragged.current = false; }, 400);
    scrollToList(list, false);
    requestAnimationFrame(() => setSnap(true));
  }

  const overOf = (over: { id: string | number } | null) => {
    const overId = over ? String(over.id) : null;
    return { overId, overStatus: STATUS_COLUMNS.find((c) => c.status === overId)?.status ?? null };
  };

  function onDragOver(e: DragOverEvent) {
    const { overId, overStatus } = overOf(e.over);
    if (!overId) return;
    // Right after the card moved to another list the lists are re-measured; skip a frame so a
    // finger near the border doesn't flip it back and forth.
    if (performance.now() - movedListAt.current < 50) return;
    const base = preview ?? optimistic;
    const next = dragOver(base, String(e.active.id), overId, overStatus);
    if (next === base) return;
    movedListAt.current = performance.now();
    setPreview(next);
  }

  function onDragEnd(e: DragEndEvent) {
    const { overId, overStatus } = overOf(e.over);
    const move = overId ? dropMove(optimistic, preview ?? optimistic, String(e.active.id), overId, overStatus) : null;
    endDrag(move ? STATUS_COLUMNS.findIndex((c) => c.status === move.status) : activeListRef.current);
    if (!move) { setPreview(null); return; }
    setError(null);
    // Urgent, outside the transition: React holds back plain state updates made inside an async
    // transition until it finishes, which would show the preview (the old place) until the server answers.
    setPreview(null);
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

  const activeCard = activeId ? shown.find((c) => c.id === activeId) ?? null : null;

  return (
    <div>
      {!canWrite && (
        <p className="mb-2 text-sm text-muted-foreground">You&apos;ll be asked to show your name when you first make a change.</p>
      )}
      {error && <p role="alert" className="mb-2 text-sm text-destructive">{error}</p>}
      <DndContext
        id={dndId}
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragOver={onDragOver}
        onDragCancel={() => { setPreview(null); endDrag(activeListRef.current); }}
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
              {c.label} <span className="opacity-70">{shown.filter((x) => x.status === c.status).length}</span>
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
              cards={shown.filter((x) => x.status === c.status)}
              hrefs={hrefs}
              assignees={assignees}
              justDragged={justDragged}
            />
          ))}
        </div>
        <DragOverlay>
          {activeCard && (
            // Not a live link: the finger is over it when it lifts.
            <div inert className="pointer-events-none rotate-2 cursor-grabbing rounded-lg shadow-lg">
              <KanbanCard card={activeCard} href={hrefs[activeCard.id] ?? '/tasks'} assignee={assignees[activeCard.id] ?? null} />
            </div>
          )}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
