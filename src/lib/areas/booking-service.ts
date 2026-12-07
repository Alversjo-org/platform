import { randomUUID } from 'node:crypto';
import { and, eq, gt, inArray, lt, ne } from 'drizzle-orm';
import { VISIBLE_EVENT_STATUSES } from '@/lib/projects/service';
import { schema, type Db } from '@/db';
import type { EventArea } from '@/db/schema';

export type AreaOverlapWarning = { eventAreaId: string; eventProjectId: string; eventTitle: string; from: Date; to: Date };

export async function bookEventArea(
  db: Db,
  input: { eventProjectId: string; areaId: string; from: Date; to: Date; setupNote: string | null },
): Promise<{ booking: EventArea; overlaps: AreaOverlapWarning[] }> {
  const [booking] = await db.insert(schema.eventArea)
    .values({ id: randomUUID(), eventProjectId: input.eventProjectId, areaId: input.areaId, from: input.from, to: input.to, setupNote: input.setupNote })
    .returning();
  const overlaps = await findAreaOverlaps(db, input);
  return { booking, overlaps };
}

/** Bookings of the same area by other events that overlap the given span. */
async function findAreaOverlaps(
  db: Db,
  input: { eventProjectId: string; areaId: string; from: Date; to: Date },
): Promise<AreaOverlapWarning[]> {
  return db.select({
    eventAreaId: schema.eventArea.id, eventProjectId: schema.eventArea.eventProjectId,
    eventTitle: schema.project.title, from: schema.eventArea.from, to: schema.eventArea.to,
  }).from(schema.eventArea)
    .innerJoin(schema.project, eq(schema.project.id, schema.eventArea.eventProjectId))
    .where(and(
      eq(schema.eventArea.areaId, input.areaId),
      ne(schema.eventArea.eventProjectId, input.eventProjectId),
      lt(schema.eventArea.from, input.to),
      gt(schema.eventArea.to, input.from),
    ));
}

/** Books several areas at once for the same time span (e.g. the event's own start/end), with no per-area setup note. */
export async function bookEventAreas(
  db: Db,
  input: { eventProjectId: string; areaIds: string[]; from: Date; to: Date },
): Promise<{ bookings: EventArea[]; overlaps: AreaOverlapWarning[] }> {
  return db.transaction(async (tx) => {
    const bookings: EventArea[] = [];
    const overlaps: AreaOverlapWarning[] = [];
    for (const areaId of input.areaIds) {
      const result = await bookEventArea(tx, { eventProjectId: input.eventProjectId, areaId, from: input.from, to: input.to, setupNote: null });
      bookings.push(result.booking);
      overlaps.push(...result.overlaps);
    }
    return { bookings, overlaps };
  });
}

export function listEventAreas(db: Db, eventProjectId: string): Promise<EventArea[]> {
  return db.select().from(schema.eventArea).where(eq(schema.eventArea.eventProjectId, eventProjectId));
}

export type UpcomingAreaBooking = { areaId: string; eventProjectId: string; eventSlug: string; eventTitle: string; from: Date; to: Date };

export async function listUpcomingAreaBookings(db: Db, now: Date): Promise<UpcomingAreaBooking[]> {
  return db.select({
    areaId: schema.eventArea.areaId, eventProjectId: schema.eventArea.eventProjectId,
    eventSlug: schema.project.slug, eventTitle: schema.project.title,
    from: schema.eventArea.from, to: schema.eventArea.to,
  }).from(schema.eventArea)
    .innerJoin(schema.project, eq(schema.project.id, schema.eventArea.eventProjectId))
    .where(and(gt(schema.eventArea.to, now), inArray(schema.project.status, VISIBLE_EVENT_STATUSES)))
    .orderBy(schema.eventArea.from);
}

export async function removeEventArea(db: Db, input: { eventAreaId: string; eventProjectId: string }): Promise<void> {
  await db.delete(schema.eventArea)
    .where(and(eq(schema.eventArea.id, input.eventAreaId), eq(schema.eventArea.eventProjectId, input.eventProjectId)));
}

type Span = { from: Date; to: Date };

const sameSpan = (a: Span, b: Span) => a.from.getTime() === b.from.getTime() && a.to.getTime() === b.to.getTime();

/**
 * Makes an event's area bookings follow the edit form, inside the caller's transaction:
 * bookings of areas not in `areaIds` are removed, newly selected areas are booked for `newSpan`,
 * and bookings whose span equals `oldSpan` exactly are moved to `newSpan`. Bookings with any other
 * span (e.g. setup days) are left alone. Overlap warnings are returned for new and moved bookings only.
 */
export async function syncEventAreas(
  tx: Db,
  input: { eventProjectId: string; areaIds: string[]; oldSpan: Span | null; newSpan: Span },
): Promise<{ overlaps: AreaOverlapWarning[] }> {
  const { eventProjectId, oldSpan, newSpan } = input;
  const wanted = new Set(input.areaIds);
  const existing = await listEventAreas(tx, eventProjectId);
  const overlaps: AreaOverlapWarning[] = [];

  const removed = existing.filter((b) => !wanted.has(b.areaId)).map((b) => b.id);
  if (removed.length > 0) {
    await tx.delete(schema.eventArea)
      .where(and(eq(schema.eventArea.eventProjectId, eventProjectId), inArray(schema.eventArea.id, removed)));
  }

  const kept = existing.filter((b) => wanted.has(b.areaId));
  if (oldSpan && !sameSpan(oldSpan, newSpan)) {
    for (const b of kept.filter((k) => sameSpan(k, oldSpan))) {
      await tx.update(schema.eventArea).set({ from: newSpan.from, to: newSpan.to }).where(eq(schema.eventArea.id, b.id));
      overlaps.push(...await findAreaOverlaps(tx, { eventProjectId, areaId: b.areaId, ...newSpan }));
    }
  }

  const booked = new Set(kept.map((b) => b.areaId));
  for (const areaId of wanted) {
    if (booked.has(areaId)) continue;
    const result = await bookEventArea(tx, { eventProjectId, areaId, from: newSpan.from, to: newSpan.to, setupNote: null });
    overlaps.push(...result.overlaps);
  }
  return { overlaps };
}
