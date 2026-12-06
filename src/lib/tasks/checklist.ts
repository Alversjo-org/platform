import { randomUUID } from 'node:crypto';
import { asc, eq, sql } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { TaskChecklistItem } from '@/db/schema';
import { recordActivity } from './activity';
import { TaskNotFoundError } from './service';

export class ChecklistItemNotFoundError extends Error {
  constructor(message = 'Checklist item not found') { super(message); this.name = 'ChecklistItemNotFoundError'; }
}

export class ChecklistTextError extends Error {
  constructor(message = 'Checklist item text must not be empty') { super(message); this.name = 'ChecklistTextError'; }
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

function cleanText(text: string): string {
  const t = text.trim();
  if (!t) throw new ChecklistTextError();
  return t;
}

/** Serialises position changes per task (transaction-scoped; later reads must be in a later statement). */
async function lockChecklist(tx: Tx, taskId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'task-checklist:' + taskId}))`);
}

async function loadItem(tx: Tx, itemId: string): Promise<TaskChecklistItem> {
  const [item] = await tx.select().from(schema.taskChecklistItem).where(eq(schema.taskChecklistItem.id, itemId));
  if (!item) throw new ChecklistItemNotFoundError();
  return item;
}

/** Finds the item, takes its task's lock, then re-reads it (it may have changed while waiting). */
async function lockItem(tx: Tx, itemId: string): Promise<TaskChecklistItem> {
  const first = await loadItem(tx, itemId);
  await lockChecklist(tx, first.taskId);
  return loadItem(tx, itemId);
}

async function itemsOf(tx: Tx, taskId: string): Promise<TaskChecklistItem[]> {
  return tx.select().from(schema.taskChecklistItem)
    .where(eq(schema.taskChecklistItem.taskId, taskId))
    .orderBy(asc(schema.taskChecklistItem.position), asc(schema.taskChecklistItem.id));
}

async function writePositions(tx: Tx, ordered: TaskChecklistItem[]): Promise<void> {
  for (const [n, it] of ordered.entries()) {
    if (it.position !== n) await tx.update(schema.taskChecklistItem).set({ position: n }).where(eq(schema.taskChecklistItem.id, it.id));
  }
}

export async function addChecklistItem(db: Db, i: { taskId: string; text: string; actorUserId: string }): Promise<TaskChecklistItem> {
  const text = cleanText(i.text);
  return db.transaction(async (tx) => {
    await lockChecklist(tx, i.taskId);
    const [t] = await tx.select({ id: schema.task.id }).from(schema.task).where(eq(schema.task.id, i.taskId));
    if (!t) throw new TaskNotFoundError();
    const existing = await itemsOf(tx, i.taskId);
    const [row] = await tx.insert(schema.taskChecklistItem).values({
      id: randomUUID(), taskId: i.taskId, text, position: existing.length,
    }).returning();
    return row;
  });
}

/** Ticks/unticks an item. No change (already in that state) → no write and no activity. */
export async function setChecklistItemDone(db: Db, i: { itemId: string; done: boolean; actorUserId: string }): Promise<TaskChecklistItem> {
  return db.transaction(async (tx) => {
    const item = await lockItem(tx, i.itemId);
    if (item.done === i.done) return item;
    const [row] = await tx.update(schema.taskChecklistItem)
      .set(i.done ? { done: true, doneByUserId: i.actorUserId, doneAt: new Date() } : { done: false, doneByUserId: null, doneAt: null })
      .where(eq(schema.taskChecklistItem.id, i.itemId))
      .returning();
    await recordActivity(tx as unknown as Db, {
      taskId: item.taskId, actorUserId: i.actorUserId,
      kind: i.done ? 'checklist_done' : 'checklist_undone',
      detail: { itemId: item.id, text: item.text },
    });
    return row;
  });
}

export async function renameChecklistItem(db: Db, i: { itemId: string; text: string }): Promise<TaskChecklistItem> {
  const text = cleanText(i.text);
  const [row] = await db.update(schema.taskChecklistItem).set({ text })
    .where(eq(schema.taskChecklistItem.id, i.itemId)).returning();
  if (!row) throw new ChecklistItemNotFoundError();
  return row;
}

/** Moves an item to `toPosition` (clamped to 0..n-1) and rewrites positions densely. */
export async function moveChecklistItem(db: Db, i: { itemId: string; toPosition: number }): Promise<void> {
  await db.transaction(async (tx) => {
    const item = await lockItem(tx, i.itemId);
    const rest = (await itemsOf(tx, item.taskId)).filter((x) => x.id !== item.id);
    const to = Math.max(0, Math.min(rest.length, Math.trunc(i.toPosition) || 0));
    rest.splice(to, 0, item);
    await writePositions(tx, rest);
  });
}

export async function deleteChecklistItem(db: Db, itemId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const item = await lockItem(tx, itemId);
    await tx.delete(schema.taskChecklistItem).where(eq(schema.taskChecklistItem.id, itemId));
    await writePositions(tx, await itemsOf(tx, item.taskId));
  });
}

export async function listChecklist(db: Db, taskId: string): Promise<TaskChecklistItem[]> {
  return db.select().from(schema.taskChecklistItem)
    .where(eq(schema.taskChecklistItem.taskId, taskId))
    .orderBy(asc(schema.taskChecklistItem.position), asc(schema.taskChecklistItem.id));
}
