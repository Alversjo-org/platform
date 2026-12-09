import { getDb } from '@/db';
import { canUseFeedbackBoard } from '@/lib/feedback/access';
import { cleanPinPath, listPinsForPage } from '@/lib/feedback/pins';
import { getSessionUser } from '@/lib/session';

/**
 * The pins to draw on one page: `?path=/events/x`, plus `all=1` (board users: everyone's open
 * notes) and `focus=<id>` (board users: that item, opened from the board). Members only ever get
 * their own; `all` and `focus` are ignored for them.
 */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return new Response('Not signed in', { status: 401 });

  const params = new URL(req.url).searchParams;
  const pagePath = cleanPinPath(params.get('path'));
  if (!pagePath) return new Response('Bad path', { status: 400 });

  const isBoard = await canUseFeedbackBoard(user);
  const pins = await listPinsForPage(await getDb(), {
    pagePath, userId: user.id, isBoard, all: params.get('all') === '1', focusId: params.get('focus'),
  });
  return Response.json(pins, { headers: { 'Cache-Control': 'private, no-store' } });
}
