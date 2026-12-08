import { eq } from 'drizzle-orm';
import { getDb, schema } from '@/db';
import { canUseFeedbackBoard } from '@/lib/feedback/access';
import { canSeeFeedback } from '@/lib/feedback/service';
import { getImageStorage } from '@/lib/images/storage';
import { getSessionUser } from '@/lib/session';

/** Serves a feedback screenshot to its reporter and the board. A merged item's screenshot is board-only. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return new Response('Not signed in', { status: 401 });

  const { id } = await params;
  const db = await getDb();
  const isBoard = await canUseFeedbackBoard(user);
  if (!(await canSeeFeedback(db, { feedbackId: id, userId: user.id, isBoard }))) return new Response('Not found', { status: 404 });

  const [item] = await db.select({ key: schema.feedback.screenshotKey, mergedIntoId: schema.feedback.mergedIntoId })
    .from(schema.feedback).where(eq(schema.feedback.id, id));
  if (!item?.key || (item.mergedIntoId && !isBoard)) return new Response('Not found', { status: 404 });

  const stored = await getImageStorage().get(item.key);
  if (!stored) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(stored.buffer), {
    headers: {
      'Content-Type': 'image/webp',
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
