import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@/db';
import { MAP_LAYERS } from '@/lib/map/feature-kinds';
import type { MapFeatureData } from '@/lib/map/features';
import { createTask } from './service';
import { listPinnedTasks, toTaskPins } from './map-pins';

const pointFeature = (id: string, lon: number, lat: number): MapFeatureData =>
  ({ id, kind: 'water', name: '', description: '', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: {} });
const polygonFeature = (id: string): MapFeatureData =>
  ({ id, kind: 'building', name: '', description: '', geometry: { type: 'Polygon', coordinates: [[[14.9, 57.6], [14.91, 57.6], [14.91, 57.61], [14.9, 57.6]]] }, properties: {} });
const card = (id: string, extra: Partial<Parameters<typeof toTaskPins>[0][number]> = {}) =>
  ({ id, description: `task ${id}`, status: 'backlog' as const, placeLon: null, placeLat: null, placeFeatureId: null, ...extra });

describe('MAP_LAYERS', () => {
  it('has a tasks layer, off by default', () => {
    expect(MAP_LAYERS.find((l) => l.id === 'tasks')).toEqual({ id: 'tasks', label: 'Tasks', defaultOn: false });
  });
});

describe('toTaskPins', () => {
  const features = [pointFeature('f1', 14.93, 57.62), polygonFeature('poly')];
  it('pins a task to its point feature', () => {
    expect(toTaskPins([card('a', { placeFeatureId: 'f1', status: 'doing' })], features))
      .toEqual([{ taskId: 'a', title: 'task a', status: 'doing', lon: 14.93, lat: 57.62 }]);
  });
  it('uses a dropped point', () => {
    expect(toTaskPins([card('a', { placeLon: 14.92, placeLat: 57.63 })], features)).toEqual([{ taskId: 'a', title: 'task a', status: 'backlog', lon: 14.92, lat: 57.63 }]);
  });
  it('omits tasks without a place and polygon features', () => {
    expect(toTaskPins([card('a'), card('b', { placeFeatureId: 'poly' })], features)).toEqual([]);
  });
  it('falls back to the dropped point for an unknown feature, else omits', () => {
    const pins = toTaskPins([card('a', { placeFeatureId: 'gone', placeLon: 14.92, placeLat: 57.63 }), card('b', { placeFeatureId: 'gone' })], features);
    expect(pins.map((p) => p.taskId)).toEqual(['a']);
  });
  it('truncates the title to 80 characters', () => {
    const [pin] = toTaskPins([card('a', { description: 'x'.repeat(200), placeLon: 14.9, placeLat: 57.6 })], features);
    expect(pin.title).toHaveLength(80);
  });
});

describe('listPinnedTasks', () => {
  it('returns open, live, standalone tasks that have a place', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    await db.insert(schema.mapFeature).values({ id: 'f1', kind: 'water', name: '', geometry: { type: 'Point', coordinates: [14.93, 57.62] } });
    const mk = async (d: string, extra: Partial<typeof schema.task.$inferInsert>) => {
      const t = await createTask(db, { description: d, createdByUserId: 'u1' });
      if (Object.keys(extra).length) await db.update(schema.task).set(extra).where(eq(schema.task.id, t.id));
      return t;
    };
    const feat = await mk('feat', { placeFeatureId: 'f1' });
    const dropped = await mk('dropped', { placeName: 'Gate', placeLon: 14.92, placeLat: 57.63 });
    await mk('nowhere', {});
    await mk('done', { placeFeatureId: 'f1', status: 'done' });
    await mk('deleted', { placeFeatureId: 'f1', deletedAt: new Date() });
    const rows = await listPinnedTasks(db);
    expect(rows.map((r) => r.id).sort()).toEqual([feat.id, dropped.id].sort());
    expect(Object.keys(rows[0]).sort()).toEqual(['description', 'id', 'placeFeatureId', 'placeLat', 'placeLon', 'status']);
  });
});
