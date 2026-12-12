import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import { FEATURE_KINDS, isFeatureKind } from './feature-kinds';
import { getArea } from '@/lib/areas/service';
import { AreaHasBookingsError, createMapFeature, deleteMapFeature, getMapFeature, listEditorFeatures, listMapFeatures, MapFeatureNotFoundError, toMapFeatureData, updateMapFeature, withoutAreas } from './features';
import { InvalidGeometryError } from './geometry';

const point = (lon: number, lat: number) => ({ type: 'Point' as const, coordinates: [lon, lat] });

describe('initial map features (migration 0013)', () => {
  let db: Db;
  beforeEach(async () => { db = await createDb('pglite://memory'); });

  it('are in the database, all of known kinds with geometry of the right shape', async () => {
    const rows = await listMapFeatures(db);
    expect(rows.length).toBe(171);
    for (const r of rows) {
      expect(isFeatureKind(r.kind)).toBe(true);
      const shape = FEATURE_KINDS[r.kind].shape;
      const types = { point: ['Point'], line: ['LineString', 'MultiLineString'], polygon: ['Polygon', 'MultiPolygon'] }[shape];
      expect(types).toContain(r.geometry?.type);
    }
  });

  it('include the agreed places and leave out Borderland-only ones', async () => {
    const names = (await listMapFeatures(db)).map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(['The Well', 'Water tap', 'Downtown Toilets', 'The Barn', 'Machine Hall', 'The Brewery', 'Sheep barn']));
    for (const banned of ['Main parking', 'Threshold Check-in "Gate"', 'The Sanctuary', 'Gate Toilets']) expect(names).not.toContain(banned);
  });
});

describe('map feature editing', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.delete(schema.mapFeature);
    await db.insert(schema.user).values({ id: 'u1', email: 'mapper@example.org' });
  });

  it('creates, updates (incl. kind within the same shape family) and deletes a point', async () => {
    const created = await createMapFeature(db, { kind: 'toilet', name: ' New toilet ', description: '', geometry: point(14.9266, 57.6212) }, 'u1');
    expect(created).toMatchObject({ kind: 'toilet', name: 'New toilet', updatedByUserId: 'u1' });

    const moved = await updateMapFeature(db, created.id, { kind: 'water', name: 'Tap', description: 'Summer only', geometry: point(14.927, 57.6213) }, 'u1');
    expect(moved).toMatchObject({ kind: 'water', name: 'Tap', description: 'Summer only', geometry: point(14.927, 57.6213) });

    await deleteMapFeature(db, created.id);
    expect(await getMapFeature(db, created.id)).toBeNull();
  });

  it('rejects geometry that does not fit the kind (a line for a toilet, a point for a path)', async () => {
    const line = { type: 'LineString', coordinates: [[14.926, 57.621], [14.927, 57.622]] };
    await expect(createMapFeature(db, { kind: 'toilet', name: '', description: '', geometry: line }, 'u1')).rejects.toThrow(InvalidGeometryError);
    await expect(createMapFeature(db, { kind: 'path', name: '', description: '', geometry: point(14.92, 57.62) }, 'u1')).rejects.toThrow(InvalidGeometryError);
    expect(await createMapFeature(db, { kind: 'path', name: '', description: '', geometry: line }, 'u1')).toMatchObject({ kind: 'path' });
  });

  it('rejects unknown kinds and points outside the site', async () => {
    await expect(createMapFeature(db, { kind: 'bar' as never, name: '', description: '', geometry: point(14.92, 57.62) }, 'u1')).rejects.toThrow(InvalidGeometryError);
    await expect(createMapFeature(db, { kind: 'toilet', name: '', description: '', geometry: point(57.62, 14.92) }, 'u1')).rejects.toThrow(InvalidGeometryError);
  });

  it('throws for unknown ids', async () => {
    await expect(updateMapFeature(db, 'nope', { kind: 'toilet', name: '', description: '', geometry: point(14.92, 57.62) }, 'u1')).rejects.toThrow(MapFeatureNotFoundError);
    await expect(deleteMapFeature(db, 'nope')).rejects.toThrow(MapFeatureNotFoundError);
  });
});

describe('areas in the map editor', () => {
  let db: Db;
  const square = { type: 'Polygon' as const, coordinates: [[[14.925, 57.621], [14.926, 57.621], [14.926, 57.622], [14.925, 57.621]]] };
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'mapper@example.org' });
  });

  it('creates an area with its booking fields, and updates both', async () => {
    const created = await createMapFeature(db, { kind: 'area', name: 'Meadow', description: 'Flat', geometry: square, area: { capacity: 40, bookable: true } }, 'u1');
    expect(await getArea(db, created.id)).toMatchObject({ name: 'Meadow', description: 'Flat', capacity: 40, bookable: true, geometry: square });
    await updateMapFeature(db, created.id, { kind: 'area', name: 'Big meadow', description: '', geometry: square, area: { capacity: null, bookable: false } }, 'u1');
    expect(await getArea(db, created.id)).toMatchObject({ name: 'Big meadow', capacity: null, bookable: false });
  });

  it('lets only an area go without a shape; it stays bookable but is not drawn', async () => {
    const area = await createMapFeature(db, { kind: 'area', name: 'Kitchen', description: '', geometry: null }, 'u1');
    expect(await getArea(db, area.id)).toMatchObject({ geometry: null, bookable: true });
    await expect(createMapFeature(db, { kind: 'lake', name: '', description: '', geometry: null }, 'u1')).rejects.toThrow(InvalidGeometryError);
    // The database refuses it too.
    await expect(db.insert(schema.mapFeature).values({ id: 'x', kind: 'lake', geometry: null })).rejects.toThrow();

    const rows = await listMapFeatures(db);
    expect(toMapFeatureData(rows).map((f) => f.id)).not.toContain(area.id);
    expect((await listEditorFeatures(db)).find((f) => f.id === area.id)).toMatchObject({ geometry: null, area: { capacity: null, bookable: true } });
  });

  it('needs a name, a whole-number capacity and a polygon for an area', async () => {
    await expect(createMapFeature(db, { kind: 'area', name: ' ', description: '', geometry: square }, 'u1')).rejects.toThrow(InvalidGeometryError);
    await expect(createMapFeature(db, { kind: 'area', name: 'A', description: '', geometry: square, area: { capacity: 2.5, bookable: true } }, 'u1')).rejects.toThrow(InvalidGeometryError);
    await expect(createMapFeature(db, { kind: 'area', name: 'A', description: '', geometry: point(14.92, 57.62) }, 'u1')).rejects.toThrow(InvalidGeometryError);
  });

  it('never turns an area into another kind or another kind into an area', async () => {
    const area = await createMapFeature(db, { kind: 'area', name: 'Meadow', description: '', geometry: square }, 'u1');
    await expect(updateMapFeature(db, area.id, { kind: 'building', name: 'Meadow', description: '', geometry: square }, 'u1')).rejects.toThrow(InvalidGeometryError);
    const building = await createMapFeature(db, { kind: 'building', name: 'Shed', description: '', geometry: square }, 'u1');
    await expect(updateMapFeature(db, building.id, { kind: 'area', name: 'Shed', description: '', geometry: square }, 'u1')).rejects.toThrow(InvalidGeometryError);
  });

  it('deletes an unbooked area with its booking fields, but refuses a booked one', async () => {
    const free = await createMapFeature(db, { kind: 'area', name: 'Free', description: '', geometry: square }, 'u1');
    await deleteMapFeature(db, free.id);
    expect(await db.select().from(schema.area)).toEqual([]);

    const booked = await createMapFeature(db, { kind: 'area', name: 'Booked', description: '', geometry: square }, 'u1');
    await db.insert(schema.project).values({ id: 'p1', slug: 'p1', title: 'Party', kind: 'event', ownerUserId: 'u1' });
    await db.insert(schema.eventArea).values({ id: 'b1', eventProjectId: 'p1', areaId: booked.id, from: new Date('2026-06-01T10:00Z'), to: new Date('2026-06-01T12:00Z') });
    await expect(deleteMapFeature(db, booked.id)).rejects.toThrow(AreaHasBookingsError);
    expect(await getArea(db, booked.id)).not.toBeNull();
  });

  it('withoutAreas leaves the member map its plain features', async () => {
    await createMapFeature(db, { kind: 'area', name: 'Meadow', description: '', geometry: square }, 'u1');
    const data = toMapFeatureData(await listMapFeatures(db));
    expect(data.some((f) => f.kind === 'area')).toBe(true);
    expect(withoutAreas(data).some((f) => f.kind === 'area')).toBe(false);
  });
});
