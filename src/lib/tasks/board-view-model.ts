import type { TaskStatus } from '@/db/schema';
import type { BoardCard, BoardFilters } from './board';

export type CardGroup = { key: string; title: string; cards: BoardCard[] };
export type SortKey = 'status' | 'place' | 'due' | 'title' | 'updated';

export const STATUS_COLUMNS: { status: TaskStatus; label: string }[] = [
  { status: 'backlog', label: 'Backlog' },
  { status: 'doing', label: 'Doing' },
  { status: 'done', label: 'Done' },
];

const SORT_KEYS: SortKey[] = ['status', 'place', 'due', 'title', 'updated'];

export function parseSort(v: string | string[] | undefined): SortKey | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  return SORT_KEYS.find((k) => k === s);
}

const cmpText = (a: string, b: string) => a.toLowerCase().localeCompare(b.toLowerCase());

/** Nulls last; otherwise `cmp`. */
function nullsLast<T>(a: T | null, b: T | null, cmp: (x: T, y: T) => number): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return cmp(a, b);
}

export function sortCards(cards: BoardCard[], sort: SortKey | undefined): BoardCard[] {
  if (!sort) return cards;
  const order = (s: TaskStatus) => STATUS_COLUMNS.findIndex((c) => c.status === s);
  const cmp: Record<SortKey, (a: BoardCard, b: BoardCard) => number> = {
    status: (a, b) => order(a.status) - order(b.status),
    place: (a, b) => nullsLast(a.placeLabel, b.placeLabel, cmpText),
    due: (a, b) => nullsLast(a.dueDate, b.dueDate, (x, y) => (x < y ? -1 : x > y ? 1 : 0)),
    title: (a, b) => cmpText(a.description, b.description),
    updated: (a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt),
  };
  return [...cards].sort(cmp[sort]); // Array.prototype.sort is stable
}

export function groupCards(cards: BoardCard[], group: 'status' | 'place'): CardGroup[] {
  if (group === 'status') {
    return STATUS_COLUMNS.map((c) => ({ key: c.status, title: c.label, cards: cards.filter((x) => x.status === c.status) }));
  }
  const byPlace = new Map<string, CardGroup>();
  const none: BoardCard[] = [];
  for (const c of cards) {
    if (!c.placeLabel) { none.push(c); continue; }
    const k = c.placeLabel.toLowerCase();
    const g = byPlace.get(k) ?? { key: `place:${k}`, title: c.placeLabel, cards: [] };
    g.cards.push(c);
    byPlace.set(k, g);
  }
  const groups = [...byPlace.values()].sort((a, b) => cmpText(a.title, b.title));
  if (none.length) groups.push({ key: 'none', title: 'No place', cards: none });
  return groups;
}

const shortDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short' });

/** "Overdue · 3 Dec", "Due soon · 8 Dec", "Due 20 Dec"; null without a due date. */
export function dueChipLabel(c: BoardCard): string | null {
  if (!c.dueDate) return null;
  const [y, m, d] = c.dueDate.split('-').map(Number);
  const text = shortDate.format(new Date(Date.UTC(y, m - 1, d, 12))); // noon UTC: same calendar day in Stockholm
  if (c.dueState === 'overdue') return `Overdue · ${text}`;
  if (c.dueState === 'soon') return `Due soon · ${text}`;
  return `Due ${text}`;
}

type Params = Record<string, string | string[] | undefined>;

/**
 * Translates the filter form's single `assignee` select (mine | unassigned) into the `mine` /
 * `unassigned` params, and drops `unassigned` whenever `mine` is set, so the two never combine.
 */
export function resolveAssignee(sp: Params): Params {
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const on = (v: string | string[] | undefined) => ['1', 'true'].includes(first(v) ?? '');
  const a = first(sp.assignee);
  const mine = a === 'mine' || on(sp.mine);
  const unassigned = !mine && (a === 'unassigned' || on(sp.unassigned));
  const { assignee: _drop, ...rest } = sp;
  void _drop;
  return { ...rest, mine: mine ? '1' : undefined, unassigned: unassigned ? '1' : undefined };
}

/**
 * Where a dragged card lands. `cards` is the board in display order (each column in its own order).
 * `overId` is a card id or a column id (`overStatus` is then that column's status, else null).
 * - Over a card in ANOTHER column: inserted just before that card.
 * - Over a card in the SAME column: dragging down puts it after that card, dragging up just before it.
 * - Over a column (empty area): appended to the end of that column.
 * Returns `afterTaskId` (null = top of the column), or null when nothing would change or an id is unknown.
 */
export function computeDrop<S extends string = TaskStatus>(
  cards: ReadonlyArray<{ id: string; status: S }>, activeId: string, overId: string, overStatus: S | null,
): { status: S; afterTaskId: string | null } | null {
  const active = cards.find((c) => c.id === activeId);
  if (!active || activeId === overId) return null;
  const over = cards.find((c) => c.id === overId);
  const status = over ? over.status : overStatus;
  if (!status) return null;

  const column = cards.filter((c) => c.status === status);
  const without = column.filter((c) => c.id !== activeId);
  let afterTaskId: string | null;
  if (!over) {
    afterTaskId = without.length ? without[without.length - 1].id : null;
  } else {
    const overIdx = without.findIndex((c) => c.id === overId);
    const movingDown = status === active.status && column.findIndex((c) => c.id === activeId) < column.findIndex((c) => c.id === overId);
    afterTaskId = movingDown ? overId : overIdx > 0 ? without[overIdx - 1].id : null;
  }
  if (status === active.status) {
    const at = column.findIndex((c) => c.id === activeId);
    if ((at > 0 ? column[at - 1].id : null) === afterTaskId) return null;
  }
  return { status, afterTaskId };
}

/** Anything a kanban board can move: the task board and the feedback board both use these helpers. */
export type Movable<S extends string = string> = { id: string; status: S };
export type Move<S extends string = TaskStatus> = { id: string; status: S; afterTaskId: string | null };

/** Moves one card in the flat, display-ordered list (`afterTaskId` null = top of its column). */
export function applyMove<C extends Movable>(cards: C[], m: Move<C['status']>): C[] {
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

/** A card's column and the card above it. */
function positionOf<S extends string>(cards: Movable<S>[], id: string): Omit<Move<S>, 'id'> | null {
  const card = cards.find((c) => c.id === id);
  if (!card) return null;
  const column = cards.filter((c) => c.status === card.status);
  const at = column.findIndex((c) => c.id === id);
  return { status: card.status, afterTaskId: at > 0 ? column[at - 1].id : null };
}

/**
 * While dragging: once the card is over another list, show it in that list (so the list opens a
 * gap where it will land). Within one list the board is returned unchanged; the sortable list
 * animates that itself.
 */
export function dragOver<C extends Movable>(cards: C[], activeId: string, overId: string, overStatus: C['status'] | null): C[] {
  const active = cards.find((c) => c.id === activeId);
  const target = cards.find((c) => c.id === overId)?.status ?? overStatus;
  if (!active || !target || target === active.status) return cards;
  const drop = computeDrop<C['status']>(cards, activeId, overId, overStatus);
  return drop ? applyMove(cards, { id: activeId, ...drop }) : cards;
}

/**
 * The move to save when the card is let go: `preview` is the board as `dragOver` left it. A last
 * reorder inside the list is applied on top; null when the card ends where it started.
 */
export function dropMove<C extends Movable>(original: C[], preview: C[], activeId: string, overId: string, overStatus: C['status'] | null): Move<C['status']> | null {
  const drop = computeDrop<C['status']>(preview, activeId, overId, overStatus);
  const final = positionOf<C['status']>(drop ? applyMove(preview, { id: activeId, ...drop }) : preview, activeId);
  const start = positionOf<C['status']>(original, activeId);
  if (!final || !start || (final.status === start.status && final.afterTaskId === start.afterTaskId)) return null;
  return { id: activeId, ...final };
}

/** How many filters in the Filters panel are on (search is always visible, so it isn't counted). */
export function activeFilterCount(filters: BoardFilters, showDeleted: boolean): number {
  return [filters.mine || filters.unassigned, filters.place, filters.label, filters.due, filters.view !== 'kanban', showDeleted]
    .filter(Boolean).length;
}
