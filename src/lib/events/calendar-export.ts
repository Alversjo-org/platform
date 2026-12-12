import { asc, eq, inArray } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { EventDetails, Project } from '@/db/schema';
import { calendarLocation, type IcsEvent } from '@/lib/events/ical';
import { getUserByIcalToken } from '@/lib/members/service';
import { canSeeEvents, rolesFor, type SessionUser } from '@/lib/session';

export function platformUrl(): string {
  return process.env.PLATFORM_URL ?? 'http://localhost:3000';
}

export function eventPageUrl(slug: string): string {
  return `${platformUrl()}/events/${slug}`;
}

/** The member's per-event calendar file. The token is what lets a calendar app fetch it without a cookie. */
export function eventCalendarFilePath(slug: string, icalToken: string): string {
  return `/events/${slug}/calendar.ics?token=${encodeURIComponent(icalToken)}`;
}

/**
 * The member a calendar token belongs to, if they may see events right now. Token URLs outlive
 * the membership: once it lapses, the calendar app gets nothing.
 */
export async function calendarUserForToken(db: Db, token: string | null): Promise<SessionUser | null> {
  if (!token) return null;
  const user = await getUserByIcalToken(db, token);
  if (!user) return null;
  const sessionUser: SessionUser = { id: user.id, email: user.email, roles: await rolesFor(db, user.id) };
  return (await canSeeEvents(sessionUser)) ? sessionUser : null;
}

/** Booked area names per event, joined for LOCATION ("Downtown, Bison South"). */
export async function areaNamesByEvent(db: Db, eventIds: string[]): Promise<Map<string, string>> {
  if (eventIds.length === 0) return new Map();
  // Booking order, like the event page shows them.
  const rows = await db.select({ eventId: schema.eventArea.eventProjectId, name: schema.mapFeature.name })
    .from(schema.eventArea)
    .innerJoin(schema.mapFeature, eq(schema.mapFeature.id, schema.eventArea.areaId))
    .where(inArray(schema.eventArea.eventProjectId, eventIds))
    .orderBy(asc(schema.eventArea.from));
  const names = new Map<string, string[]>();
  for (const r of rows) {
    const list = names.get(r.eventId) ?? [];
    if (!list.includes(r.name)) names.set(r.eventId, [...list, r.name]);
  }
  return new Map([...names].map(([id, list]) => [id, list.join(', ')]));
}

/**
 * Title, time, summary, area names and the event page: never the online link. Without areas an
 * event with an online link says ONLINE_LOCATION; only whether a link exists is read here.
 */
export function toIcsEvent(project: Project, details: EventDetails, location: string | null): IcsEvent {
  return {
    uid: project.id,
    title: project.title,
    startsAt: details.startsAt,
    endsAt: details.endsAt,
    description: project.summary,
    url: eventPageUrl(project.slug),
    location: calendarLocation(location, details.onlineUrl !== null),
    status: project.status === 'cancelled' ? 'CANCELLED' : 'CONFIRMED',
  };
}
