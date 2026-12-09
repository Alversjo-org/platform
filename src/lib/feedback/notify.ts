import { and, asc, desc, eq, ne } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { FeedbackStatus } from '@/db/schema';
import { sendNoticeEmail } from '@/lib/email';
import { platformUrl } from '@/lib/events/calendar-export';

export type FeedbackNoticeEvent = 'status' | 'reply';

const MAX_SUBJECT = 80;

const STATUS_LABELS: Record<FeedbackStatus, string> = {
  new: 'Received',
  planned: 'Planned',
  doing: 'In progress',
  done: 'Done',
  wont_do: "Won't do",
};

const PREFIX: Record<FeedbackNoticeEvent, string> = {
  status: 'Update on your feedback',
  reply: 'Reply to your feedback',
};

/** One plain-text line, at most 80 characters: the prefix and the first line of the member's own text. */
export function feedbackSubject(body: string, event: FeedbackNoticeEvent): string {
  const prefix = `${PREFIX[event]}: `;
  const first = (body.split(/\r?\n/).find((l) => l.trim()) ?? '').trim().replace(/\s+/g, ' ');
  if (!first) return PREFIX[event];
  const room = MAX_SUBJECT - prefix.length - 2; // the quotes
  const snippet = first.length > room ? `${first.slice(0, room - 1).trimEnd()}…` : first;
  return `${prefix}"${snippet}"`;
}

/**
 * Emails every follower of the item except the actor (followers added by merges included) and
 * returns how many were sent. Each person only ever sees their own text: the item's reporter gets
 * its first line in the subject, a follower whose item was merged in gets their own item's. A
 * failed send is logged and skipped.
 */
export async function notifyFollowers(
  db: Db,
  i: { feedbackId: string; actorUserId: string; event: FeedbackNoticeEvent; send?: typeof sendNoticeEmail },
): Promise<number> {
  const send = i.send ?? sendNoticeEmail;
  const [item] = await db.select().from(schema.feedback).where(eq(schema.feedback.id, i.feedbackId));
  if (!item) return 0;

  let message: string;
  if (i.event === 'status') {
    message = `Your feedback on the app is now ${STATUS_LABELS[item.status]}.`;
    if (item.status === 'wont_do' && item.wontDoReason) message += `\n\nReason: ${item.wontDoReason}`;
  } else {
    const [reply] = await db.select({ body: schema.feedbackComment.body }).from(schema.feedbackComment)
      .where(and(
        eq(schema.feedbackComment.feedbackId, item.id),
        eq(schema.feedbackComment.authorUserId, i.actorUserId),
        eq(schema.feedbackComment.teamOnly, false),
      ))
      .orderBy(desc(schema.feedbackComment.createdAt), desc(schema.feedbackComment.id))
      .limit(1);
    if (!reply) return 0;
    message = reply.body;
  }
  const text = `${message}\n\nSee it under My feedback: ${platformUrl()}/feedback/mine`;

  const [followers, mergedIn] = await Promise.all([
    db.select({ userId: schema.user.id, email: schema.user.email }).from(schema.feedbackFollower)
      .innerJoin(schema.user, eq(schema.user.id, schema.feedbackFollower.userId))
      .where(and(eq(schema.feedbackFollower.feedbackId, item.id), ne(schema.feedbackFollower.userId, i.actorUserId))),
    db.select({ reporterUserId: schema.feedback.reporterUserId, body: schema.feedback.body }).from(schema.feedback)
      .where(eq(schema.feedback.mergedIntoId, item.id))
      .orderBy(asc(schema.feedback.createdAt), asc(schema.feedback.id)),
  ]);
  const ownBody = new Map<string, string>([[item.reporterUserId, item.body]]);
  for (const m of mergedIn) if (!ownBody.has(m.reporterUserId)) ownBody.set(m.reporterUserId, m.body);

  let sent = 0;
  for (const f of followers) {
    const own = ownBody.get(f.userId);
    const subject = own === undefined ? PREFIX[i.event] : feedbackSubject(own, i.event);
    try {
      await send({ to: f.email, subject, text });
      sent++;
    } catch (err) {
      console.error(`[feedback] notice to ${f.userId} failed:`, err);
    }
  }
  return sent;
}
