import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@/db';
import { claimTask, createTask, deleteTask, listTasks, releaseTask, TaskNotFoundError, updateTaskStatus } from './service';

const project = (id: string) => ({ id, slug: id, title: id.toUpperCase(), kind: 'build' as const, status: 'draft' as const, ownerUserId: 'u1' });

describe('tasks/service', () => {
  it('createTask defaults to backlog status and no assignee', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    const t = await createTask(db, { description: 'Fix the gate', createdByUserId: 'u1' });
    expect(t.status).toBe('backlog');
    expect(t.assigneeUserId).toBeNull();
    expect(t.createdByUserId).toBe('u1');
  });

  it('listTasks(undefined) returns every task; {projectId: null} returns only standalone ones; {projectId: X} returns only that project’s', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    await db.insert(schema.project).values(project('p1'));
    await createTask(db, { description: 'standalone', createdByUserId: 'u1' });
    await createTask(db, { description: 'sub-todo', createdByUserId: 'u1', projectId: 'p1' });
    expect(await listTasks(db)).toHaveLength(2);
    expect(await listTasks(db, { projectId: null })).toHaveLength(1);
    expect(await listTasks(db, { projectId: 'p1' })).toHaveLength(1);
    expect(await listTasks(db, { projectId: 'does-not-exist' })).toHaveLength(0);
  });

  it('updateTaskStatus changes the status and throws for an unknown id', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    const t = await createTask(db, { description: 'x', createdByUserId: 'u1' });
    const updated = await updateTaskStatus(db, { taskId: t.id, status: 'doing' });
    expect(updated.status).toBe('doing');
    await expect(updateTaskStatus(db, { taskId: 'missing', status: 'done' })).rejects.toThrow(TaskNotFoundError);
  });

  it('claimTask assigns to the caller; releaseTask only lets go of your own task', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values([{ id: 'u1', email: 'u1@example.org' }, { id: 'u2', email: 'u2@example.org' }]);
    const t = await createTask(db, { description: 'x', createdByUserId: 'u1' });
    expect((await claimTask(db, { taskId: t.id, userId: 'u2' })).assigneeUserId).toBe('u2');
    // u1 can neither take over nor clear u2's assignment
    expect((await claimTask(db, { taskId: t.id, userId: 'u1' })).assigneeUserId).toBe('u2');
    expect((await releaseTask(db, { taskId: t.id, userId: 'u1' })).assigneeUserId).toBe('u2');
    expect((await releaseTask(db, { taskId: t.id, userId: 'u2' })).assigneeUserId).toBeNull();
    await expect(claimTask(db, { taskId: 'missing', userId: 'u1' })).rejects.toThrow(TaskNotFoundError);
    await expect(releaseTask(db, { taskId: 'missing', userId: 'u1' })).rejects.toThrow(TaskNotFoundError);
  });

  it('deleteTask removes the row; deleting a project cascades to its tasks', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    await db.insert(schema.project).values(project('p1'));
    const standalone = await createTask(db, { description: 'x', createdByUserId: 'u1' });
    await createTask(db, { description: 'sub', createdByUserId: 'u1', projectId: 'p1' });
    await deleteTask(db, standalone.id);
    expect(await listTasks(db, { projectId: null })).toHaveLength(0);
    await db.delete(schema.project).where(eq(schema.project.id, 'p1'));
    expect(await listTasks(db, { projectId: 'p1' })).toHaveLength(0);
  });
});
