import { eq } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Task } from '@/db/schema';
import { TaskNotFoundError } from './errors';

/**
 * The board's tasks are standalone (no `projectId`) and, for writes, not deleted (R17). Returns the row or throws
 * `TaskNotFoundError`, so a replayed or hand-made form can't write to a deleted card or an event's sub-task.
 * Pass a transaction (cast to `Db`) to read inside it; `allowDeleted` is for restore flows.
 */
export async function assertLiveStandaloneTask(db: Db, taskId: string, opts: { allowDeleted?: boolean } = {}): Promise<Task> {
  if (!taskId) throw new TaskNotFoundError();
  const [t] = await db.select().from(schema.task).where(eq(schema.task.id, taskId));
  if (!t || t.projectId !== null || (t.deletedAt !== null && !opts.allowDeleted)) throw new TaskNotFoundError();
  return t;
}
