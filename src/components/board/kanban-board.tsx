'use client';

import { unstable_rethrow } from 'next/navigation';
import { useCallback, useEffect, useId, useOptimistic, useRef, useState, useTransition } from 'react';
import {
  closestCorners, DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragOverEvent, type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS, getEventCoordinates } from '@dnd-kit/utilities';
import { applyMove, dragOver, dropMove, type Movable, type Move } from '@/lib/tasks/board-view-model';
import { createEdgePager } from '@/lib/tasks/edge-pager';
import { listIndexAt } from '@/lib/tasks/list-index';

/**
 * The kanban board shared by the task board and the feedback board: drag between lists with mouse,
 * touch (hold) or keyboard; on phones the lists sit side by side, one per screen, with tabs above
 * and edge paging while a card is held.
 */
export type KanbanColumn<S extends string> = { status: S; label: string };
type RenderCard<C> = (card: C, onLinkClick?: (e: React.MouseEvent) => void) => React.ReactNode;

function SortableCard<C extends Movable>({ card, moveLabel, renderCard, justDragged }: {
  card: C; moveLabel: string; renderCard: RenderCard<C>; justDragged: React.RefObject<boolean>;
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
        aria-label={`Move: ${moveLabel}`}
        title="Press space, then use the arrow keys"
        className="sr-only focus:not-sr-only focus:absolute focus:top-1 focus:right-1 focus:z-10 focus:rounded focus:bg-background focus:px-2 focus:py-0.5 focus:text-xs focus:shadow"
      >
        Move
      </button>
      {renderCard(card, (e) => { if (justDragged.current) e.preventDefault(); })}
    </li>
  );
}

function Column<C extends Movable>({ status, label, cards, moveLabel, renderCard, justDragged }: {
  status: string; label: string; cards: C[];
  moveLabel: (card: C) => string; renderCard: RenderCard<C>; justDragged: React.RefObject<boolean>;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section aria-label={label} className="flex w-[85%] shrink-0 snap-start flex-col rounded-xl bg-muted/40 p-2 md:w-auto md:min-w-64 md:flex-1 md:shrink">
      <h2 className="mb-2 px-1 font-medium">{label} <span className="text-sm font-normal text-muted-foreground">({cards.length})</span></h2>
      <SortableContext items={cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
        {/* On phones each list scrolls on its own, above the tab bar; on desktop the page scrolls. */}
        <ul ref={setNodeRef} className={`flex max-h-[calc(100svh-21rem-env(safe-area-inset-bottom))] min-h-24 flex-1 flex-col gap-2 overflow-y-auto overscroll-y-contain rounded-lg md:max-h-none md:overflow-visible ${isOver ? 'bg-muted' : ''}`}>
          {cards.map((c) => (
            <SortableCard key={c.id} card={c} moveLabel={moveLabel(c)} renderCard={renderCard} justDragged={justDragged} />
          ))}
        </ul>
      </SortableContext>
    </section>
  );
}

export function KanbanBoard<C extends Movable>({ cards, columns, renderCard, moveLabel, onMove, errorText, notice }: {
  /** Every card on the board, in display order; a card shows in the column matching its status. */
  cards: C[];
  columns: ReadonlyArray<KanbanColumn<C['status']>>;
  /** The card's face. `onLinkClick` is set on the board (to swallow the click after a drag), not on the drag overlay. */
  renderCard: RenderCard<C>;
  /** Short text for the keyboard Move button's label. */
  moveLabel: (card: C) => string;
  /** Saves a move. Throwing shows `errorText` and the card goes back. */
  onMove: (move: Move<C['status']>) => Promise<void>;
  errorText: string;
  /** Shown above the board (e.g. that a name will be asked for). */
  notice?: React.ReactNode;
}) {
  const [optimistic, applyOptimistic] = useOptimistic(cards, (state: C[], m: Move<C['status']>) => applyMove(state, m));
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
  const [preview, setPreview] = useState<C[] | null>(null);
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
    setActiveList(listIndexAt(board.scrollLeft, first.offsetWidth, gap, columns.length));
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
      page: (d) => scrollToList(Math.min(Math.max(activeListRef.current + d, 0), columns.length - 1)),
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
    return { overId, overStatus: columns.find((c) => c.status === overId)?.status ?? null };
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
    endDrag(move ? columns.findIndex((c) => c.status === move.status) : activeListRef.current);
    if (!move) { setPreview(null); return; }
    setError(null);
    // Urgent, outside the transition: React holds back plain state updates made inside an async
    // transition until it finishes, which would show the preview (the old place) until the server answers.
    setPreview(null);
    startTransition(async () => {
      applyOptimistic(move);
      try {
        await onMove(move);
      } catch (e) {
        unstable_rethrow(e); // redirects (gate -> /consent, typed errors) must reach Next, not show an error
        // The server state did not change, so the optimistic move reverts on its own.
        setError(errorText);
      }
    });
  }

  const activeCard = activeId ? shown.find((c) => c.id === activeId) ?? null : null;

  return (
    <div>
      {notice}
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
          {columns.map((c, i) => (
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
          {columns.map((c) => (
            <Column
              key={c.status}
              status={c.status}
              label={c.label}
              cards={shown.filter((x) => x.status === c.status)}
              moveLabel={moveLabel}
              renderCard={renderCard}
              justDragged={justDragged}
            />
          ))}
        </div>
        <DragOverlay>
          {activeCard && (
            // Not a live link: the finger is over it when it lifts.
            <div inert className="pointer-events-none rotate-2 cursor-grabbing rounded-lg shadow-lg">
              {renderCard(activeCard)}
            </div>
          )}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
