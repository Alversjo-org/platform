import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@/db';
import { createTask, TaskNotFoundError } from './service';
import { listActivity } from './activity';
import {
  addTaskComment, deleteTaskComment, listTaskComments,
  TaskCommentBodyError, TaskCommentForbiddenError, TaskCommentNotFoundError,
} from './comments';

async function setup() {
  const db = await createDb('pglite://memory');
  await db.insert(schema.user).values([
    { id: 'u1', email: 'u1@example.org', name: 'One' },
    { id: 'u2', email: 'u2@example.org' },
    { id: 'u3', email: 'u3@example.org' },
  ]);
  const t = await createTask(db, { description: 'Task', createdByUserId: 'u1' });
  return { db, taskId: t.id };
}
const count = async (db: Awaited<ReturnType<typeof setup>>['db'], id: string) =>
  (await db.select().from(schema.taskComment).where(eq(schema.taskComment.id, id))).length;

const tick = () => new Promise((r) => setTimeout(r, 8));

describe('tasks/comments', () => {
  it('trims bodies and rejects empty ones', async () => {
    const { db, taskId } = await setup();
    const c = await addTaskComment(db, { taskId, authorUserId: 'u1', body: '  hej  ' });
    expect(c.body).toBe('hej');
    await expect(addTaskComment(db, { taskId, authorUserId: 'u1', body: '  \n ' })).rejects.toBeInstanceOf(TaskCommentBodyError);
  });

  it('add to an unknown task throws TaskNotFoundError', async () => {
    const { db } = await setup();
    await expect(addTaskComment(db, { taskId: 'nope', authorUserId: 'u1', body: 'x' })).rejects.toBeInstanceOf(TaskNotFoundError);
  });

  it('lists oldest first with author info', async () => {
    const { db, taskId } = await setup();
    await addTaskComment(db, { taskId, authorUserId: 'u1', body: 'first' });
    await tick();
    await addTaskComment(db, { taskId, authorUserId: 'u2', body: 'second' });
    await tick();
    await addTaskComment(db, { taskId, authorUserId: 'u1', body: 'third' });
    const list = await listTaskComments(db, taskId);
    expect(list.map((c) => c.body)).toEqual(['first', 'second', 'third']);
    expect(list[0].authorName).toBe('One');
    // No email in the shape: names go through visibleName, which never needs it.
    expect(list.every((c) => !('authorEmail' in c))).toBe(true);
    expect(JSON.stringify(list)).not.toContain('@example.org');
  });

  it('records comment_added', async () => {
    const { db, taskId } = await setup();
    const c = await addTaskComment(db, { taskId, authorUserId: 'u2', body: 'hi' });
    const acts = (await listActivity(db, taskId)).filter((a) => a.kind === 'comment_added');
    expect(acts).toHaveLength(1);
    expect(acts[0].actorUserId).toBe('u2');
    expect(JSON.stringify(acts[0].detail)).toContain(c.id);
  });

  it('the author can delete their own comment', async () => {
    const { db, taskId } = await setup();
    const c = await addTaskComment(db, { taskId, authorUserId: 'u2', body: 'mine' });
    await deleteTaskComment(db, { commentId: c.id, actor: { id: 'u2', roles: [] } });
    expect(await count(db, c.id)).toBe(0);
  });

  it('an admin can delete anyone\'s comment', async () => {
    const { db, taskId } = await setup();
    const c = await addTaskComment(db, { taskId, authorUserId: 'u2', body: 'x' });
    await deleteTaskComment(db, { commentId: c.id, actor: { id: 'u3', roles: ['admin'] } });
    expect(await count(db, c.id)).toBe(0);
  });

  it('any other member gets TaskCommentForbiddenError and the row remains', async () => {
    const { db, taskId } = await setup();
    const c = await addTaskComment(db, { taskId, authorUserId: 'u2', body: 'x' });
    await expect(deleteTaskComment(db, { commentId: c.id, actor: { id: 'u3', roles: [] } })).rejects.toBeInstanceOf(TaskCommentForbiddenError);
    expect(await count(db, c.id)).toBe(1);
  });

  it('deleting an unknown comment throws TaskCommentNotFoundError', async () => {
    const { db } = await setup();
    await expect(deleteTaskComment(db, { commentId: 'nope', actor: { id: 'u1', roles: ['admin'] } })).rejects.toBeInstanceOf(TaskCommentNotFoundError);
  });
});
