import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { MapFeature } from '@/db/schema';
import { FEATURE_KINDS, isFeatureKind, type FeatureKind } from './feature-kinds';
import { InvalidGeometryError, parseAreaGeometry, parseFeatureGeometry, type FeatureGeometry } from './geometry';

export class MapFeatureNotFoundError extends Error {
  constructor(id: string) { super(`No map feature ${id}`); this.name = 'MapFeatureNotFoundError'; }
}

/** Deleting an area that events have booked would rewrite their history: untick Bookable instead. */
export class AreaHasBookingsError extends Error {
  constructor(id: string) { super(`Area ${id} has bookings`); this.name = 'AreaHasBookingsError'; }
}

/** An area's booking fields (only for kind 'area'). */
export type AreaFields = { capacity: number | null; bookable: boolean };

export type MapFeatureInput = {
  kind: FeatureKind;
  name: string;
  description: string;
  /** Only an area may have none: it stays bookable, just not drawn. */
  geometry: unknown;
  area?: AreaFields;
};

function parseAreaFields(input: Partial<AreaFields> | undefined): AreaFields {
  const capacity = input?.capacity ?? null;
  if (capacity !== null && (!Number.isInteger(capacity) || capacity < 0 || capacity > 100000)) {
    throw new InvalidGeometryError('Capacity must be a whole number (or empty).');
  }
  return { capacity, bookable: input?.bookable ?? true };
}

/** Validates editor input. The geometry must match the kind's shape family (point/line/polygon). */
export function parseMapFeatureInput(input: { kind: unknown; name: unknown; description: unknown; geometry: unknown; area?: Partial<AreaFields> }) {
  if (!isFeatureKind(input.kind)) throw new InvalidGeometryError('Unknown kind.');
  const name = String(input.name ?? '').trim();
  if (name.length > 200) throw new InvalidGeometryError('The name is too long.');
  const isArea = input.kind === 'area';
  if (isArea && !name) throw new InvalidGeometryError('An area needs a name: events list it.');
  let geometry: FeatureGeometry | null;
  if (input.geometry === null || input.geometry === undefined) {
    if (!isArea) throw new InvalidGeometryError('Place it on the map first.');
    geometry = null;
  } else {
    geometry = isArea ? parseAreaGeometry(input.geometry) : parseFeatureGeometry(input.geometry, FEATURE_KINDS[input.kind].shape);
  }
  return {
    fields: { kind: input.kind, name, description: String(input.description ?? '').trim().slice(0, 2000), geometry },
    area: isArea ? parseAreaFields(input.area) : null,
  };
}

export function listMapFeatures(db: Db): Promise<MapFeature[]> {
  return db.select().from(schema.mapFeature).orderBy(asc(schema.mapFeature.kind), asc(schema.mapFeature.name));
}

export async function getMapFeature(db: Db, id: string): Promise<MapFeature | null> {
  const [row] = await db.select().from(schema.mapFeature).where(eq(schema.mapFeature.id, id));
  return row ?? null;
}

export async function createMapFeature(db: Db, input: MapFeatureInput, userId: string): Promise<MapFeature> {
  const { fields, area } = parseMapFeatureInput(input);
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(schema.mapFeature)
      .values({ id: randomUUID(), ...fields, updatedByUserId: userId })
      .returning();
    if (area) await tx.insert(schema.area).values({ id: row.id, ...area });
    return row;
  });
}

/** Changing the kind is only allowed within the same shape family, and never to or from an area. */
export async function updateMapFeature(db: Db, id: string, input: MapFeatureInput, userId: string): Promise<MapFeature> {
  const { fields, area } = parseMapFeatureInput(input);
  return db.transaction(async (tx) => {
    const [current] = await tx.select({ kind: schema.mapFeature.kind }).from(schema.mapFeature).where(eq(schema.mapFeature.id, id));
    if (!current) throw new MapFeatureNotFoundError(id);
    if ((current.kind === 'area') !== (fields.kind === 'area')) {
      throw new InvalidGeometryError('An area can’t change kind. Draw a new shape instead.');
    }
    const [row] = await tx.update(schema.mapFeature)
      .set({ ...fields, updatedAt: new Date(), updatedByUserId: userId })
      .where(eq(schema.mapFeature.id, id))
      .returning();
    if (area) {
      await tx.insert(schema.area).values({ id, ...area })
        .onConflictDoUpdate({ target: schema.area.id, set: area });
    }
    return row;
  });
}

/** Deleting an area also deletes its booking fields, unless an event has booked it. */
export async function deleteMapFeature(db: Db, id: string): Promise<void> {
  const [booked] = await db.select({ id: schema.eventArea.id }).from(schema.eventArea).where(eq(schema.eventArea.areaId, id)).limit(1);
  if (booked) throw new AreaHasBookingsError(id);
  const rows = await db.delete(schema.mapFeature).where(eq(schema.mapFeature.id, id)).returning({ id: schema.mapFeature.id });
  if (rows.length === 0) throw new MapFeatureNotFoundError(id);
}

/** What the map components need: plain JSON, no dates, always drawn. */
export type MapFeatureData = Pick<MapFeature, 'id' | 'kind' | 'name' | 'description' | 'properties'> & { geometry: FeatureGeometry };

export function toMapFeatureData(rows: MapFeature[]): MapFeatureData[] {
  return rows.flatMap(({ id, kind, name, description, geometry, properties }) =>
    // A kind removed from code, or an area not drawn yet, shouldn't break the map.
    isFeatureKind(kind) && geometry ? [{ id, kind, name, description, geometry, properties }] : []);
}

/** The map features besides areas: the member map draws areas itself, with their bookings. */
export function withoutAreas(features: MapFeatureData[]): MapFeatureData[] {
  return features.filter((f) => f.kind !== 'area');
}

/** A row in the map editor: maybe not drawn yet (areas only), with an area's booking fields. */
export type EditorFeatureData = Omit<MapFeatureData, 'geometry'> & { geometry: FeatureGeometry | null; area: AreaFields | null };

export async function listEditorFeatures(db: Db): Promise<EditorFeatureData[]> {
  const rows = await db.select({ feature: schema.mapFeature, area: schema.area })
    .from(schema.mapFeature)
    .leftJoin(schema.area, eq(schema.area.id, schema.mapFeature.id))
    .orderBy(asc(schema.mapFeature.kind), asc(schema.mapFeature.name));
  return rows.flatMap(({ feature: { id, kind, name, description, geometry, properties }, area }) =>
    isFeatureKind(kind)
      ? [{ id, kind, name, description, geometry, properties, area: kind === 'area' ? { capacity: area?.capacity ?? null, bookable: area?.bookable ?? true } : null }]
      : []);
}
