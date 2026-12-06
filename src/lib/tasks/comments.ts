import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Role, TaskComment } from '@/db/schema';
import { hasAnyRole } from '@/lib/session';
import { recordActivity } from './activity';
import { TaskNotFoundError } from './service';

export class TaskCommentNotFoundError extends Error {
  constructor(message = 'Comment not found') { super(message); this.name = 'TaskCommentNotFoundError'; }
}

export class TaskCommentForbiddenError extends Error {
  constructor(message = 'You can only delete your own comments') { super(message); this.name = 'TaskCommentForbiddenError'; }
}

export class TaskCommentBodyError extends Error {
  constructor(message = 'Comment must not be empty') { super(message); this.name = 'TaskCommentBodyError'; }
}

export async function addTaskComment(db: Db, i: { taskId: string; authorUserId: string; body: string }): Promise<TaskComment> {
  const body = i.body.trim();
  if (!body) throw new TaskCommentBodyError();
  return db.transaction(async (tx) => {
    const [t] = await tx.select({ id: schema.task.id }).from(schema.task).where(eq(schema.task.id, i.taskId));
    if (!t) throw new TaskNotFoundError();
    const [row] = await tx.insert(schema.taskComment).values({
      id: randomUUID(), taskId: i.taskId, authorUserId: i.authorUserId, body,
    }).returning();
    await recordActivity(tx as unknown as Db, {
      taskId: i.taskId, actorUserId: i.authorUserId, kind: 'comment_added', detail: { commentId: row.id },
    });
    return row;
  });
}

export async function listTaskComments(
  db: Db,
  taskId: string,
): Promise<Array<TaskComment & { authorName: string | null; authorNickname: string | null; authorEmail: string; authorIsPublic: boolean }>> {
  const rows = await db
    .select({ comment: schema.taskComment, authorName: schema.user.name, authorNickname: schema.user.nickname, authorEmail: schema.user.email, authorIsPublic: schema.user.isPublicMember })
    .from(schema.taskComment)
    .innerJoin(schema.user, eq(schema.user.id, schema.taskComment.authorUserId))
    .where(eq(schema.taskComment.taskId, taskId))
    .orderBy(asc(schema.taskComment.createdAt), asc(schema.taskComment.id));
  return rows.map((r) => ({ ...r.comment, authorName: r.authorName, authorNickname: r.authorNickname, authorEmail: r.authorEmail, authorIsPublic: r.authorIsPublic }));
}

/** Author may delete their own comment; `admin` may delete any. */
export async function deleteTaskComment(db: Db, i: { commentId: string; actor: { id: string; roles: Role[] } }): Promise<void> {
  const [comment] = await db.select().from(schema.taskComment).where(eq(schema.taskComment.id, i.commentId));
  if (!comment) throw new TaskCommentNotFoundError();
  if (comment.authorUserId !== i.actor.id && !hasAnyRole(i.actor, ['admin'])) throw new TaskCommentForbiddenError();
  await db.delete(schema.taskComment).where(eq(schema.taskComment.id, i.commentId));
}
