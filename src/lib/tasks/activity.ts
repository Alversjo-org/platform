import { randomUUID } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { TaskActivity } from '@/db/schema';

export type ActivityKind =
  | 'created' | 'moved' | 'assigned' | 'unassigned' | 'label_added' | 'label_removed'
  | 'due_set' | 'due_cleared' | 'place_set' | 'place_cleared' | 'checklist_done' | 'checklist_undone'
  | 'comment_added' | 'file_added' | 'file_removed' | 'deleted' | 'restored';

export async function recordActivity(
  db: Db,
  i: { taskId: string; actorUserId: string; kind: ActivityKind; detail?: Record<string, unknown> },
): Promise<void> {
  await db.insert(schema.taskActivity).values({
    id: randomUUID(),
    taskId: i.taskId,
    actorUserId: i.actorUserId,
    kind: i.kind,
    detail: i.detail ?? null,
  });
}

/** Newest first. */
export async function listActivity(db: Db, taskId: string, limit = 50): Promise<TaskActivity[]> {
  return db.select().from(schema.taskActivity)
    .where(eq(schema.taskActivity.taskId, taskId))
    .orderBy(desc(schema.taskActivity.createdAt), desc(schema.taskActivity.id))
    .limit(limit);
}
