'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '@/db';
import { AreaHasBookingsError, createMapFeature, deleteMapFeature, MapFeatureNotFoundError, updateMapFeature, type AreaFields } from '@/lib/map/features';
import type { FeatureKind } from '@/lib/map/feature-kinds';
import { InvalidGeometryError } from '@/lib/map/geometry';
import { requireMapper } from '@/lib/session';

type Result = { ok: true; id: string } | { error: string };

function revalidateMap() {
  revalidatePath('/map');
  revalidatePath('/map/features', 'layout');
}

/** Creates (id null) or updates a map feature, area or not, from the editor. */
export async function saveMapFeatureAction(
  id: string | null,
  input: { kind: string; name: string; description: string; geometry: unknown; area?: AreaFields },
): Promise<Result> {
  const user = await requireMapper();
  const db = await getDb();
  const fields = { ...input, kind: input.kind as FeatureKind };
  try {
    const row = id ? await updateMapFeature(db, id, fields, user.id) : await createMapFeature(db, fields, user.id);
    revalidateMap();
    return { ok: true, id: row.id };
  } catch (e) {
    if (e instanceof InvalidGeometryError) return { error: e.message };
    if (e instanceof MapFeatureNotFoundError) return { error: 'This feature no longer exists.' };
    throw e;
  }
}

export async function deleteMapFeatureAction(id: string): Promise<Result> {
  await requireMapper();
  try {
    await deleteMapFeature(await getDb(), id);
  } catch (e) {
    if (e instanceof AreaHasBookingsError) return { error: 'Events have booked this area, so it can’t be deleted. Untick Bookable instead.' };
    if (!(e instanceof MapFeatureNotFoundError)) throw e;
  }
  revalidateMap();
  return { ok: true, id };
}
