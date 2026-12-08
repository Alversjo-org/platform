import { getDb } from '@/db';
import { expireFeedbackScreenshots } from '@/lib/feedback/retention';
import { getImageStorage } from '@/lib/images/storage';

/** Daily: deletes old screenshots of closed feedback. Answers only with a count, so no feedback data reaches CI logs. */
export async function POST(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');
  if (!secret || authHeader !== `Bearer ${secret}`) return new Response('unauthorized', { status: 401 });

  const expired = await expireFeedbackScreenshots(await getDb(), getImageStorage(), new Date());
  return Response.json({ expired });
}
