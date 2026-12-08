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
export function computeDrop(
  cards: BoardCard[], activeId: string, overId: string, overStatus: TaskStatus | null,
): { status: TaskStatus; afterTaskId: string | null } | null {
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

/** How many filters in the Filters panel are on (search is always visible, so it isn't counted). */
export function activeFilterCount(filters: BoardFilters, showDeleted: boolean): number {
  return [filters.mine || filters.unassigned, filters.place, filters.label, filters.due, filters.view !== 'kanban', showDeleted]
    .filter(Boolean).length;
}
