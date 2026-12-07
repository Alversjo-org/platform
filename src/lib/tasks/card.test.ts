import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@/db';
import { FEATURE_KINDS } from '@/lib/map/feature-kinds';
import { getCardDetail } from './card';
import { addChecklistItem } from './checklist';
import { addTaskComment } from './comments';
import { addLabelToTask, createLabel } from './labels';
import { createTask, deleteTask } from './service';

async function setup() {
  const db = await createDb('pglite://memory');
  await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
  const t = await createTask(db, { description: 'Fix the gate', createdByUserId: 'u1' });
  return { db, id: t.id };
}

const tick = () => new Promise((r) => setTimeout(r, 8));

describe('tasks/card getCardDetail', () => {
  it('returns null for an unknown id', async () => {
    const { db } = await setup();
    expect(await getCardDetail(db, 'nope')).toBeNull();
  });

  it('collects labels, checklist, comments, attachments, activity and all labels in order', async () => {
    const { db, id } = await setup();
    const b = await createLabel(db, { name: 'Bravo', color: '#112233', createdByUserId: 'u1' });
    const a = await createLabel(db, { name: 'alpha', color: '#445566', createdByUserId: 'u1' });
    await createLabel(db, { name: 'Unused', color: '#778899', createdByUserId: 'u1' });
    await addLabelToTask(db, { taskId: id, labelId: b.id, actorUserId: 'u1' });
    await addLabelToTask(db, { taskId: id, labelId: a.id, actorUserId: 'u1' });
    await addChecklistItem(db, { taskId: id, text: 'first', actorUserId: 'u1' });
    await addChecklistItem(db, { taskId: id, text: 'second', actorUserId: 'u1' });
    await addTaskComment(db, { taskId: id, authorUserId: 'u1', body: 'one' });
    await tick();
    await addTaskComment(db, { taskId: id, authorUserId: 'u1', body: 'two' });
    const att = (n: string, at: string) => ({
      id: `att-${n}`, taskId: id, storageKey: `k-${n}`, originalName: `${n}.pdf`, contentType: 'application/pdf',
      disposition: 'attachment' as const, size: 10, uploadedByUserId: 'u1', createdAt: new Date(at),
    });
    await db.insert(schema.taskAttachment).values([att('late', '2026-02-01T00:00:00Z'), att('early', '2026-01-01T00:00:00Z')]);

    const c = await getCardDetail(db, id);
    expect(c?.task.description).toBe('Fix the gate');
    expect(c?.task.deletedAt).toBeNull();
    expect(c?.labels.map((l) => l.name)).toEqual(['alpha', 'Bravo']);
    expect(c?.allLabels).toHaveLength(3);
    expect(c?.checklist.map((i) => i.text)).toEqual(['first', 'second']);
    expect(c?.comments.map((m) => m.body)).toEqual(['one', 'two']);
    expect(c?.attachments.map((x) => x.originalName)).toEqual(['early.pdf', 'late.pdf']);
    expect(c?.activity.length).toBeGreaterThan(0);
    expect(c?.placeLabel).toBeNull();
  });

  it('returns null for a project sub-task (R17) and returns the details text', async () => {
    const { db, id } = await setup();
    await db.insert(schema.project).values({ id: 'p1', slug: 'p1', title: 'P1', kind: 'build', status: 'draft', ownerUserId: 'u1' });
    const sub = await createTask(db, { description: 'sub', createdByUserId: 'u1', projectId: 'p1' });
    expect(await getCardDetail(db, sub.id)).toBeNull();
    await db.update(schema.task).set({ details: 'Long\ntext' }).where(eq(schema.task.id, id));
    expect((await getCardDetail(db, id))?.task.details).toBe('Long\ntext');
  });

  it('returns a deleted task with deletedAt and deletedByUserId', async () => {
    const { db, id } = await setup();
    await deleteTask(db, { taskId: id, userId: 'u1' });
    const c = await getCardDetail(db, id);
    expect(c?.task.deletedAt).toBeInstanceOf(Date);
    expect(c?.task.deletedByUserId).toBe('u1');
  });

  it('placeLabel: feature name, else place name, else kind label; dropped point uses place name', async () => {
    const { db, id } = await setup();
    const feat = (fid: string, name: string) =>
      db.insert(schema.mapFeature).values({ id: fid, kind: 'water', name, geometry: { type: 'Point', coordinates: [1, 2] } });
    await feat('f1', 'Well'); await feat('f2', '');
    const setP = (v: Partial<typeof schema.task.$inferInsert>) => db.update(schema.task).set(v).where(eq(schema.task.id, id));
    await setP({ placeFeatureId: 'f1', placeName: 'Ignored' });
    expect((await getCardDetail(db, id))?.placeLabel).toBe('Well');
    await setP({ placeFeatureId: 'f2', placeName: 'Fallback' });
    expect((await getCardDetail(db, id))?.placeLabel).toBe('Fallback');
    await setP({ placeFeatureId: 'f2', placeName: null });
    expect((await getCardDetail(db, id))?.placeLabel).toBe(FEATURE_KINDS.water.label);
    await setP({ placeFeatureId: null, placeName: 'Dock' });
    expect((await getCardDetail(db, id))?.placeLabel).toBe('Dock');
  });
});
