import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, schema } from './index';

async function setup() {
  const db = await createDb('pglite://memory');
  await db.insert(schema.user).values({ id: 'u1', email: 'a@example.org' });
  await db.insert(schema.task).values({ id: 't1', description: 'Do it', createdByUserId: 'u1' });
  return db;
}

describe('task board schema', () => {
  it('gives tasks board columns with defaults', async () => {
    const db = await setup();
    const [t] = await db.select().from(schema.task);
    expect(t).toMatchObject({ dueDate: null, rank: 0, placeFeatureId: null, placeName: null, placeLon: null, placeLat: null });
  });

  it('stores and reads back a row in each new table', async () => {
    const db = await setup();
    await db.insert(schema.taskChecklistItem).values({ id: 'c1', taskId: 't1', text: 'step', position: 0 });
    await db.insert(schema.taskComment).values({ id: 'm1', taskId: 't1', authorUserId: 'u1', body: 'hi' });
    await db.insert(schema.taskAttachment).values({
      id: 'a1', taskId: 't1', storageKey: 'k', originalName: 'x.png', contentType: 'image/png',
      disposition: 'inline', size: 10, uploadedByUserId: 'u1',
    });
    await db.insert(schema.taskLabel).values({ id: 'l1', name: 'Bug', color: '#f00', createdByUserId: 'u1' });
    await db.insert(schema.taskLabelAssignment).values({ taskId: 't1', labelId: 'l1' });
    await db.insert(schema.taskActivity).values({ id: 'ac1', taskId: 't1', actorUserId: 'u1', kind: 'created', detail: { a: 1 } });
    expect((await db.select().from(schema.taskChecklistItem))[0]).toMatchObject({ done: false, doneAt: null, doneByUserId: null });
    expect((await db.select().from(schema.taskComment))[0]).toMatchObject({ body: 'hi' });
    expect((await db.select().from(schema.taskAttachment))[0]).toMatchObject({ displayKey: null, takenLat: null, takenLon: null });
    expect((await db.select().from(schema.taskLabel))[0]).toMatchObject({ name: 'Bug', color: '#f00' });
    expect(await db.select().from(schema.taskLabelAssignment)).toHaveLength(1);
    expect((await db.select().from(schema.taskActivity))[0]).toMatchObject({ kind: 'created', detail: { a: 1 } });
  });

  it('cascades task deletion', async () => {
    const db = await setup();
    await db.insert(schema.taskChecklistItem).values({ id: 'c1', taskId: 't1', text: 'step', position: 0 });
    await db.insert(schema.taskComment).values({ id: 'm1', taskId: 't1', authorUserId: 'u1', body: 'hi' });
    await db.insert(schema.taskAttachment).values({
      id: 'a1', taskId: 't1', storageKey: 'k', originalName: 'x.png', contentType: 'image/png',
      disposition: 'attachment', size: 10, uploadedByUserId: 'u1',
    });
    await db.insert(schema.taskLabel).values({ id: 'l1', name: 'Bug', color: '#f00' });
    await db.insert(schema.taskLabelAssignment).values({ taskId: 't1', labelId: 'l1' });
    await db.insert(schema.taskActivity).values({ id: 'ac1', taskId: 't1', kind: 'created' });
    await db.delete(schema.task).where(eq(schema.task.id, 't1'));
    for (const t of [schema.taskChecklistItem, schema.taskComment, schema.taskAttachment, schema.taskLabelAssignment, schema.taskActivity]) {
      expect(await db.select().from(t)).toHaveLength(0);
    }
    expect(await db.select().from(schema.taskLabel)).toHaveLength(1);
  });

  it('removes assignments when a label is deleted', async () => {
    const db = await setup();
    await db.insert(schema.taskLabel).values({ id: 'l1', name: 'Bug', color: '#f00' });
    await db.insert(schema.taskLabelAssignment).values({ taskId: 't1', labelId: 'l1' });
    await db.delete(schema.taskLabel).where(eq(schema.taskLabel.id, 'l1'));
    expect(await db.select().from(schema.taskLabelAssignment)).toHaveLength(0);
  });

  it('nulls placeFeatureId but keeps placeName when the map feature is deleted', async () => {
    const db = await setup();
    await db.insert(schema.mapFeature).values({ id: 'f1', kind: 'tent' as never, geometry: { type: 'Point', coordinates: [1, 2] } as never });
    await db.update(schema.task).set({ placeFeatureId: 'f1', placeName: 'Stage' }).where(eq(schema.task.id, 't1'));
    await db.delete(schema.mapFeature).where(eq(schema.mapFeature.id, 'f1'));
    const [t] = await db.select().from(schema.task);
    expect(t.placeFeatureId).toBeNull();
    expect(t.placeName).toBe('Stage');
  });
});
