import { getDb } from '@/db';
import { areaNamesByEvent, calendarUserForToken, toIcsEvent } from '@/lib/events/calendar-export';
import { getEventDetails } from '@/lib/events/details-service';
import { buildEventIcs } from '@/lib/events/ical';
import { canViewEvent, getEventRole } from '@/lib/projects/authorization';
import { getProjectBySlug } from '@/lib/projects/service';

/**
 * One event as a calendar file. Authenticated by the member's calendar token rather than the
 * cookie, so it also works when a phone hands the download to its calendar app.
 */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const notFound = () => new Response(null, { status: 404 });
  const db = await getDb();
  const user = await calendarUserForToken(db, new URL(req.url).searchParams.get('token'));
  if (!user) return notFound();
  const project = await getProjectBySlug(db, (await params).slug);
  if (!project || project.kind !== 'event') return notFound();
  if (!canViewEvent(project.status, await getEventRole(db, project.id, user))) return notFound();
  const details = await getEventDetails(db, project.id);
  if (!details) return notFound();

  const location = (await areaNamesByEvent(db, [project.id])).get(project.id) ?? null;
  return new Response(buildEventIcs(toIcsEvent(project, details, location)), {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${project.slug}.ics"`,
    },
  });
}
