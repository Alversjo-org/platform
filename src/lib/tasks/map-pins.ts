import { and, isNotNull, isNull, ne, or } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { TaskStatus } from '@/db/schema';
import type { MapFeatureData } from '@/lib/map/features';

export type TaskPin = { taskId: string; title: string; status: TaskStatus; lon: number; lat: number };
export type PinnableCard = {
  id: string;
  description: string;
  status: TaskStatus;
  placeLon: number | null;
  placeLat: number | null;
  placeFeatureId: string | null;
};

const TITLE_MAX = 80;

/**
 * Map pins for tasks. A task on a point-shaped feature sits at the feature; a dropped point sits
 * where it was dropped. Polygon/line features and tasks without a usable place are left out.
 */
export function toTaskPins(cards: PinnableCard[], features: MapFeatureData[]): TaskPin[] {
  const byId = new Map(features.map((f) => [f.id, f]));
  const pins: TaskPin[] = [];
  for (const c of cards) {
    let at: [number, number] | null = null;
    const feature = c.placeFeatureId ? byId.get(c.placeFeatureId) : undefined;
    if (feature) {
      if (feature.geometry.type === 'Point') at = [feature.geometry.coordinates[0], feature.geometry.coordinates[1]];
    } else if (c.placeLon !== null && c.placeLat !== null) {
      at = [c.placeLon, c.placeLat];
    }
    if (!at) continue;
    pins.push({ taskId: c.id, title: c.description.slice(0, TITLE_MAX), status: c.status, lon: at[0], lat: at[1] });
  }
  return pins;
}

/** Open (not done), live, standalone tasks that have a place; only the columns the pins need. */
export function listPinnedTasks(db: Db): Promise<PinnableCard[]> {
  const t = schema.task;
  return db.select({
    id: t.id, description: t.description, status: t.status,
    placeLon: t.placeLon, placeLat: t.placeLat, placeFeatureId: t.placeFeatureId,
  }).from(t).where(and(
    ne(t.status, 'done'),
    isNull(t.deletedAt),
    isNull(t.projectId),
    or(isNotNull(t.placeFeatureId), and(isNotNull(t.placeLon), isNotNull(t.placeLat))),
  ));
}
