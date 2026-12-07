import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@/db';
import { claimTask, createTask, deleteTask, listDeletedTasks, listTasks, releaseTask, moveTask, restoreTask, TaskNotFoundError, TaskTextError, updateTaskDetails, updateTaskStatus, updateTaskText, clearTaskImage } from './service';
import { listActivity } from './activity';

const project = (id: string) => ({ id, slug: id, title: id.toUpperCase(), kind: 'build' as const, status: 'draft' as const, ownerUserId: 'u1' });

// Activity is ordered by created_at desc with a random-id tiebreak; PGlite timestamps are
// millisecond-resolution, so back-to-back mutations can tie. Pause where order is asserted.
const tick = () => new Promise((r) => setTimeout(r, 8));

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
    const updated = await updateTaskStatus(db, { taskId: t.id, status: 'doing', actorUserId: 'u1' });
    expect(updated.status).toBe('doing');
    await expect(updateTaskStatus(db, { taskId: 'missing', status: 'done', actorUserId: 'u1' })).rejects.toThrow(TaskNotFoundError);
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

    const restored = await restoreTask(db, ids[11], 'u1');
    expect(restored.deletedAt).toBeNull();
    expect(restored.deletedByUserId).toBeNull();
    expect((await listTasks(db, { projectId: null })).map((t) => t.description)).toEqual(['t11']);
    expect(await listDeletedTasks(db, { limit: 20 })).toHaveLength(11);
    await expect(restoreTask(db, 'missing', 'u1')).rejects.toThrow(TaskNotFoundError);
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

  async function seed(n: number) {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    const ids: string[] = [];
    for (let k = 0; k < n; k++) ids.push((await createTask(db, { description: `t${k}`, createdByUserId: 'u1' })).id);
    return { db, ids };
  }
  const order = async (db: Awaited<ReturnType<typeof seed>>['db'], status: 'backlog' | 'doing' | 'done') =>
    (await listTasks(db)).filter((t) => t.status === status).map((t) => t.description);

  it('createTask puts new tasks last in the column', async () => {
    const { db } = await seed(3);
    expect(await order(db, 'backlog')).toEqual(['t0', 't1', 't2']);
  });

  it('moveTask places after a neighbour, at the top, and across columns', async () => {
    const { db, ids } = await seed(4);
    await moveTask(db, { taskId: ids[0], status: 'backlog', afterTaskId: ids[2], actorUserId: 'u1' });
    expect(await order(db, 'backlog')).toEqual(['t1', 't2', 't0', 't3']);
    await moveTask(db, { taskId: ids[3], status: 'backlog', afterTaskId: null, actorUserId: 'u1' });
    expect(await order(db, 'backlog')).toEqual(['t3', 't1', 't2', 't0']);
    await moveTask(db, { taskId: ids[1], status: 'doing', afterTaskId: null, actorUserId: 'u1' });
    await moveTask(db, { taskId: ids[2], status: 'doing', afterTaskId: ids[1], actorUserId: 'u1' });
    await moveTask(db, { taskId: ids[0], status: 'doing', afterTaskId: ids[1], actorUserId: 'u1' });
    expect(await order(db, 'doing')).toEqual(['t1', 't0', 't2']);
    expect(await order(db, 'backlog')).toEqual(['t3']);
  });

  it('moving twice to the same slot keeps ranks distinct and ordered', async () => {
    const { db, ids } = await seed(3);
    await moveTask(db, { taskId: ids[2], status: 'backlog', afterTaskId: ids[0], actorUserId: 'u1' });
    await moveTask(db, { taskId: ids[2], status: 'backlog', afterTaskId: ids[0], actorUserId: 'u1' });
    const rows = (await listTasks(db)).filter((t) => t.status === 'backlog');
    expect(rows.map((t) => t.description)).toEqual(['t0', 't2', 't1']);
    expect(new Set(rows.map((t) => t.rank)).size).toBe(3);
  });

  it('renormalises the column after many insertions between the same neighbours', async () => {
    const { db, ids } = await seed(2);
    const extra: string[] = [];
    for (let k = 0; k < 60; k++) {
      const t = await createTask(db, { description: `n${k}`, createdByUserId: 'u1' });
      extra.push(t.id);
      await moveTask(db, { taskId: t.id, status: 'backlog', afterTaskId: ids[0], actorUserId: 'u1' });
    }
    const rows = (await listTasks(db)).filter((t) => t.status === 'backlog');
    expect(rows.map((t) => t.description)).toEqual(['t0', ...extra.map((_, k) => `n${59 - k}`), 't1']);
    expect(new Set(rows.map((t) => t.rank)).size).toBe(62);
    const ranks = rows.map((t) => t.rank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it('moveTask records one moved activity with from/to and rejects unknown ids', async () => {
    const { db, ids } = await seed(2);
    await moveTask(db, { taskId: ids[0], status: 'done', afterTaskId: null, actorUserId: 'u1' });
    const moved = (await listActivity(db, ids[0])).filter((a) => a.kind === 'moved');
    expect(moved).toHaveLength(1);
    expect(moved[0].detail).toEqual({ from: 'backlog', to: 'done' });
    expect(moved[0].actorUserId).toBe('u1');
    await expect(moveTask(db, { taskId: 'missing', status: 'doing', afterTaskId: null, actorUserId: 'u1' })).rejects.toThrow(TaskNotFoundError);
    await expect(moveTask(db, { taskId: ids[1], status: 'doing', afterTaskId: 'missing', actorUserId: 'u1' })).rejects.toThrow(TaskNotFoundError);
  });

  it('existing mutations record their activity kind', async () => {
    const { db, ids } = await seed(1);
    await db.insert(schema.user).values({ id: 'u2', email: 'u2@example.org' });
    await tick();
    await updateTaskStatus(db, { taskId: ids[0], status: 'doing', actorUserId: 'u1' });
    await tick();
    await claimTask(db, { taskId: ids[0], userId: 'u2' });
    await tick();
    await releaseTask(db, { taskId: ids[0], userId: 'u2' });
    await tick();
    await deleteTask(db, { taskId: ids[0], userId: 'u1' });
    await tick();
    await restoreTask(db, ids[0], 'u2');
    await tick();
    const kinds = (await listActivity(db, ids[0])).map((a) => a.kind).reverse();
    expect(kinds).toEqual(['created', 'moved', 'assigned', 'unassigned', 'deleted', 'restored']);
  });

  it('updateTaskStatus appends to the bottom with distinct ranks; unchanged status is a no-op', async () => {
    const { db, ids } = await seed(3);
    for (const id of ids) await updateTaskStatus(db, { taskId: id, status: 'doing', actorUserId: 'u1' });
    const rows = (await listTasks(db)).filter((t) => t.status === 'doing');
    expect(rows.map((t) => t.description)).toEqual(['t0', 't1', 't2']);
    expect(new Set(rows.map((t) => t.rank)).size).toBe(3);
    await updateTaskStatus(db, { taskId: ids[0], status: 'doing', actorUserId: 'u1' });
    expect((await listActivity(db, ids[0])).filter((a) => a.kind === 'moved')).toHaveLength(1);
    expect(await order(db, 'doing')).toEqual(['t0', 't1', 't2']);
  });

  it('createTask ranks are distinct and increasing', async () => {
    const { db } = await seed(5);
    const ranks = (await listTasks(db)).map((t) => t.rank);
    expect(new Set(ranks).size).toBe(5);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it('restoreTask of a live task records nothing; restoring a deleted one puts it last in its column', async () => {
    const { db, ids } = await seed(3);
    await restoreTask(db, ids[0], 'u1');
    expect((await listActivity(db, ids[0])).map((a) => a.kind)).toEqual(['created']);
    await deleteTask(db, { taskId: ids[0], userId: 'u1' });
    const restored = await restoreTask(db, ids[0], 'u1');
    expect(await order(db, 'backlog')).toEqual(['t1', 't2', 't0']);
    expect(new Set((await listTasks(db)).map((t) => t.rank)).size).toBe(3);
    expect(restored.deletedAt).toBeNull();
    await restoreTask(db, ids[0], 'u1');
    expect((await listActivity(db, ids[0])).filter((a) => a.kind === 'restored')).toHaveLength(1);
  });

  describe('updateTaskText', () => {
    const setup = async () => {
      const db = await createDb('pglite://memory');
      await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
      const t = await createTask(db, { description: 'old', createdByUserId: 'u1' });
      return { db, t };
    };

    it('trims, saves and records no activity', async () => {
      const { db, t } = await setup();
      const before = (await listActivity(db, t.id)).length;
      const row = await updateTaskText(db, { taskId: t.id, description: '  new text  ', actorUserId: 'u1' });
      expect(row.description).toBe('new text');
      expect((await listActivity(db, t.id)).length).toBe(before);
    });

    it('rejects empty, whitespace and over-500 text; accepts exactly 500', async () => {
      const { db, t } = await setup();
      await expect(updateTaskText(db, { taskId: t.id, description: '   ', actorUserId: 'u1' })).rejects.toThrow(TaskTextError);
      await expect(updateTaskText(db, { taskId: t.id, description: 'x'.repeat(501), actorUserId: 'u1' })).rejects.toThrow(TaskTextError);
      expect((await updateTaskText(db, { taskId: t.id, description: 'x'.repeat(500), actorUserId: 'u1' })).description).toHaveLength(500);
    });

    it('throws TaskNotFoundError for unknown or deleted tasks', async () => {
      const { db, t } = await setup();
      await expect(updateTaskText(db, { taskId: 'missing', description: 'x', actorUserId: 'u1' })).rejects.toThrow(TaskNotFoundError);
      await deleteTask(db, { taskId: t.id, userId: 'u1' });
      await expect(updateTaskText(db, { taskId: t.id, description: 'x', actorUserId: 'u1' })).rejects.toThrow(TaskNotFoundError);
    });
  });

  describe('clearTaskImage', () => {
    it('clears the legacy image and logs file_removed {legacy:true} only when it was set', async () => {
      const db = await createDb('pglite://memory');
      await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
      const t = await createTask(db, { description: 'x', createdByUserId: 'u1', imageUrl: '/img/old.webp' });
      const row = await clearTaskImage(db, { taskId: t.id, actorUserId: 'u1' });
      expect(row.imageUrl).toBeNull();
      const removed = (await listActivity(db, t.id)).filter((a) => a.kind === 'file_removed');
      expect(removed).toHaveLength(1);
      expect(removed[0].detail).toEqual({ legacy: true });
      await clearTaskImage(db, { taskId: t.id, actorUserId: 'u1' });
      expect((await listActivity(db, t.id)).filter((a) => a.kind === 'file_removed')).toHaveLength(1);
    });

    it('throws TaskNotFoundError for a deleted task and leaves its image', async () => {
      const db = await createDb('pglite://memory');
      await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
      const t = await createTask(db, { description: 'x', createdByUserId: 'u1', imageUrl: '/img/old.webp' });
      await deleteTask(db, { taskId: t.id, userId: 'u1' });
      await expect(clearTaskImage(db, { taskId: t.id, actorUserId: 'u1' })).rejects.toThrow(TaskNotFoundError);
      expect((await listTasks(db)).length).toBe(0);
      const [row] = await db.select().from(schema.task).where(eq(schema.task.id, t.id));
      expect(row.imageUrl).toBe('/img/old.webp');
    });

    it('throws TaskNotFoundError for an unknown task', async () => {
      const db = await createDb('pglite://memory');
      await expect(clearTaskImage(db, { taskId: 'missing', actorUserId: 'u1' })).rejects.toThrow(TaskNotFoundError);
    });
  });

  describe('updateTaskDetails', () => {
    const setup = async () => {
      const db = await createDb('pglite://memory');
      await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
      const t = await createTask(db, { description: 'title', createdByUserId: 'u1' });
      return { db, t };
    };

    it('starts empty, trims, saves multi-line text and records no activity', async () => {
      const { db, t } = await setup();
      expect(t.details).toBeNull();
      const before = (await listActivity(db, t.id)).length;
      const row = await updateTaskDetails(db, { taskId: t.id, details: '  line 1\nline 2  ', actorUserId: 'u1' });
      expect(row.details).toBe('line 1\nline 2');
      expect(row.description).toBe('title');
      expect((await listActivity(db, t.id)).length).toBe(before);
    });

    it('clears to null when empty or whitespace', async () => {
      const { db, t } = await setup();
      await updateTaskDetails(db, { taskId: t.id, details: 'x', actorUserId: 'u1' });
      expect((await updateTaskDetails(db, { taskId: t.id, details: '  \n ', actorUserId: 'u1' })).details).toBeNull();
    });

    it('rejects more than 5000 characters and keeps the old text; accepts exactly 5000', async () => {
      const { db, t } = await setup();
      await updateTaskDetails(db, { taskId: t.id, details: 'keep', actorUserId: 'u1' });
      await expect(updateTaskDetails(db, { taskId: t.id, details: 'x'.repeat(5001), actorUserId: 'u1' })).rejects.toThrow(TaskTextError);
      const [row] = await db.select().from(schema.task).where(eq(schema.task.id, t.id));
      expect(row.details).toBe('keep');
      expect((await updateTaskDetails(db, { taskId: t.id, details: 'x'.repeat(5000), actorUserId: 'u1' })).details).toHaveLength(5000);
    });

    it('throws TaskNotFoundError for unknown, deleted and project tasks', async () => {
      const { db, t } = await setup();
      await db.insert(schema.project).values(project('p1'));
      const sub = await createTask(db, { description: 'sub', createdByUserId: 'u1', projectId: 'p1' });
      await expect(updateTaskDetails(db, { taskId: 'missing', details: 'x', actorUserId: 'u1' })).rejects.toThrow(TaskNotFoundError);
      await expect(updateTaskDetails(db, { taskId: sub.id, details: 'x', actorUserId: 'u1' })).rejects.toThrow(TaskNotFoundError);
      await deleteTask(db, { taskId: t.id, userId: 'u1' });
      await expect(updateTaskDetails(db, { taskId: t.id, details: 'x', actorUserId: 'u1' })).rejects.toThrow(TaskNotFoundError);
    });
  });

  it('createTask rejects an over-long description (same cap as updateTaskText)', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    await expect(createTask(db, { description: 'x'.repeat(501), createdByUserId: 'u1' })).rejects.toThrow('A description can be at most 500 characters');
    expect(await listTasks(db)).toHaveLength(0);
    expect((await createTask(db, { description: 'x'.repeat(500), createdByUserId: 'u1' })).description).toHaveLength(500);
  });

  it('task writers refuse project sub-tasks (R17) and leave them untouched', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values([{ id: 'u1', email: 'u1@example.org' }, { id: 'u2', email: 'u2@example.org' }]);
    await db.insert(schema.project).values(project('p1'));
    const sub = await createTask(db, { description: 'sub', createdByUserId: 'u1', projectId: 'p1' });
    const mine = await createTask(db, { description: 'sub2', createdByUserId: 'u1', projectId: 'p1', assigneeUserId: 'u2' });
    await expect(moveTask(db, { taskId: sub.id, status: 'doing', afterTaskId: null, actorUserId: 'u1' })).rejects.toThrow(TaskNotFoundError);
    await expect(updateTaskStatus(db, { taskId: sub.id, status: 'doing', actorUserId: 'u1' })).rejects.toThrow(TaskNotFoundError);
    await expect(claimTask(db, { taskId: sub.id, userId: 'u1' })).rejects.toThrow(TaskNotFoundError);
    await expect(releaseTask(db, { taskId: mine.id, userId: 'u2' })).rejects.toThrow(TaskNotFoundError);
    await expect(deleteTask(db, { taskId: sub.id, userId: 'u1' })).rejects.toThrow(TaskNotFoundError);
    await expect(restoreTask(db, sub.id, 'u1')).rejects.toThrow(TaskNotFoundError);
    await expect(updateTaskText(db, { taskId: sub.id, description: 'x', actorUserId: 'u1' })).rejects.toThrow(TaskNotFoundError);
    const rows = await listTasks(db, { projectId: 'p1' });
    expect(rows.map((r) => [r.description, r.status, r.assigneeUserId, r.deletedAt]).sort()).toEqual([['sub', 'backlog', null, null], ['sub2', 'backlog', 'u2', null]]);
  });

  it('claim/release/status refuse a deleted task (a replayed form must not write to it)', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    const t = await createTask(db, { description: 'x', createdByUserId: 'u1' });
    const u = await createTask(db, { description: 'y', createdByUserId: 'u1', assigneeUserId: 'u1' });
    await deleteTask(db, { taskId: t.id, userId: 'u1' });
    await deleteTask(db, { taskId: u.id, userId: 'u1' });
    await expect(claimTask(db, { taskId: t.id, userId: 'u1' })).rejects.toThrow(TaskNotFoundError);
    await expect(releaseTask(db, { taskId: u.id, userId: 'u1' })).rejects.toThrow(TaskNotFoundError);
    await expect(updateTaskStatus(db, { taskId: t.id, status: 'backlog', actorUserId: 'u1' })).rejects.toThrow(TaskNotFoundError);
    const [row] = await db.select().from(schema.task).where(eq(schema.task.id, t.id));
    expect(row.assigneeUserId).toBeNull();
  });
});
