import { getDb } from '@/db';
import { eventCalendarFilePath, platformUrl } from '@/lib/events/calendar-export';
import { getOrCreateIcalToken } from '@/lib/members/service';
import { requireEventAccess } from '@/lib/session';

/** Old per-event download: sends a logged-in member to the token URL (which checks access itself). */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const user = await requireEventAccess();
  const { slug } = await params;
  const token = await getOrCreateIcalToken(await getDb(), user.id);
  return Response.redirect(new URL(eventCalendarFilePath(slug, token), platformUrl()), 307);
}
