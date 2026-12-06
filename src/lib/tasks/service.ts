import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, isNotNull, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Task, TaskStatus } from '@/db/schema';
import { recordActivity } from './activity';

export class TaskNotFoundError extends Error {
  constructor(message = 'Task not found') { super(message); this.name = 'TaskNotFoundError'; }
}

export type CreateTaskInput = {
  description: string;
  createdByUserId: string;
  assigneeUserId?: string | null;
  projectId?: string | null;
  imageUrl?: string | null;
};

export async function createTask(db: Db, input: CreateTaskInput): Promise<Task> {
  const id = randomUUID();
  const [row] = await db.insert(schema.task).values({
    id,
    description: input.description,
    createdByUserId: input.createdByUserId,
    assigneeUserId: input.assigneeUserId ?? null,
    projectId: input.projectId ?? null,
    imageUrl: input.imageUrl ?? null,
    // Last in its (backlog) column.
    rank: sql`(select coalesce(max(${schema.task.rank}), 0) + 1 from ${schema.task} where ${schema.task.status} = 'backlog' and ${schema.task.deletedAt} is null)`,
  }).returning();
  await recordActivity(db, { taskId: id, actorUserId: input.createdByUserId, kind: 'created' });
  return row;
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

/** Moves a task to the end of another status column, recording a `moved` activity. */
export async function updateTaskStatus(db: Db, input: { taskId: string; status: TaskStatus; actorUserId: string }): Promise<Task> {
  const [existing] = await db.select().from(schema.task).where(eq(schema.task.id, input.taskId));
  if (!existing) throw new TaskNotFoundError();
  if (existing.status === input.status) return existing;
  const [row] = await db.update(schema.task)
    .set({
      status: input.status,
      rank: sql`(select coalesce(max(${schema.task.rank}), 0) + 1 from ${schema.task} where ${schema.task.status} = ${input.status} and ${schema.task.deletedAt} is null)`,
      updatedAt: new Date(),
    })
    .where(eq(schema.task.id, input.taskId))
    .returning();
  if (!row) throw new TaskNotFoundError();
  await recordActivity(db, { taskId: row.id, actorUserId: input.actorUserId, kind: 'moved', detail: { from: existing.status, to: input.status } });
  return row;
}

const MIN_GAP = 1e-6;

/** Places a task after `afterTaskId` in the `status` column (null = top). Serialised per column via row locks. */
export async function moveTask(
  db: Db,
  i: { taskId: string; status: TaskStatus; afterTaskId: string | null; actorUserId: string },
): Promise<Task> {
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(schema.task).where(eq(schema.task.id, i.taskId)).for('update');
    if (!current || current.deletedAt) throw new TaskNotFoundError();
    if (i.afterTaskId === i.taskId) throw new TaskNotFoundError('Cannot place a task after itself');

    const loadColumn = () => tx.select({ id: schema.task.id, rank: schema.task.rank }).from(schema.task)
      .where(and(eq(schema.task.status, i.status), isNull(schema.task.deletedAt), ne(schema.task.id, i.taskId)))
      .orderBy(asc(schema.task.rank), asc(schema.task.createdAt), asc(schema.task.id))
      .for('update');
    let column = await loadColumn();

    const place = (cols: typeof column): number => {
      if (i.afterTaskId === null) return cols.length ? cols[0].rank - 1 : 1;
      const idx = cols.findIndex((t) => t.id === i.afterTaskId);
      if (idx < 0) throw new TaskNotFoundError('Neighbour task not found in target column');
      const next = cols[idx + 1];
      return next ? (cols[idx].rank + next.rank) / 2 : cols[idx].rank + 1;
    };
    const gapTooSmall = (cols: typeof column): boolean => {
      if (i.afterTaskId === null) return false;
      const idx = cols.findIndex((t) => t.id === i.afterTaskId);
      return idx >= 0 && idx + 1 < cols.length && cols[idx + 1].rank - cols[idx].rank < MIN_GAP;
    };

    if (gapTooSmall(column)) {
      for (const [n, t] of column.entries()) {
        await tx.update(schema.task).set({ rank: n + 1 }).where(eq(schema.task.id, t.id));
      }
      column = column.map((t, n) => ({ ...t, rank: n + 1 }));
    }
    const rank = place(column);

    const [row] = await tx.update(schema.task)
      .set({ status: i.status, rank, updatedAt: new Date() })
      .where(eq(schema.task.id, i.taskId))
      .returning();
    await recordActivity(tx as unknown as Db, { taskId: i.taskId, actorUserId: i.actorUserId, kind: 'moved', detail: { from: current.status, to: i.status } });
    return row;
  });
}

/** Tasks are self-service: you can take an unassigned one for yourself, never put one on someone else or take theirs. */
export async function claimTask(db: Db, input: { taskId: string; userId: string }): Promise<Task> {
  const [row] = await db.update(schema.task)
    .set({ assigneeUserId: input.userId, updatedAt: new Date() })
    .where(and(eq(schema.task.id, input.taskId), isNull(schema.task.assigneeUserId)))
    .returning();
  if (row) {
    await recordActivity(db, { taskId: row.id, actorUserId: input.userId, kind: 'assigned', detail: { userId: input.userId } });
    return row;
  }
  const [existing] = await db.select().from(schema.task).where(eq(schema.task.id, input.taskId));
  if (!existing) throw new TaskNotFoundError();
  return existing;
}

/** Lets go of a task, but only if it is yours; someone else's assignment is left alone. */
export async function releaseTask(db: Db, input: { taskId: string; userId: string }): Promise<Task> {
  const [row] = await db.update(schema.task)
    .set({ assigneeUserId: null, updatedAt: new Date() })
    .where(and(eq(schema.task.id, input.taskId), eq(schema.task.assigneeUserId, input.userId)))
    .returning();
  if (row) {
    await recordActivity(db, { taskId: row.id, actorUserId: input.userId, kind: 'unassigned', detail: { userId: input.userId } });
    return row;
  }
  const [existing] = await db.select().from(schema.task).where(eq(schema.task.id, input.taskId));
  if (!existing) throw new TaskNotFoundError();
  return existing;
}

/** Soft delete: the task disappears from the board but stays restorable. Deleting twice keeps the first deletion time. */
export async function deleteTask(db: Db, input: { taskId: string; userId: string }): Promise<void> {
  const rows = await db.update(schema.task)
    .set({ deletedAt: new Date(), deletedByUserId: input.userId, updatedAt: new Date() })
    .where(and(eq(schema.task.id, input.taskId), isNull(schema.task.deletedAt)))
    .returning({ id: schema.task.id });
  if (rows.length) await recordActivity(db, { taskId: input.taskId, actorUserId: input.userId, kind: 'deleted' });
}

export async function restoreTask(db: Db, taskId: string, actorUserId: string): Promise<Task> {
  const [row] = await db.update(schema.task)
    .set({ deletedAt: null, deletedByUserId: null, updatedAt: new Date() })
    .where(eq(schema.task.id, taskId))
    .returning();
  if (!row) throw new TaskNotFoundError();
  await recordActivity(db, { taskId, actorUserId, kind: 'restored' });
  return row;
}
