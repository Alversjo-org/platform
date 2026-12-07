import { and, eq, gte, inArray, or } from 'drizzle-orm';
import { getDb, schema } from '@/db';
import { areaNamesByEvent, calendarUserForToken, toIcsEvent } from '@/lib/events/calendar-export';
import { buildFeedIcs } from '@/lib/events/ical';
import { VISIBLE_EVENT_STATUSES } from '@/lib/projects/service';

/** Cancelled events stay in the feed (as STATUS:CANCELLED) this long, so subscribed calendars drop them. */
const CANCELLED_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

export async function GET(req: Request) {
  const db = await getDb();
  const user = await calendarUserForToken(db, new URL(req.url).searchParams.get('token'));
  if (!user) return new Response(null, { status: 404 });

  const cancelledSince = new Date(Date.now() - CANCELLED_KEPT_MS);
  const rows = await db.select({ project: schema.project, details: schema.eventDetails })
    .from(schema.project)
    .innerJoin(schema.eventDetails, eq(schema.eventDetails.projectId, schema.project.id))
    .where(and(
      eq(schema.project.kind, 'event'),
      or(
        inArray(schema.project.status, VISIBLE_EVENT_STATUSES),
        and(eq(schema.project.status, 'cancelled'), gte(schema.project.updatedAt, cancelledSince)),
      ),
    ));

  const locations = await areaNamesByEvent(db, rows.map((r) => r.project.id));
  const ics = buildFeedIcs(rows.map(({ project, details }) => toIcsEvent(project, details, locations.get(project.id) ?? null)));
  return new Response(ics, { headers: { 'Content-Type': 'text/calendar; charset=utf-8' } });
}
