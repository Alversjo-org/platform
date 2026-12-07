import { eq } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Task } from '@/db/schema';
import { MapFeatureNotFoundError } from '@/lib/map/features';
import { InvalidGeometryError, isInsideSite } from '@/lib/map/geometry';
import { recordActivity } from './activity';
import { assertLiveStandaloneTask } from './guard';

/** A dropped point's name is a short label used for grouping (the picker's input has the same maxLength). */
const MAX_POINT_NAME = 80;

export class InvalidPlaceError extends Error {
  constructor(message = 'A place needs a name') { super(message); this.name = 'InvalidPlaceError'; }
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Place = Pick<Task, 'placeFeatureId' | 'placeName' | 'placeLon' | 'placeLat'>;

const EMPTY: Place = { placeFeatureId: null, placeName: null, placeLon: null, placeLat: null };

const same = (a: Place, b: Place) =>
  a.placeFeatureId === b.placeFeatureId && a.placeName === b.placeName && a.placeLon === b.placeLon && a.placeLat === b.placeLat;

/** Replaces the task's place in one transaction; records activity only if something changed. */
async function applyPlace(
  db: Db,
  taskId: string,
  actorUserId: string,
  resolve: (tx: Tx) => Promise<Place>,
): Promise<Task> {
  return db.transaction(async (tx) => {
    const cur = await assertLiveStandaloneTask(tx as unknown as Db, taskId);
    const next = await resolve(tx);
    if (same(cur, next)) return cur;
    const [row] = await tx.update(schema.task).set(next).where(eq(schema.task.id, taskId)).returning();
    const cleared = next.placeName === null;
    await recordActivity(tx as unknown as Db, {
      taskId, actorUserId,
      kind: cleared ? 'place_cleared' : 'place_set',
      detail: cleared ? { from: cur.placeName } : { name: next.placeName, featureId: next.placeFeatureId },
    });
    return row;
  });
}

export function setPlaceFeature(db: Db, i: { taskId: string; featureId: string; actorUserId: string }): Promise<Task> {
  return applyPlace(db, i.taskId, i.actorUserId, async (tx) => {
    const [f] = await tx.select({ id: schema.mapFeature.id, name: schema.mapFeature.name })
      .from(schema.mapFeature).where(eq(schema.mapFeature.id, i.featureId));
    if (!f) throw new MapFeatureNotFoundError(i.featureId);
    return { placeFeatureId: f.id, placeName: f.name, placeLon: null, placeLat: null };
  });
}

export function setPlacePoint(
  db: Db,
  i: { taskId: string; name: string; lon: number; lat: number; actorUserId: string },
): Promise<Task> {
  const name = i.name.trim();
  if (!name) return Promise.reject(new InvalidPlaceError());
  if (name.length > MAX_POINT_NAME) return Promise.reject(new InvalidPlaceError(`A place name can be at most ${MAX_POINT_NAME} characters`));
  if (!Number.isFinite(i.lon) || !Number.isFinite(i.lat) || !isInsideSite(i.lon, i.lat)) {
    return Promise.reject(new InvalidGeometryError('The point is outside the Alversjö area (check lon/lat order).'));
  }
  return applyPlace(db, i.taskId, i.actorUserId, async () => ({
    placeFeatureId: null, placeName: name, placeLon: i.lon, placeLat: i.lat,
  }));
}

export function clearPlace(db: Db, i: { taskId: string; actorUserId: string }): Promise<Task> {
  return applyPlace(db, i.taskId, i.actorUserId, async () => EMPTY);
}
