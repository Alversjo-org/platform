import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@/db';
import { claimTask, createTask, deleteTask, listDeletedTasks, listTasks, releaseTask, restoreTask, TaskNotFoundError, updateTaskStatus } from './service';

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

  it('deleteTask hides the task, lists it newest-deleted-first with a limit, and restoreTask brings it back', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      const t = await createTask(db, { description: `t${i}`, createdByUserId: 'u1' });
      ids.push(t.id);
    }
    // delete in order, so t11 is the most recent deletion
    for (const id of ids) {
      await deleteTask(db, { taskId: id, userId: 'u1' });
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(await listTasks(db, { projectId: null })).toHaveLength(0);
    const first10 = await listDeletedTasks(db, { limit: 10 });
    expect(first10.map((t) => t.description)).toEqual(['t11', 't10', 't9', 't8', 't7', 't6', 't5', 't4', 't3', 't2']);
    expect(first10[0].deletedByUserId).toBe('u1');
    expect(await listDeletedTasks(db, { limit: 20 })).toHaveLength(12);

    const restored = await restoreTask(db, ids[11]);
    expect(restored.deletedAt).toBeNull();
    expect(restored.deletedByUserId).toBeNull();
    expect((await listTasks(db, { projectId: null })).map((t) => t.description)).toEqual(['t11']);
    expect(await listDeletedTasks(db, { limit: 20 })).toHaveLength(11);
    await expect(restoreTask(db, 'missing')).rejects.toThrow(TaskNotFoundError);
  });

  it('deleting a project cascades to its tasks', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    await db.insert(schema.project).values(project('p1'));
    await createTask(db, { description: 'sub', createdByUserId: 'u1', projectId: 'p1' });
    expect(await listTasks(db, { projectId: 'p1' })).toHaveLength(1);
    await db.delete(schema.project).where(eq(schema.project.id, 'p1'));
    expect(await listTasks(db, { projectId: 'p1' })).toHaveLength(0);
  });
});
