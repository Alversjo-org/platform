import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import { getArea, insertAreas, listAreas } from './service';

const geometry = { type: 'Polygon' as const, coordinates: [[[14.925, 57.621], [14.926, 57.621], [14.926, 57.622], [14.925, 57.621]]] };

describe('area service', () => {
  let db: Db;
  beforeEach(async () => { db = await createDb('pglite://memory'); });

  it('lists areas (map feature joined with booking fields) ordered by name, and only areas', async () => {
    await insertAreas(db, [
      { name: 'Kitchen', capacity: 20 },
      { name: 'Big top', description: 'Main tent', bookable: false, geometry },
    ]);
    const areas = await listAreas(db);
    expect(areas.map((a) => a.name)).toEqual(['Big top', 'Kitchen']);
    expect(areas[0]).toMatchObject({ description: 'Main tent', capacity: null, bookable: false, geometry });
    expect(areas[1]).toMatchObject({ capacity: 20, bookable: true, geometry: null });
  });

  it('getArea returns the matching row, or null if unknown or not an area', async () => {
    const [id] = await insertAreas(db, [{ name: 'Kitchen' }]);
    expect((await getArea(db, id))?.name).toBe('Kitchen');
    expect(await getArea(db, 'nope')).toBeNull();
    const [lake] = await db.select().from(schema.mapFeature).limit(1);
    expect(await getArea(db, lake.id)).toBeNull();
  });
});
