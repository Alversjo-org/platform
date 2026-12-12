import { and, asc, eq, gte, inArray, sql } from 'drizzle-orm';
import { VISIBLE_EVENT_STATUSES } from '@/lib/projects/service';
import { schema, type Db } from '@/db';

export type EventSummary = {
  slug: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  /** Names of the areas it books, in booking order. */
  areas: string[];
  /** Seats taken by people going (not the waitlist). */
  going: number;
  /** Whether it has an online link. Only the flag: the link itself is shown on the event page only. */
  online: boolean;
};

type EventCore = { id: string; slug: string; title: string; startsAt: Date; endsAt: Date; online: boolean };

/** Adds booked area names and going seats to events, keeping their order. */
export async function summarizeEvents(db: Db, events: EventCore[]): Promise<EventSummary[]> {
  if (events.length === 0) return [];
  const ids = events.map((e) => e.id);
  const areaRows = await db
    .select({ eventId: schema.eventArea.eventProjectId, name: schema.mapFeature.name })
    .from(schema.eventArea)
    .innerJoin(schema.mapFeature, eq(schema.mapFeature.id, schema.eventArea.areaId))
    .where(inArray(schema.eventArea.eventProjectId, ids))
    .orderBy(asc(schema.eventArea.from));
  const signupRows = await db
    .select({ eventId: schema.eventSignup.eventProjectId, seats: schema.eventSignup.seats })
    .from(schema.eventSignup)
    .where(and(inArray(schema.eventSignup.eventProjectId, ids), eq(schema.eventSignup.status, 'going')));

  return events.map((e) => ({
    slug: e.slug,
    title: e.title,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
    areas: [...new Set(areaRows.filter((a) => a.eventId === e.id).map((a) => a.name))],
    going: signupRows.filter((s) => s.eventId === e.id).reduce((sum, s) => sum + s.seats, 0),
    online: e.online,
  }));
}

const eventColumns = {
  id: schema.project.id, slug: schema.project.slug, title: schema.project.title,
  startsAt: schema.eventDetails.startsAt, endsAt: schema.eventDetails.endsAt,
  // Only whether there is a link: the link itself never leaves the event page.
  online: sql<boolean>`${schema.eventDetails.onlineUrl} is not null`.mapWith(Boolean),
};

/** Every published event, soonest first. */
export async function listPublishedEvents(db: Db): Promise<EventSummary[]> {
  const events = await db.select(eventColumns)
    .from(schema.project)
    .innerJoin(schema.eventDetails, eq(schema.eventDetails.projectId, schema.project.id))
    .where(and(eq(schema.project.kind, 'event'), inArray(schema.project.status, VISIBLE_EVENT_STATUSES)))
    .orderBy(asc(schema.eventDetails.startsAt));
  return summarizeEvents(db, events);
}

/** The next `limit` published events that haven't started. */
export async function listComingUp(db: Db, now: Date, limit = 3): Promise<EventSummary[]> {
  const events = await db.select(eventColumns)
    .from(schema.project)
    .innerJoin(schema.eventDetails, eq(schema.eventDetails.projectId, schema.project.id))
    .where(and(eq(schema.project.kind, 'event'), inArray(schema.project.status, VISIBLE_EVENT_STATUSES), gte(schema.eventDetails.startsAt, now)))
    .orderBy(asc(schema.eventDetails.startsAt))
    .limit(limit);
  return summarizeEvents(db, events);
}
