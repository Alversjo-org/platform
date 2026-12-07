import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, isNotNull, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Task, TaskStatus } from '@/db/schema';
import { recordActivity } from './activity';

import { TaskNotFoundError } from './errors';
import { assertLiveStandaloneTask } from './guard';

export { TaskNotFoundError };

export class TaskTextError extends Error {
  constructor(message = 'A task needs a description') { super(message); this.name = 'TaskTextError'; }
}

const MAX_TEXT = 500;
const MAX_DETAILS = 5000;
const tooLong = () => new TaskTextError(`A description can be at most ${MAX_TEXT} characters`);

export type CreateTaskInput = {
  description: string;
  createdByUserId: string;
  assigneeUserId?: string | null;
  projectId?: string | null;
  imageUrl?: string | null;
};

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** A live, standalone (board) task: not deleted, not an event's sub-task (R17). */
const boardTask = () => [isNull(schema.task.deletedAt), isNull(schema.task.projectId)];

const ALL_STATUSES: TaskStatus[] = ['backlog', 'doing', 'done'];

/**
 * Takes a transaction-scoped advisory lock per status column, always in sorted order (no deadlocks).
 * Row locks are not enough: under READ COMMITTED a waiting `SELECT ... FOR UPDATE` still returns its
 * old snapshot, and an empty column has no rows to lock. Column reads must happen in a later statement.
 * Moves lock every column (the task's source column can change before we know it); the board is small.
 */
async function lockColumns(tx: Tx, statuses: TaskStatus[] = ALL_STATUSES): Promise<void> {
  for (const status of [...new Set(statuses)].sort()) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'task-col:' + status}))`);
  }
}

async function lastRank(tx: Tx, status: TaskStatus): Promise<number> {
  const [r] = await tx.select({ max: sql<number | null>`max(${schema.task.rank})` }).from(schema.task)
    .where(and(eq(schema.task.status, status), isNull(schema.task.deletedAt)));
  return (r?.max ?? 0) + 1;
}

export async function createTask(db: Db, input: CreateTaskInput): Promise<Task> {
  if (input.description.length > MAX_TEXT) throw tooLong();
  return db.transaction(async (tx) => {
    await lockColumns(tx, ['backlog']);
    const id = randomUUID();
    const [row] = await tx.insert(schema.task).values({
      id,
      description: input.description,
      createdByUserId: input.createdByUserId,
      assigneeUserId: input.assigneeUserId ?? null,
      projectId: input.projectId ?? null,
      imageUrl: input.imageUrl ?? null,
      rank: await lastRank(tx, 'backlog'), // last in its (backlog) column
    }).returning();
    await recordActivity(tx as unknown as Db, { taskId: id, actorUserId: input.createdByUserId, kind: 'created' });
    return row;
  });
}

/** `filter` omitted/`projectId` undefined → all tasks; `projectId: null` → standalone only; a string → that project's. Deleted tasks are left out. */
export async function listTasks(db: Db, filter: { projectId?: string | null } = {}): Promise<Task[]> {
  const conditions: SQL[] = [isNull(schema.task.deletedAt)];
  if (filter.projectId === null) conditions.push(isNull(schema.task.projectId));
  else if (filter.projectId !== undefined) conditions.push(eq(schema.task.projectId, filter.projectId));
  return db.select().from(schema.task).where(and(...conditions)).orderBy(asc(schema.task.rank), asc(schema.task.createdAt));
}

/** Deleted standalone tasks, most recently deleted first. Ask for `limit + 1` to know whether there are more. */
export async function listDeletedTasks(db: Db, input: { limit: number }): Promise<Task[]> {
  return db.select().from(schema.task)
    .where(and(isNotNull(schema.task.deletedAt), isNull(schema.task.projectId)))
    .orderBy(desc(schema.task.deletedAt), desc(schema.task.id))
    .limit(input.limit);
}

const MIN_GAP = 1e-6;

/** Does the move inside an open transaction that already holds the column locks. */
async function moveInTx(
  tx: Tx,
  i: { taskId: string; status: TaskStatus; afterTaskId: string | null; actorUserId: string },
): Promise<Task> {
  const current = await assertLiveStandaloneTask(tx as unknown as Db, i.taskId);
  if (i.afterTaskId === i.taskId) throw new TaskNotFoundError('Cannot place a task after itself');

  const loadColumn = () => tx.select({ id: schema.task.id, rank: schema.task.rank }).from(schema.task)
    .where(and(eq(schema.task.status, i.status), isNull(schema.task.deletedAt), ne(schema.task.id, i.taskId)))
    .orderBy(asc(schema.task.rank), asc(schema.task.createdAt), asc(schema.task.id));
  let column = await loadColumn();

  const afterIdx = () => column.findIndex((t) => t.id === i.afterTaskId);
  if (i.afterTaskId !== null && afterIdx() < 0) throw new TaskNotFoundError('Neighbour task not found in target column');
  if (i.afterTaskId !== null) {
    const idx = afterIdx();
    if (idx + 1 < column.length && column[idx + 1].rank - column[idx].rank < MIN_GAP) {
      for (const [n, t] of column.entries()) {
        await tx.update(schema.task).set({ rank: n + 1 }).where(eq(schema.task.id, t.id));
      }
      column = column.map((t, n) => ({ ...t, rank: n + 1 }));
    }
  }

  let rank: number;
  if (i.afterTaskId === null) rank = column.length ? column[0].rank - 1 : 1;
  else {
    const idx = afterIdx();
    const next = column[idx + 1];
    rank = next ? (column[idx].rank + next.rank) / 2 : column[idx].rank + 1;
  }

  const [row] = await tx.update(schema.task)
    .set({ status: i.status, rank, updatedAt: new Date() })
    .where(eq(schema.task.id, i.taskId))
    .returning();
  await recordActivity(tx as unknown as Db, { taskId: i.taskId, actorUserId: i.actorUserId, kind: 'moved', detail: { from: current.status, to: i.status } });
  return row;
}

/** Places a task after `afterTaskId` in the `status` column (null = top). Serialised by column advisory locks. */
export async function moveTask(
  db: Db,
  i: { taskId: string; status: TaskStatus; afterTaskId: string | null; actorUserId: string },
): Promise<Task> {
  return db.transaction(async (tx) => {
    await lockColumns(tx);
    return moveInTx(tx, i);
  });
}

/** Moves a task to the bottom of another status column, recording a `moved` activity. Same status is a no-op. */
export async function updateTaskStatus(db: Db, input: { taskId: string; status: TaskStatus; actorUserId: string }): Promise<Task> {
  return db.transaction(async (tx) => {
    await lockColumns(tx);
    const existing = await assertLiveStandaloneTask(tx as unknown as Db, input.taskId);
    if (existing.status === input.status) return existing;
    const [last] = await tx.select({ id: schema.task.id }).from(schema.task)
      .where(and(eq(schema.task.status, input.status), isNull(schema.task.deletedAt)))
      .orderBy(desc(schema.task.rank), desc(schema.task.createdAt), desc(schema.task.id)).limit(1);
    return moveInTx(tx, { taskId: input.taskId, status: input.status, afterTaskId: last?.id ?? null, actorUserId: input.actorUserId });
  });
}

/** Tasks are self-service: you can take an unassigned one for yourself, never put one on someone else or take theirs. */
export async function claimTask(db: Db, input: { taskId: string; userId: string }): Promise<Task> {
  const [row] = await db.update(schema.task)
    .set({ assigneeUserId: input.userId, updatedAt: new Date() })
    .where(and(eq(schema.task.id, input.taskId), isNull(schema.task.assigneeUserId), ...boardTask()))
    .returning();
  if (row) {
    await recordActivity(db, { taskId: row.id, actorUserId: input.userId, kind: 'assigned', detail: { userId: input.userId } });
    return row;
  }
  return assertLiveStandaloneTask(db, input.taskId);
}

/** Lets go of a task, but only if it is yours; someone else's assignment is left alone. */
export async function releaseTask(db: Db, input: { taskId: string; userId: string }): Promise<Task> {
  const [row] = await db.update(schema.task)
    .set({ assigneeUserId: null, updatedAt: new Date() })
    .where(and(eq(schema.task.id, input.taskId), eq(schema.task.assigneeUserId, input.userId), ...boardTask()))
    .returning();
  if (row) {
    await recordActivity(db, { taskId: row.id, actorUserId: input.userId, kind: 'unassigned', detail: { userId: input.userId } });
    return row;
  }
  return assertLiveStandaloneTask(db, input.taskId);
}

/**
 * Soft delete: the task disappears from the board but stays restorable. Deleting twice keeps the first deletion time.
 * Unknown ids and project sub-tasks throw `TaskNotFoundError`.
 */
export async function deleteTask(db: Db, input: { taskId: string; userId: string }): Promise<void> {
  const rows = await db.update(schema.task)
    .set({ deletedAt: new Date(), deletedByUserId: input.userId, updatedAt: new Date() })
    .where(and(eq(schema.task.id, input.taskId), ...boardTask()))
    .returning({ id: schema.task.id });
  if (rows.length) await recordActivity(db, { taskId: input.taskId, actorUserId: input.userId, kind: 'deleted' });
  else await assertLiveStandaloneTask(db, input.taskId, { allowDeleted: true });
}

/** Brings a deleted task back at the bottom of its column. Restoring a live task is a no-op. */
export async function restoreTask(db: Db, taskId: string, actorUserId: string): Promise<Task> {
  return db.transaction(async (tx) => {
    await lockColumns(tx);
    const existing = await assertLiveStandaloneTask(tx as unknown as Db, taskId, { allowDeleted: true });
    if (!existing.deletedAt) return existing;
    const [row] = await tx.update(schema.task)
      .set({ deletedAt: null, deletedByUserId: null, rank: await lastRank(tx, existing.status), updatedAt: new Date() })
      .where(and(eq(schema.task.id, taskId), isNotNull(schema.task.deletedAt)))
      .returning();
    if (!row) return existing;
    await recordActivity(tx as unknown as Db, { taskId, actorUserId, kind: 'restored' });
    return row;
  });
}

/** Edits the description (the task's only text). Not logged in the activity feed. */
export async function updateTaskText(db: Db, i: { taskId: string; description: string; actorUserId: string }): Promise<Task> {
  const description = i.description.trim();
  if (!description) throw new TaskTextError();
  if (description.length > MAX_TEXT) throw tooLong();
  const [row] = await db.update(schema.task)
    .set({ description, updatedAt: new Date() })
    .where(and(eq(schema.task.id, i.taskId), ...boardTask()))
    .returning();
  if (!row) throw new TaskNotFoundError();
  return row;
}

/** Edits the card's optional multi-line details (R15): trimmed, empty clears it, at most 5000 characters. Not logged. */
export async function updateTaskDetails(db: Db, i: { taskId: string; details: string; actorUserId: string }): Promise<Task> {
  const details = i.details.trim();
  if (details.length > MAX_DETAILS) throw new TaskTextError(`Details can be at most ${MAX_DETAILS} characters`);
  const [row] = await db.update(schema.task)
    .set({ details: details === '' ? null : details, updatedAt: new Date() })
    .where(and(eq(schema.task.id, i.taskId), ...boardTask()))
    .returning();
  if (!row) throw new TaskNotFoundError();
  return row;
}

/** Removes the legacy single `imageUrl`. Records `file_removed` ({ legacy: true }) only when there was one. */
export async function clearTaskImage(db: Db, i: { taskId: string; actorUserId: string }): Promise<Task> {
  return db.transaction(async (tx) => {
    const cur = await assertLiveStandaloneTask(tx as unknown as Db, i.taskId);
    if (cur.imageUrl === null) return cur;
    const [row] = await tx.update(schema.task).set({ imageUrl: null, updatedAt: new Date() }).where(eq(schema.task.id, i.taskId)).returning();
    await recordActivity(tx as unknown as Db, { taskId: i.taskId, actorUserId: i.actorUserId, kind: 'file_removed', detail: { legacy: true } });
    return row;
  });
}
