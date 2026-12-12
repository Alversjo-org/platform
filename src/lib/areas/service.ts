import { randomUUID } from 'node:crypto';
import { and, eq, isNotNull } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Area } from '@/db/schema';
import type { AreaGeometry } from '@/lib/map/geometry';

export class AreaNotFoundError extends Error {
  constructor(id: string) { super(`No area ${id}`); this.name = 'AreaNotFoundError'; }
}

/**
 * An area is a map feature of kind 'area' (name, description, outline) plus a row in `area`
 * (capacity, bookable) with the same id. Edited in the map editor, see lib/map/features.ts.
 */
const AREA_COLUMNS = {
  id: schema.area.id,
  name: schema.mapFeature.name,
  description: schema.mapFeature.description,
  capacity: schema.area.capacity,
  bookable: schema.area.bookable,
  geometry: schema.mapFeature.geometry,
};

function selectAreas(db: Db) {
  return db.select(AREA_COLUMNS).from(schema.area).innerJoin(schema.mapFeature, eq(schema.mapFeature.id, schema.area.id));
}

// An area's feature geometry is always a (multi)polygon: parseMapFeatureInput checks it.
const asArea = (row: { geometry: unknown } & Omit<Area, 'geometry'>): Area => ({ ...row, geometry: row.geometry as AreaGeometry | null });

export async function listAreas(db: Db): Promise<Area[]> {
  return (await selectAreas(db).orderBy(schema.mapFeature.name)).map(asArea);
}

/** Areas that have an outline, i.e. everything drawn on the map. */
export async function listMappedAreas(db: Db): Promise<Area[]> {
  return (await selectAreas(db).where(isNotNull(schema.mapFeature.geometry)).orderBy(schema.mapFeature.name)).map(asArea);
}

export async function getArea(db: Db, id: string): Promise<Area | null> {
  const [row] = await selectAreas(db).where(eq(schema.area.id, id));
  return row ? asArea(row) : null;
}

/** Replaces an area's outline. `null` takes the area off the map (it stays bookable). */
export async function setAreaGeometry(db: Db, id: string, geometry: AreaGeometry | null): Promise<void> {
  const rows = await db.update(schema.mapFeature).set({ geometry, updatedAt: new Date() })
    .where(and(eq(schema.mapFeature.id, id), eq(schema.mapFeature.kind, 'area')))
    .returning({ id: schema.mapFeature.id });
  if (rows.length === 0) throw new AreaNotFoundError(id);
}

/**
 * Inserts areas as they are (no validation, existing ids are left alone): for seeding and tests.
 * Editors go through createMapFeature.
 */
export async function insertAreas(
  db: Db,
  rows: Array<{ id?: string; name: string; description?: string; capacity?: number | null; bookable?: boolean; geometry?: AreaGeometry | null }>,
): Promise<string[]> {
  const ids: string[] = [];
  for (const r of rows) {
    const id = r.id ?? randomUUID();
    await db.insert(schema.mapFeature)
      .values({ id, kind: 'area', name: r.name, description: r.description ?? '', geometry: r.geometry ?? null })
      .onConflictDoNothing();
    await db.insert(schema.area).values({ id, capacity: r.capacity ?? null, bookable: r.bookable ?? true }).onConflictDoNothing();
    ids.push(id);
  }
  return ids;
}
