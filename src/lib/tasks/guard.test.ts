import { describe, expect, it } from 'vitest';
import { createDb, schema } from '@/db';
import { assertLiveStandaloneTask } from './guard';
import { createTask, deleteTask, TaskNotFoundError } from './service';

describe('assertLiveStandaloneTask', () => {
  it('returns a live standalone task and refuses unknown, deleted and project tasks', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    await db.insert(schema.project).values({ id: 'p1', slug: 'p1', title: 'P1', kind: 'build', status: 'draft', ownerUserId: 'u1' });
    const live = await createTask(db, { description: 'live', createdByUserId: 'u1' });
    const gone = await createTask(db, { description: 'gone', createdByUserId: 'u1' });
    await deleteTask(db, { taskId: gone.id, userId: 'u1' });
    const sub = await createTask(db, { description: 'sub', createdByUserId: 'u1', projectId: 'p1' });

    expect((await assertLiveStandaloneTask(db, live.id)).id).toBe(live.id);
    await expect(assertLiveStandaloneTask(db, 'missing')).rejects.toThrow(TaskNotFoundError);
    await expect(assertLiveStandaloneTask(db, '')).rejects.toThrow(TaskNotFoundError);
    await expect(assertLiveStandaloneTask(db, gone.id)).rejects.toThrow(TaskNotFoundError);
    await expect(assertLiveStandaloneTask(db, sub.id)).rejects.toThrow(TaskNotFoundError);
    // Restore flows may target a deleted task, never a project's.
    expect((await assertLiveStandaloneTask(db, gone.id, { allowDeleted: true })).id).toBe(gone.id);
    await expect(assertLiveStandaloneTask(db, sub.id, { allowDeleted: true })).rejects.toThrow(TaskNotFoundError);
  });
});

describe('panel services refuse deleted and project tasks (R17)', () => {
  it('due date, place, labels, comments, checklist and attachments throw TaskNotFoundError and write nothing', async () => {
    const { mkdtemp, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { LocalImageStorage } = await import('@/lib/images/storage');
    const { setDueDate } = await import('./due');
    const { setPlacePoint, clearPlace } = await import('./place');
    const { addLabelToTask, removeLabelFromTask, createLabel } = await import('./labels');
    const { addTaskComment } = await import('./comments');
    const { addChecklistItem } = await import('./checklist');
    const { addAttachment } = await import('./files/attachments');

    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    await db.insert(schema.project).values({ id: 'p1', slug: 'p1', title: 'P1', kind: 'build', status: 'draft', ownerUserId: 'u1' });
    const gone = await createTask(db, { description: 'gone', createdByUserId: 'u1' });
    await deleteTask(db, { taskId: gone.id, userId: 'u1' });
    const sub = await createTask(db, { description: 'sub', createdByUserId: 'u1', projectId: 'p1' });
    const label = await createLabel(db, { name: 'Do', color: '#ff0000', createdByUserId: 'u1' });
    const dir = await mkdtemp(join(tmpdir(), 'guard-'));
    try {
      const storage = new LocalImageStorage(dir);
      for (const taskId of [gone.id, sub.id]) {
        const a = { taskId, actorUserId: 'u1' };
        await expect(setDueDate(db, { ...a, date: '2026-12-24' })).rejects.toThrow(TaskNotFoundError);
        await expect(setPlacePoint(db, { ...a, name: 'Here', lon: 14.9276, lat: 57.6226 })).rejects.toThrow(TaskNotFoundError);
        await expect(clearPlace(db, a)).rejects.toThrow(TaskNotFoundError);
        await expect(addLabelToTask(db, { ...a, labelId: label.id })).rejects.toThrow(TaskNotFoundError);
        await expect(removeLabelFromTask(db, { ...a, labelId: label.id })).rejects.toThrow(TaskNotFoundError);
        await expect(addTaskComment(db, { taskId, authorUserId: 'u1', body: 'hi' })).rejects.toThrow(TaskNotFoundError);
        await expect(addChecklistItem(db, { ...a, text: 'step' })).rejects.toThrow(TaskNotFoundError);
        await expect(addAttachment(db, storage, { ...a, file: { name: 'a.txt', bytes: Buffer.from('hello'), declaredType: 'text/plain' } }))
          .rejects.toThrow(TaskNotFoundError);
      }
      expect(await db.select().from(schema.taskComment)).toHaveLength(0);
      expect(await db.select().from(schema.taskChecklistItem)).toHaveLength(0);
      expect(await db.select().from(schema.taskAttachment)).toHaveLength(0);
      expect(await db.select().from(schema.taskLabelAssignment)).toHaveLength(0);
      const rows = await db.select().from(schema.task);
      expect(rows.every((r) => r.dueDate === null && r.placeName === null)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
