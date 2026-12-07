import { describe, expect, it } from 'vitest';
import { createDb, schema } from '@/db';
import { createMapFeature, deleteMapFeature, MapFeatureNotFoundError } from '@/lib/map/features';
import { InvalidGeometryError } from '@/lib/map/geometry';
import { createTask, TaskNotFoundError } from './service';
import { listActivity } from './activity';
import { clearPlace, InvalidPlaceError, setPlaceFeature, setPlacePoint } from './place';

async function setup() {
  const db = await createDb('pglite://memory');
  await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
  const t = await createTask(db, { description: 'Task', createdByUserId: 'u1' });
  const f = await createMapFeature(db, {
    kind: 'toilet', name: 'Barn toilet', description: '',
    geometry: { type: 'Point', coordinates: [14.9266, 57.6212] },
  }, 'u1');
  return { db, taskId: t.id, featureId: f.id };
}

describe('tasks/place', () => {
  it('setPlaceFeature snapshots the name', async () => {
    const { db, taskId, featureId } = await setup();
    const t = await setPlaceFeature(db, { taskId, featureId, actorUserId: 'u1' });
    expect(t).toMatchObject({ placeFeatureId: featureId, placeName: 'Barn toilet', placeLon: null, placeLat: null });
    expect((await listActivity(db, taskId)).map((a) => a.kind)).toContain('place_set');
  });

  it('keeps placeName after the feature is deleted, with placeFeatureId null', async () => {
    const { db, taskId, featureId } = await setup();
    await setPlaceFeature(db, { taskId, featureId, actorUserId: 'u1' });
    await deleteMapFeature(db, featureId);
    const [row] = await db.select().from(schema.task);
    expect(row.placeName).toBe('Barn toilet');
    expect(row.placeFeatureId).toBeNull();
  });

  it('unknown feature / task', async () => {
    const { db, taskId, featureId } = await setup();
    await expect(setPlaceFeature(db, { taskId, featureId: 'nope', actorUserId: 'u1' })).rejects.toBeInstanceOf(MapFeatureNotFoundError);
    await expect(setPlaceFeature(db, { taskId: 'nope', featureId, actorUserId: 'u1' })).rejects.toBeInstanceOf(TaskNotFoundError);
    await expect(setPlacePoint(db, { taskId: 'nope', name: 'x', lon: 14.9, lat: 57.6, actorUserId: 'u1' })).rejects.toBeInstanceOf(TaskNotFoundError);
  });

  it('setPlacePoint stores the point and rejects bad input', async () => {
    const { db, taskId } = await setup();
    const t = await setPlacePoint(db, { taskId, name: ' Gate ', lon: 14.9, lat: 57.6, actorUserId: 'u1' });
    expect(t).toMatchObject({ placeName: 'Gate', placeLon: 14.9, placeLat: 57.6, placeFeatureId: null });
    await expect(setPlacePoint(db, { taskId, name: 'Far', lon: 10, lat: 50, actorUserId: 'u1' })).rejects.toBeInstanceOf(InvalidGeometryError);
    await expect(setPlacePoint(db, { taskId, name: '  ', lon: 14.9, lat: 57.6, actorUserId: 'u1' })).rejects.toBeInstanceOf(InvalidPlaceError);
    await expect(setPlacePoint(db, { taskId, name: 'x', lon: Number.NaN, lat: 57.6, actorUserId: 'u1' })).rejects.toBeInstanceOf(InvalidGeometryError);
  });

  it('setPlacePoint caps the name at 80 characters (after trimming)', async () => {
    const { db, taskId } = await setup();
    await expect(setPlacePoint(db, { taskId, name: 'x'.repeat(81), lon: 14.9, lat: 57.6, actorUserId: 'u1' }))
      .rejects.toThrow(new InvalidPlaceError('A place name can be at most 80 characters'));
    expect((await setPlacePoint(db, { taskId, name: ` ${'y'.repeat(80)} `, lon: 14.9, lat: 57.6, actorUserId: 'u1' })).placeName).toBe('y'.repeat(80));
  });

  it('switching between feature and point clears the other fields', async () => {
    const { db, taskId, featureId } = await setup();
    await setPlacePoint(db, { taskId, name: 'Gate', lon: 14.9, lat: 57.6, actorUserId: 'u1' });
    const a = await setPlaceFeature(db, { taskId, featureId, actorUserId: 'u1' });
    expect(a).toMatchObject({ placeFeatureId: featureId, placeName: 'Barn toilet', placeLon: null, placeLat: null });
    const b = await setPlacePoint(db, { taskId, name: 'Gate', lon: 14.9, lat: 57.6, actorUserId: 'u1' });
    expect(b).toMatchObject({ placeFeatureId: null, placeName: 'Gate', placeLon: 14.9, placeLat: 57.6 });
  });

  it('clearPlace clears all four and is a no-op when already empty', async () => {
    const { db, taskId } = await setup();
    await setPlacePoint(db, { taskId, name: 'Gate', lon: 14.9, lat: 57.6, actorUserId: 'u1' });
    const t = await clearPlace(db, { taskId, actorUserId: 'u1' });
    expect(t).toMatchObject({ placeFeatureId: null, placeName: null, placeLon: null, placeLat: null });
    await clearPlace(db, { taskId, actorUserId: 'u1' });
    const kinds = (await listActivity(db, taskId)).map((a) => a.kind).filter((k) => k.startsWith('place'));
    expect(kinds.filter((k) => k === 'place_cleared')).toHaveLength(1);
  });
});
