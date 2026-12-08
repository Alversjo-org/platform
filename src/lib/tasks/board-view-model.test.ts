import { describe, expect, it } from 'vitest';
import type { BoardCard } from './board';
import { activeFilterCount, applyMove, computeDrop, dragOver, dropMove, dueChipLabel, groupCards, parseSort, resolveAssignee, sortCards } from './board-view-model';

function card(o: Partial<BoardCard> & { id: string }): BoardCard {
  return {
    description: o.id, status: 'backlog', dueDate: null, placeLabel: null, labels: [], dueState: 'none',
    checklistDone: 0, checklistTotal: 0, commentCount: 0, attachmentCount: 0,
    updatedAt: new Date('2026-12-01T00:00:00Z'), ...o,
  } as unknown as BoardCard;
}
const ids = (cs: BoardCard[]) => cs.map((c) => c.id);

describe('groupCards', () => {
  it('always returns the three status groups in column order', () => {
    const g = groupCards([card({ id: 'a', status: 'done' })], 'status');
    expect(g.map((x) => [x.key, x.title, x.cards.length])).toEqual([['backlog', 'Backlog', 0], ['doing', 'Doing', 0], ['done', 'Done', 1]]);
  });
  it('groups by place alphabetically, no-place last, empty omitted', () => {
    const g = groupCards([
      card({ id: '1', placeLabel: 'sauna' }), card({ id: '2' }), card({ id: '3', placeLabel: 'Barn' }), card({ id: '4', placeLabel: 'Sauna' }),
    ], 'place');
    expect(g.map((x) => x.title)).toEqual(['Barn', 'sauna', 'No place']);
    expect(ids(g[1].cards)).toEqual(['1', '4']) // same place, different case;
    expect(groupCards([], 'place')).toEqual([]);
  });
});

describe('dueChipLabel', () => {
  it('is null without a due date', () => expect(dueChipLabel(card({ id: 'a' }))).toBeNull());
  it('formats by state', () => {
    expect(dueChipLabel(card({ id: 'a', dueDate: '2026-12-03', dueState: 'overdue' }))).toBe('Overdue · 3 Dec');
    expect(dueChipLabel(card({ id: 'a', dueDate: '2026-12-08', dueState: 'soon' }))).toBe('Due soon · 8 Dec');
    expect(dueChipLabel(card({ id: 'a', dueDate: '2026-12-20', dueState: 'plain' }))).toBe('Due 20 Dec');
    expect(dueChipLabel(card({ id: 'a', dueDate: '2026-12-20', dueState: 'none' }))).toBe('Due 20 Dec');
  });
});

describe('parseSort', () => {
  it('accepts valid keys only', () => {
    expect(parseSort('due')).toBe('due');
    expect(parseSort(['title', 'due'])).toBe('title');
    expect(parseSort('bogus')).toBeUndefined();
    expect(parseSort(undefined)).toBeUndefined();
  });
});

describe('sortCards', () => {
  const cs = [
    card({ id: 'a', description: 'banana', dueDate: '2026-12-10', placeLabel: 'Sauna', status: 'done', updatedAt: new Date('2026-12-02') }),
    card({ id: 'b', description: 'Apple', dueDate: null, placeLabel: null, status: 'backlog', updatedAt: new Date('2026-12-05') }),
    card({ id: 'c', description: 'cherry', dueDate: '2026-12-04', placeLabel: 'barn', status: 'doing', updatedAt: new Date('2026-12-03') }),
    card({ id: 'd', description: 'Date', dueDate: '2026-12-04', placeLabel: 'Barn', status: 'backlog', updatedAt: new Date('2026-12-01') }),
  ];
  it('leaves order unchanged when undefined', () => expect(ids(sortCards(cs, undefined))).toEqual(['a', 'b', 'c', 'd']));
  it('does not mutate input', () => { sortCards(cs, 'title'); expect(ids(cs)).toEqual(['a', 'b', 'c', 'd']); });
  it('title is case-insensitive', () => expect(ids(sortCards(cs, 'title'))).toEqual(['b', 'a', 'c', 'd']));
  it('due ascending, nulls last, stable', () => expect(ids(sortCards(cs, 'due'))).toEqual(['c', 'd', 'a', 'b']));
  it('place case-insensitive, nulls last, stable', () => expect(ids(sortCards(cs, 'place'))).toEqual(['c', 'd', 'a', 'b']));
  it('status in column order, stable', () => expect(ids(sortCards(cs, 'status'))).toEqual(['b', 'd', 'c', 'a']));
  it('updated most recent first', () => expect(ids(sortCards(cs, 'updated'))).toEqual(['b', 'c', 'a', 'd']));
});

describe('resolveAssignee', () => {
  it('maps the assignee select', () => {
    expect(resolveAssignee({ assignee: 'mine' })).toMatchObject({ mine: '1', unassigned: undefined });
    expect(resolveAssignee({ assignee: 'unassigned' })).toMatchObject({ mine: undefined, unassigned: '1' });
    expect(resolveAssignee({ assignee: '' })).toMatchObject({ mine: undefined, unassigned: undefined });
  });
  it('keeps only mine when a URL carries both', () => {
    expect(resolveAssignee({ mine: '1', unassigned: '1' })).toMatchObject({ mine: '1', unassigned: undefined });
  });
  it('passes other params through', () => {
    expect(resolveAssignee({ view: 'list', assignee: 'mine' })).toMatchObject({ view: 'list' });
  });
});

describe('computeDrop', () => {
  // backlog: b1 b2 b3 | doing: d1 d2 | done: (empty)
  const cards = [
    card({ id: 'b1' }), card({ id: 'b2' }), card({ id: 'b3' }),
    card({ id: 'd1', status: 'doing' }), card({ id: 'd2', status: 'doing' }),
  ];
  it('moves across columns to the top (over the first card)', () => {
    expect(computeDrop(cards, 'b2', 'd1', null)).toEqual({ status: 'doing', afterTaskId: null });
  });
  it('moves across columns to the middle (inserted before the card dropped on)', () => {
    expect(computeDrop(cards, 'b2', 'd2', null)).toEqual({ status: 'doing', afterTaskId: 'd1' });
  });
  it('moves across columns to the bottom (dropped on the column: appended)', () => {
    expect(computeDrop(cards, 'b2', 'doing', 'doing')).toEqual({ status: 'doing', afterTaskId: 'd2' });
  });
  it('moves onto an empty column', () => {
    expect(computeDrop(cards, 'b2', 'done', 'done')).toEqual({ status: 'done', afterTaskId: null });
  });
  it('moves down within a column: after the card dropped on', () => {
    expect(computeDrop(cards, 'b1', 'b3', null)).toEqual({ status: 'backlog', afterTaskId: 'b3' });
    expect(computeDrop(cards, 'b1', 'b2', null)).toEqual({ status: 'backlog', afterTaskId: 'b2' });
  });
  it('moves up within a column: after the card above the one dropped on, or first', () => {
    expect(computeDrop(cards, 'b3', 'b1', null)).toEqual({ status: 'backlog', afterTaskId: null });
    expect(computeDrop(cards, 'b3', 'b2', null)).toEqual({ status: 'backlog', afterTaskId: 'b1' });
  });
  it('appends to the end when dropped on its own column, unless already last', () => {
    expect(computeDrop(cards, 'b1', 'backlog', 'backlog')).toEqual({ status: 'backlog', afterTaskId: 'b3' });
    expect(computeDrop(cards, 'b3', 'backlog', 'backlog')).toBeNull();
  });
  it('is null when dropped on itself; neighbours still reorder', () => {
    expect(computeDrop(cards, 'b2', 'b2', null)).toBeNull();
    expect(computeDrop(cards, 'b2', 'b1', null)).toEqual({ status: 'backlog', afterTaskId: null });
    expect(computeDrop(cards, 'b2', 'b3', null)).toEqual({ status: 'backlog', afterTaskId: 'b3' });
  });
  it('is null for unknown ids', () => {
    expect(computeDrop(cards, 'nope', 'b1', null)).toBeNull();
    expect(computeDrop(cards, 'b1', 'nope', null)).toBeNull();
    expect(computeDrop(cards, 'b1', 'nope', 'doing')).toEqual({ status: 'doing', afterTaskId: 'd2' });
  });
});

describe('activeFilterCount', () => {
  const base = { view: 'kanban', group: 'status' } as const;
  it('is 0 for the plain board, ignoring search and show-all-done', () => {
    expect(activeFilterCount({ ...base, q: 'barn', showAllDone: true }, false)).toBe(0);
  });
  it('counts each active filter once', () => {
    expect(activeFilterCount({ ...base, mine: true, place: 'The Barn', label: 'l1', due: 'week' }, false)).toBe(4);
    expect(activeFilterCount({ ...base, unassigned: true }, false)).toBe(1);
    expect(activeFilterCount({ ...base, view: 'list' }, true)).toBe(2);
  });
});

describe('dragging across lists', () => {
  // backlog: b1 b2 b3 | doing: d1 d2
  const cards = [
    card({ id: 'b1' }), card({ id: 'b2' }), card({ id: 'b3' }),
    card({ id: 'd1', status: 'doing' }), card({ id: 'd2', status: 'doing' }),
  ];
  const at = (cs: BoardCard[], id: string) => cs.find((c) => c.id === id)?.status;
  it('applyMove inserts after a card, or at the top of the column', () => {
    expect(ids(applyMove(cards, { id: 'b1', status: 'doing', afterTaskId: 'd1' }))).toEqual(['b2', 'b3', 'd1', 'b1', 'd2']);
    expect(ids(applyMove(cards, { id: 'b3', status: 'doing', afterTaskId: null }))).toEqual(['b1', 'b2', 'b3', 'd1', 'd2']);
    expect(at(applyMove(cards, { id: 'b3', status: 'doing', afterTaskId: null }), 'b3')).toBe('doing');
  });
  it('dragOver shows the card in the other list it is over, so that list opens a gap', () => {
    const p = dragOver(cards, 'b2', 'd2', null);
    expect(at(p, 'b2')).toBe('doing');
    expect(ids(p.filter((c) => c.status === 'doing'))).toEqual(['d1', 'b2', 'd2']);
  });
  it('dragOver leaves the board alone within one list (the sortable list animates that itself)', () => {
    expect(dragOver(cards, 'b1', 'b3', null)).toBe(cards);
  });
  it('dropMove saves where the preview put the card, even when it is over itself', () => {
    const p = dragOver(cards, 'b2', 'd2', null);
    expect(dropMove(cards, p, 'b2', 'b2', null)).toEqual({ id: 'b2', status: 'doing', afterTaskId: 'd1' });
  });
  it('dropMove applies a final reorder inside the new list', () => {
    const p = dragOver(cards, 'b2', 'd1', null); // doing: b2 d1 d2
    expect(dropMove(cards, p, 'b2', 'd2', null)).toEqual({ id: 'b2', status: 'doing', afterTaskId: 'd2' });
  });
  it('dropMove is null when the card ends where it started', () => {
    const p = dragOver(dragOver(cards, 'b2', 'd1', null), 'b2', 'b3', null); // over to doing and back
    expect(at(p, 'b2')).toBe('backlog');
    expect(dropMove(cards, cards, 'b2', 'b2', null)).toBeNull();
  });
  it('dropMove within one list matches computeDrop', () => {
    expect(dropMove(cards, cards, 'b1', 'b3', null)).toEqual({ id: 'b1', ...computeDrop(cards, 'b1', 'b3', null)! });
  });
});
