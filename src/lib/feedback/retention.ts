import { and, eq, inArray, isNotNull, lt, or } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { ImageStorage } from '@/lib/images/storage';
import { recordFeedbackActivity } from './activity';

export const SCREENSHOT_RETENTION_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Deletes screenshots of items closed (done, won't do or merged) more than 180 days ago.
 * An open item can still carry an old `closedAt` (e.g. freed from a merge), so status is checked too.
 * Returns how many screenshots were expired; an item whose delete fails is logged and skipped.
 */
export async function expireFeedbackScreenshots(db: Db, storage: ImageStorage, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - SCREENSHOT_RETENTION_DAYS * DAY_MS);
  const f = schema.feedback;
  const rows = await db.select({ id: f.id, screenshotKey: f.screenshotKey }).from(f).where(and(
    isNotNull(f.screenshotKey),
    lt(f.closedAt, cutoff),
    or(isNotNull(f.mergedIntoId), inArray(f.status, ['done', 'wont_do'])),
  ));
  let expired = 0;
  for (const row of rows) {
    // One failure must not stop the run: the row keeps its key and is tried again next time.
    try {
      await storage.delete(row.screenshotKey!);
      await db.transaction(async (tx) => {
        await tx.update(f).set({ screenshotKey: null }).where(and(eq(f.id, row.id), eq(f.screenshotKey, row.screenshotKey!)));
        await recordFeedbackActivity(tx, { feedbackId: row.id, actorUserId: null, kind: 'screenshot_expired' });
      });
      expired++;
    } catch (e) {
      console.error('Could not expire feedback screenshot', row.id, e);
    }
  }
  return expired;
}
