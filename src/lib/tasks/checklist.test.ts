import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@/db';
import { createTask, TaskNotFoundError } from './service';
import { listActivity } from './activity';
import {
  addChecklistItem, ChecklistItemNotFoundError, deleteChecklistItem, listChecklist,
  moveChecklistItem, renameChecklistItem, setChecklistItemDone,
} from './checklist';

async function setup() {
  const db = await createDb('pglite://memory');
  await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
  const t = await createTask(db, { description: 'Task', createdByUserId: 'u1' });
  return { db, taskId: t.id };
}
const texts = async (db: Awaited<ReturnType<typeof setup>>['db'], taskId: string) =>
  (await listChecklist(db, taskId)).map((i) => [i.text, i.position]);

describe('tasks/checklist', () => {
  it('appends items in order with dense positions and trims text', async () => {
    const { db, taskId } = await setup();
    await addChecklistItem(db, { taskId, text: ' a ', actorUserId: 'u1' });
    await addChecklistItem(db, { taskId, text: 'b', actorUserId: 'u1' });
    await addChecklistItem(db, { taskId, text: 'c', actorUserId: 'u1' });
    expect(await texts(db, taskId)).toEqual([['a', 0], ['b', 1], ['c', 2]]);
  });

  it('rejects empty or whitespace text on add and rename', async () => {
    const { db, taskId } = await setup();
    await expect(addChecklistItem(db, { taskId, text: '   ', actorUserId: 'u1' })).rejects.toThrow();
    const it1 = await addChecklistItem(db, { taskId, text: 'a', actorUserId: 'u1' });
    await expect(renameChecklistItem(db, { itemId: it1.id, text: '' })).rejects.toThrow();
    expect((await renameChecklistItem(db, { itemId: it1.id, text: ' z ' })).text).toBe('z');
  });

  it('add to an unknown task throws TaskNotFoundError', async () => {
    const { db } = await setup();
    await expect(addChecklistItem(db, { taskId: 'nope', text: 'a', actorUserId: 'u1' })).rejects.toBeInstanceOf(TaskNotFoundError);
  });

  it('ticking sets done fields and records checklist_done; unticking clears them and records checklist_undone', async () => {
    const { db, taskId } = await setup();
    const item = await addChecklistItem(db, { taskId, text: 'a', actorUserId: 'u1' });
    const ticked = await setChecklistItemDone(db, { itemId: item.id, done: true, actorUserId: 'u1' });
    expect(ticked.done).toBe(true);
    expect(ticked.doneByUserId).toBe('u1');
    expect(ticked.doneAt).toBeInstanceOf(Date);
    const unticked = await setChecklistItemDone(db, { itemId: item.id, done: false, actorUserId: 'u1' });
    expect(unticked.done).toBe(false);
    expect(unticked.doneByUserId).toBeNull();
    expect(unticked.doneAt).toBeNull();
    const kinds = (await listActivity(db, taskId)).map((a) => a.kind);
    expect(kinds).toContain('checklist_done');
    expect(kinds).toContain('checklist_undone');
  });

  it('does not record activity when the done state does not change', async () => {
    const { db, taskId } = await setup();
    const item = await addChecklistItem(db, { taskId, text: 'a', actorUserId: 'u1' });
    await setChecklistItemDone(db, { itemId: item.id, done: false, actorUserId: 'u1' });
    await setChecklistItemDone(db, { itemId: item.id, done: true, actorUserId: 'u1' });
    await setChecklistItemDone(db, { itemId: item.id, done: true, actorUserId: 'u1' });
    const kinds = (await listActivity(db, taskId)).map((a) => a.kind).filter((k) => k.startsWith('checklist'));
    expect(kinds).toEqual(['checklist_done']);
  });

  it('activity rolls back with the row change when the activity insert fails', async () => {
    const { db, taskId } = await setup();
    const item = await addChecklistItem(db, { taskId, text: 'a', actorUserId: 'u1' });
    await expect(setChecklistItemDone(db, { itemId: item.id, done: true, actorUserId: 'missing-user' })).rejects.toThrow();
    const [row] = await db.select().from(schema.taskChecklistItem).where(eq(schema.taskChecklistItem.id, item.id));
    expect(row.done).toBe(false);
  });

  it('moveChecklistItem reorders without gaps or duplicates', async () => {
    const { db, taskId } = await setup();
    for (const t of ['a', 'b', 'c', 'd']) await addChecklistItem(db, { taskId, text: t, actorUserId: 'u1' });
    const items = await listChecklist(db, taskId);
    await moveChecklistItem(db, { itemId: items[0].id, toPosition: 2 });
    expect(await texts(db, taskId)).toEqual([['b', 0], ['c', 1], ['a', 2], ['d', 3]]);
    await moveChecklistItem(db, { itemId: items[3].id, toPosition: 0 });
    expect(await texts(db, taskId)).toEqual([['d', 0], ['b', 1], ['c', 2], ['a', 3]]);
    await moveChecklistItem(db, { itemId: items[3].id, toPosition: 99 });
    expect(await texts(db, taskId)).toEqual([['b', 0], ['c', 1], ['a', 2], ['d', 3]]);
  });

  it('deleteChecklistItem closes the gap', async () => {
    const { db, taskId } = await setup();
    for (const t of ['a', 'b', 'c']) await addChecklistItem(db, { taskId, text: t, actorUserId: 'u1' });
    const items = await listChecklist(db, taskId);
    await deleteChecklistItem(db, items[1].id);
    expect(await texts(db, taskId)).toEqual([['a', 0], ['c', 1]]);
  });

  it('unknown item id throws ChecklistItemNotFoundError', async () => {
    const { db } = await setup();
    const nf = ChecklistItemNotFoundError;
    await expect(setChecklistItemDone(db, { itemId: 'x', done: true, actorUserId: 'u1' })).rejects.toBeInstanceOf(nf);
    await expect(renameChecklistItem(db, { itemId: 'x', text: 'a' })).rejects.toBeInstanceOf(nf);
    await expect(moveChecklistItem(db, { itemId: 'x', toPosition: 0 })).rejects.toBeInstanceOf(nf);
    await expect(deleteChecklistItem(db, 'x')).rejects.toBeInstanceOf(nf);
  });
});
