import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@/db';
import { createTask, moveTask } from './service';
import { addLabelToTask, createLabel } from './labels';
import { boardHref, getBoard, parseBoardFilters, type BoardFilters } from './board';

const NOW = new Date('2026-06-10T10:00:00Z'); // Stockholm today = 2026-06-10
const F: BoardFilters = { view: 'kanban', group: 'status' };

async function setup() {
  const db = await createDb('pglite://memory');
  await db.insert(schema.user).values([
    { id: 'u1', email: 'u1@example.org' },
    { id: 'u2', email: 'u2@example.org' },
  ]);
  return db;
}
type TestDb = Awaited<ReturnType<typeof setup>>;
const mk = (db: TestDb, description: string, extra: Partial<typeof schema.task.$inferInsert> = {}) =>
  createTask(db, { description, createdByUserId: 'u1' }).then(async (t) => {
    if (Object.keys(extra).length) await db.update(schema.task).set(extra).where(eq(schema.task.id, t.id));
    return t;
  });
const feature = (db: TestDb, id: string, kind: 'water' | 'toilet', name: string) =>
  db.insert(schema.mapFeature).values({ id, kind, name, geometry: { type: 'Point', coordinates: [1, 2] } });
const descs = async (db: TestDb, f: Partial<BoardFilters>, viewer = 'u1') =>
  (await getBoard(db, { ...F, ...f }, viewer, NOW)).cards.map((c) => c.description).sort();

describe('parseBoardFilters / boardHref', () => {
  it('uses defaults and ignores junk', () => {
    expect(parseBoardFilters({})).toEqual({ view: 'kanban', group: 'status' });
    expect(parseBoardFilters({ view: 'x', group: 'y', due: 'later', mine: 'no', q: '   ', place: '', label: '' }))
      .toEqual({ view: 'kanban', group: 'status' });
    expect(parseBoardFilters({ q: ['  hi  ', 'b'], mine: ['1'], unassigned: 'true', due: ['week'] }))
      .toEqual({ view: 'kanban', group: 'status', q: 'hi', mine: true, unassigned: true, due: 'week' });
    expect(parseBoardFilters({ q: 'x'.repeat(300) }).q).toHaveLength(100);
  });
  it('treats view=map as the default (the Map tab links to /map instead)', () => {
    expect(parseBoardFilters({ view: 'map' })).toEqual({ view: 'kanban', group: 'status' });
    expect(parseBoardFilters({ view: ['map', 'list'] }).view).toBe('kanban');
    expect(parseBoardFilters({ view: 'list' }).view).toBe('list');
  });
  it('round-trips through boardHref', () => {
    const f: BoardFilters = { mine: true, unassigned: true, place: 'Barn & co', label: 'l1', due: 'overdue', q: 'a%b c', view: 'list', group: 'place', showAllDone: true };
    const href = boardHref(f);
    expect(href.startsWith('/tasks?')).toBe(true);
    const sp = Object.fromEntries(new URL(href, 'http://x').searchParams);
    expect(parseBoardFilters(sp)).toEqual(f);
    expect(boardHref(F)).toBe('/tasks');
    expect(boardHref(F, 't1')).toBe('/tasks?card=t1');
    const k: BoardFilters = { ...F, view: 'kanban', mine: true };
    expect(parseBoardFilters(Object.fromEntries(new URL(boardHref(k, 'c1'), 'http://x').searchParams))).toEqual(k);
  });
});

describe('getBoard', () => {
  it('counts checklist, comments, attachments and labels without per-card queries', async () => {
    const db = await setup();
    const t = await mk(db, 'A');
    await db.insert(schema.taskChecklistItem).values([
      { id: 'c1', taskId: t.id, text: 'a', done: true, position: 1 },
      { id: 'c2', taskId: t.id, text: 'b', done: false, position: 2 },
      { id: 'c3', taskId: t.id, text: 'c', done: true, position: 3 },
    ]);
    await db.insert(schema.taskComment).values([
      { id: 'm1', taskId: t.id, authorUserId: 'u1', body: 'x' },
      { id: 'm2', taskId: t.id, authorUserId: 'u1', body: 'y' },
    ]);
    await db.insert(schema.taskAttachment).values({ id: 'a1', taskId: t.id, storageKey: 'k', originalName: 'n', contentType: 'image/png', disposition: 'inline', size: 1, uploadedByUserId: 'u1' });
    const l = await createLabel(db, { name: 'Bug', color: '#ff0000', createdByUserId: 'u1' });
    await addLabelToTask(db, { taskId: t.id, labelId: l.id, actorUserId: 'u1' });
    const b = await getBoard(db, F, 'u1', NOW);
    expect(b.cards).toHaveLength(1);
    expect(b.cards[0]).toMatchObject({ checklistDone: 2, checklistTotal: 3, commentCount: 2, attachmentCount: 1 });
    expect(b.cards[0].labels.map((x) => x.id)).toEqual([l.id]);
    expect(b.labels.map((x) => x.id)).toEqual([l.id]);
  });

  it('flags cards that have details without carrying the text', async () => {
    const db = await setup();
    const a = await mk(db, 'A');
    await mk(db, 'B');
    await db.update(schema.task).set({ details: 'secret long text' }).where(eq(schema.task.id, a.id));
    const cards = (await getBoard(db, F, 'u1', NOW)).cards;
    expect(cards.map((c) => [c.description, c.hasDetails]).sort()).toEqual([['A', true], ['B', false]]);
    expect(JSON.stringify(cards)).not.toContain('secret long text');
    expect(cards.every((c) => !('details' in c))).toBe(true);
  });

  it('mine and unassigned', async () => {
    const db = await setup();
    await mk(db, 'mine', { assigneeUserId: 'u1' });
    await mk(db, 'theirs', { assigneeUserId: 'u2' });
    await mk(db, 'nobody');
    expect(await descs(db, { mine: true })).toEqual(['mine']);
    expect(await descs(db, { mine: true }, 'u2')).toEqual(['theirs']);
    expect(await descs(db, { unassigned: true })).toEqual(['nobody']);
  });

  it('place matches feature name, dropped name and kind label of an unnamed feature (R7)', async () => {
    const db = await setup();
    await feature(db, 'f1', 'water', 'Well');
    await feature(db, 'f2', 'toilet', '');
    await mk(db, 'named', { placeFeatureId: 'f1' });
    await mk(db, 'unnamed', { placeFeatureId: 'f2' });
    await mk(db, 'dropped', { placeName: 'Hill', placeLon: 1, placeLat: 2 });
    await mk(db, 'nowhere');
    expect(await descs(db, { place: 'well' })).toEqual(['named']);
    expect(await descs(db, { place: 'HILL' })).toEqual(['dropped']);
    expect(await descs(db, { place: 'toilet' })).toEqual(['unnamed']);
    const b = await getBoard(db, { ...F, place: 'hill' }, 'u1', NOW);
    expect(b.places).toEqual(['Hill', 'Toilet', 'Well']);
    const all = await getBoard(db, F, 'u1', NOW);
    expect(all.cards.find((c) => c.description === 'unnamed')?.placeLabel).toBe('Toilet');
    expect(all.cards.find((c) => c.description === 'nowhere')?.placeLabel).toBeNull();
  });

  it('q is case-insensitive and % _ \\ are literal', async () => {
    const db = await setup();
    await mk(db, 'Fix the Fence');
    await mk(db, '100% done');
    await mk(db, 'a_b');
    await mk(db, 'axb');
    await mk(db, 'back\\slash');
    expect(await descs(db, { q: 'fence' })).toEqual(['Fix the Fence']);
    expect(await descs(db, { q: '%' })).toEqual(['100% done']);
    expect(await descs(db, { q: 'a_b' })).toEqual(['a_b']);
    expect(await descs(db, { q: '\\' })).toEqual(['back\\slash']);
  });

  it('label filter', async () => {
    const db = await setup();
    const a = await mk(db, 'A');
    await mk(db, 'B');
    const l = await createLabel(db, { name: 'L', color: '#00ff00', createdByUserId: 'u1' });
    await addLabelToTask(db, { taskId: a.id, labelId: l.id, actorUserId: 'u1' });
    expect(await descs(db, { label: l.id })).toEqual(['A']);
  });

  it('limits done to 30 most recently updated and reports doneHidden', async () => {
    const db = await setup();
    for (let i = 0; i < 40; i++) {
      await mk(db, `d${i}`, { status: 'done', updatedAt: new Date(2026, 0, 1, 0, i) });
    }
    const b = await getBoard(db, F, 'u1', NOW);
    expect(b.cards).toHaveLength(30);
    expect(b.doneHidden).toBe(10);
    expect(b.cards.some((c) => c.description === 'd39')).toBe(true);
    expect(b.cards.some((c) => c.description === 'd9')).toBe(false);
    const all = await getBoard(db, { ...F, showAllDone: true }, 'u1', NOW);
    expect(all.cards).toHaveLength(40);
    expect(all.doneHidden).toBe(0);
    const filtered = await getBoard(db, { ...F, q: 'd3' }, 'u1', NOW); // d3, d30..d39 = 11
    expect(filtered.cards).toHaveLength(11);
    expect(filtered.doneHidden).toBe(0);
  });

  it('excludes deleted tasks and project sub-tasks', async () => {
    const db = await setup();
    await db.insert(schema.project).values({ id: 'p1', slug: 'p', title: 'P', kind: 'build', ownerUserId: 'u1' });
    await mk(db, 'ok');
    await mk(db, 'gone', { deletedAt: new Date() });
    await mk(db, 'sub', { projectId: 'p1' });
    expect(await descs(db, {})).toEqual(['ok']);
  });

  it('due filters use Stockholm today and exclude done; done dueState is none', async () => {
    const db = await setup();
    // 2026-06-09 22:30Z is already 2026-06-10 in Stockholm
    const now = new Date('2026-06-09T22:30:00Z');
    await mk(db, 'late', { dueDate: '2026-06-09' });
    await mk(db, 'today', { dueDate: '2026-06-10' });
    await mk(db, 'later', { dueDate: '2026-06-30' });
    await mk(db, 'doneLate', { dueDate: '2026-06-01', status: 'done' });
    const get = async (due: 'overdue' | 'week') =>
      (await getBoard(db, { ...F, due }, 'u1', now)).cards.map((c) => c.description).sort();
    expect(await get('overdue')).toEqual(['late']);
    expect(await get('week')).toEqual(['today']);
    const b = await getBoard(db, F, 'u1', now);
    const by = (d: string) => b.cards.find((c) => c.description === d)!;
    expect(by('doneLate').dueState).toBe('none');
    expect(by('late').dueState).toBe('overdue');
    expect(by('today').dueState).toBe('soon');
    expect(by('later').dueState).toBe('plain');
  });

  it('orders by rank within a status after moveTask', async () => {
    const db = await setup();
    const a = await mk(db, 'A');
    const b = await mk(db, 'B');
    const c = await mk(db, 'C');
    await moveTask(db, { taskId: c.id, status: 'backlog', afterTaskId: null, actorUserId: 'u1' });
    const board = await getBoard(db, F, 'u1', NOW);
    expect(board.cards.map((x) => x.id)).toEqual([c.id, a.id, b.id]);
  });
});
