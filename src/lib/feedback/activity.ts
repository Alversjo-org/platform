import { randomUUID } from 'node:crypto';
import { schema, type Db } from '@/db';

export type FeedbackActivityKind =
  | 'created' | 'status_changed' | 'commented' | 'merged' | 'unmerged'
  | 'label_added' | 'label_removed' | 'link_added' | 'withdrawn' | 'screenshot_expired';

/** `actorUserId` is null for system actions (e.g. screenshot expiry). */
export async function recordFeedbackActivity(
  db: Db,
  i: { feedbackId: string; actorUserId: string | null; kind: FeedbackActivityKind; detail?: Record<string, unknown> },
): Promise<void> {
  await db.insert(schema.feedbackActivity).values({
    id: randomUUID(),
    feedbackId: i.feedbackId,
    actorUserId: i.actorUserId,
    kind: i.kind,
    detail: i.detail ?? null,
  });
}
