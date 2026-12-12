import type { Db } from '@/db';
import { insertAreas } from '@/lib/areas/service';
import { parseAreaGeometry } from './geometry';
import { SEED_AREAS } from './seed-data';

/**
 * Dev and test data only (`npm run db:seed-map-areas`): the eleven sections with rough starting
 * outlines. Idempotent, and never overwrites an outline someone drew.
 */
export async function seedMapAreas(db: Db): Promise<void> {
  await insertAreas(db, SEED_AREAS.map((entry) => ({
    id: entry.id,
    name: entry.name,
    geometry: parseAreaGeometry({ type: 'Polygon', coordinates: [[...entry.ring, entry.ring[0]]] }),
  })));
}
