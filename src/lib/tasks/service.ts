import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, isNotNull, isNull, type SQL } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Task, TaskStatus } from '@/db/schema';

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
  const [row] = await db.insert(schema.task).values({
    id: randomUUID(),
    description: input.description,
    createdByUserId: input.createdByUserId,
    assigneeUserId: input.assigneeUserId ?? null,
    projectId: input.projectId ?? null,
    imageUrl: input.imageUrl ?? null,
  }).returning();
  return row;
}

/** `filter` omitted/`projectId` undefined → all tasks; `projectId: null` → standalone only; a string → that project's. Deleted tasks are left out. */
export async function listTasks(db: Db, filter: { projectId?: string | null } = {}): Promise<Task[]> {
  const conditions: SQL[] = [isNull(schema.task.deletedAt)];
  if (filter.projectId === null) conditions.push(isNull(schema.task.projectId));
  else if (filter.projectId !== undefined) conditions.push(eq(schema.task.projectId, filter.projectId));
  return db.select().from(schema.task).where(and(...conditions)).orderBy(asc(schema.task.createdAt));
}

/** Deleted standalone tasks, most recently deleted first. Ask for `limit + 1` to know whether there are more. */
export async function listDeletedTasks(db: Db, input: { limit: number }): Promise<Task[]> {
  return db.select().from(schema.task)
    .where(and(isNotNull(schema.task.deletedAt), isNull(schema.task.projectId)))
    .orderBy(desc(schema.task.deletedAt), desc(schema.task.id))
    .limit(input.limit);
}

async function updateTask(db: Db, taskId: string, set: Partial<Pick<Task, 'status' | 'assigneeUserId'>>): Promise<Task> {
  const [row] = await db.update(schema.task)
    .set({ ...set, updatedAt: new Date() })
    .where(eq(schema.task.id, taskId))
    .returning();
  if (!row) throw new TaskNotFoundError();
  return row;
}

export function updateTaskStatus(db: Db, input: { taskId: string; status: TaskStatus }): Promise<Task> {
  return updateTask(db, input.taskId, { status: input.status });
}

/** Tasks are self-service: you can take an unassigned one for yourself, never put one on someone else or take theirs. */
export async function claimTask(db: Db, input: { taskId: string; userId: string }): Promise<Task> {
  const [row] = await db.update(schema.task)
    .set({ assigneeUserId: input.userId, updatedAt: new Date() })
    .where(and(eq(schema.task.id, input.taskId), isNull(schema.task.assigneeUserId)))
    .returning();
  if (row) return row;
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
  if (row) return row;
  const [existing] = await db.select().from(schema.task).where(eq(schema.task.id, input.taskId));
  if (!existing) throw new TaskNotFoundError();
  return existing;
}

/** Soft delete: the task disappears from the board but stays restorable. Deleting twice keeps the first deletion time. */
export async function deleteTask(db: Db, input: { taskId: string; userId: string }): Promise<void> {
  await db.update(schema.task)
    .set({ deletedAt: new Date(), deletedByUserId: input.userId, updatedAt: new Date() })
    .where(and(eq(schema.task.id, input.taskId), isNull(schema.task.deletedAt)));
}

export async function restoreTask(db: Db, taskId: string): Promise<Task> {
  const [row] = await db.update(schema.task)
    .set({ deletedAt: null, deletedByUserId: null, updatedAt: new Date() })
    .where(eq(schema.task.id, taskId))
    .returning();
  if (!row) throw new TaskNotFoundError();
  return row;
}
