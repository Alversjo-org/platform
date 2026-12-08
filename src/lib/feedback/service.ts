import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Feedback, FeedbackAnchor, FeedbackComment, FeedbackKind, FeedbackStatus } from '@/db/schema';
import { visibleName } from '@/lib/members/privacy';
import { isStaffOnlyPath } from './access';
import { recordFeedbackActivity } from './activity';
import { FeedbackForbiddenError, FeedbackInputError, FeedbackNotFoundError } from './errors';

export { FeedbackForbiddenError, FeedbackInputError, FeedbackNotFoundError };

const KINDS: readonly FeedbackKind[] = ['bug', 'idea', 'other'];
const MAX_BODY = 5000;

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export type FeedbackContext = {
  pagePath: string;
  pageTitle: string;
  viewportW: number;
  viewportH: number;
  dpr: number;
  userAgent: string;
  appVersion: string;
};

export type CreateFeedbackInput = {
  reporterUserId: string;
  kind: FeedbackKind;
  body: string;
  context: FeedbackContext;
  screenshotKey?: string | null;
  anchor?: FeedbackAnchor | null;
  map?: { lon: number; lat: number; featureId: string | null } | null;
};

/** A comment as the reporter sees it in My feedback. */
export type VisibleComment = { id: string; body: string; createdAt: Date; authorName: string | null; fromTeam: boolean };

export type MyFeedbackItem = {
  id: string;
  kind: FeedbackKind;
  body: string;
  status: FeedbackStatus;
  wontDoReason: string | null;
  pagePath: string;
  createdAt: Date;
  merged: boolean;
  effectiveStatus: FeedbackStatus;
  replies: VisibleComment[];
  hasPin: boolean;
  hasScreenshot: boolean;
};

export type BoardFeedbackComment = FeedbackComment & { authorName: string | null };

export type BoardFeedbackDetail = {
  feedback: Feedback;
  reporterName: string;
  comments: BoardFeedbackComment[];
  followerCount: number;
  labels: Array<typeof schema.feedbackLabel.$inferSelect>;
  links: Array<typeof schema.feedbackLink.$inferSelect>;
  activity: Array<typeof schema.feedbackActivity.$inferSelect>;
  /** Ids of items merged into this one. */
  mergedIds: string[];
};

function cleanBody(raw: string): string {
  const body = raw.trim();
  if (!body) throw new FeedbackInputError('Please describe it in a few words');
  if (body.length > MAX_BODY) throw new FeedbackInputError(`Feedback can be at most ${MAX_BODY} characters`);
  return body;
}

function cleanPath(path: string): string {
  return path.split(/[?#]/)[0] || '/';
}

type NameRow = { id: string; name: string; nickname: string | null; isPublicMember: boolean };

/**
 * Feedback is never shown to other members, and the board is told who reported (design §3,
 * "Names"), so names are resolved as the person would see their own: name or nickname, never
 * the email. Board repliers are public members (enforced by the board actions).
 */
function nameOf(u: NameRow | null): string | null {
  if (!u) return null;
  return visibleName({ id: u.id, roles: [] }, { ...u, email: '' });
}

const authorCols = {
  id: schema.user.id, name: schema.user.name, nickname: schema.user.nickname, isPublicMember: schema.user.isPublicMember,
};

async function lastNewRank(tx: Tx): Promise<number> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('feedback-col:new'))`);
  const [r] = await tx.select({ max: sql<number | null>`max(${schema.feedback.rank})` }).from(schema.feedback)
    .where(eq(schema.feedback.status, 'new'));
  return (r?.max ?? 0) + 1;
}

export async function createFeedback(db: Db, i: CreateFeedbackInput): Promise<Feedback> {
  if (!KINDS.includes(i.kind)) throw new FeedbackInputError('Pick what kind of feedback this is');
  const body = cleanBody(i.body);
  const pagePath = cleanPath(i.context.pagePath);
  // Staff pages show other members' data: text only, whatever the client sent.
  const staffOnly = isStaffOnlyPath(pagePath);
  const map = staffOnly ? null : i.map ?? null;
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(schema.feedback).values({
      id: randomUUID(),
      reporterUserId: i.reporterUserId,
      kind: i.kind,
      body,
      status: 'new',
      rank: await lastNewRank(tx),
      pagePath,
      pageTitle: i.context.pageTitle,
      viewportW: i.context.viewportW,
      viewportH: i.context.viewportH,
      dpr: i.context.dpr,
      userAgent: i.context.userAgent,
      appVersion: i.context.appVersion,
      anchor: staffOnly ? null : i.anchor ?? null,
      mapLon: map?.lon ?? null,
      mapLat: map?.lat ?? null,
      mapFeatureId: map?.featureId ?? null,
      screenshotKey: staffOnly ? null : i.screenshotKey ?? null,
    }).returning();
    await tx.insert(schema.feedbackFollower).values({ feedbackId: row.id, userId: i.reporterUserId });
    await recordFeedbackActivity(tx as unknown as Db, { feedbackId: row.id, actorUserId: i.reporterUserId, kind: 'created' });
    return row;
  });
}

/** Comments visible outside the team on the given items, oldest first, with author names. */
async function visibleComments(db: Db, feedbackIds: string[]) {
  if (feedbackIds.length === 0) return [];
  return db.select({ comment: schema.feedbackComment, author: authorCols })
    .from(schema.feedbackComment)
    .leftJoin(schema.user, eq(schema.user.id, schema.feedbackComment.authorUserId))
    .where(and(inArray(schema.feedbackComment.feedbackId, feedbackIds), eq(schema.feedbackComment.teamOnly, false)))
    .orderBy(asc(schema.feedbackComment.createdAt), asc(schema.feedbackComment.id));
}

/**
 * The member's own items, newest first. A merged item mirrors the item it was merged into
 * (following any chain): its status and the board's public replies there, but never that
 * item's text, reporter, screenshot or pin.
 */
export async function listMyFeedback(db: Db, userId: string): Promise<MyFeedbackItem[]> {
  const own = await db.select().from(schema.feedback)
    .where(eq(schema.feedback.reporterUserId, userId))
    .orderBy(desc(schema.feedback.createdAt), desc(schema.feedback.id));
  if (own.length === 0) return [];

  // Resolve each merged item to its final kept item.
  const known = new Map<string, Pick<Feedback, 'id' | 'status' | 'wontDoReason' | 'mergedIntoId' | 'reporterUserId'>>(
    own.map((f) => [f.id, f]),
  );
  let pending = own.map((f) => f.mergedIntoId).filter((id): id is string => !!id && !known.has(id));
  while (pending.length) {
    const rows = await db.select({
      id: schema.feedback.id, status: schema.feedback.status, wontDoReason: schema.feedback.wontDoReason,
      mergedIntoId: schema.feedback.mergedIntoId, reporterUserId: schema.feedback.reporterUserId,
    }).from(schema.feedback).where(inArray(schema.feedback.id, pending));
    for (const r of rows) known.set(r.id, r);
    pending = rows.map((r) => r.mergedIntoId).filter((id): id is string => !!id && !known.has(id));
  }
  const keptOf = (f: Feedback) => {
    let cur = known.get(f.id)!;
    const seen = new Set([cur.id]);
    while (cur.mergedIntoId && known.has(cur.mergedIntoId) && !seen.has(cur.mergedIntoId)) {
      cur = known.get(cur.mergedIntoId)!;
      seen.add(cur.id);
    }
    return cur;
  };

  const kept = new Map(own.map((f) => [f.id, keptOf(f)]));
  const comments = await visibleComments(db, [...new Set([...kept.values()].map((k) => k.id))]);

  return own.map((f) => {
    const k = kept.get(f.id)!;
    const merged = k.id !== f.id;
    const replies: VisibleComment[] = comments
      .filter((c) => c.comment.feedbackId === k.id)
      // On someone else's kept item, only the team's replies: never its reporter's comments.
      .filter((c) => !merged || c.comment.authorUserId !== k.reporterUserId)
      .map((c) => ({
        id: c.comment.id,
        body: c.comment.body,
        createdAt: c.comment.createdAt,
        authorName: nameOf(c.author),
        fromTeam: c.comment.authorUserId !== k.reporterUserId,
      }));
    return {
      id: f.id,
      kind: f.kind,
      body: f.body,
      status: f.status,
      wontDoReason: k.wontDoReason,
      pagePath: f.pagePath,
      createdAt: f.createdAt,
      merged,
      effectiveStatus: k.status,
      replies,
      hasPin: f.anchor !== null || f.mapLon !== null,
      hasScreenshot: f.screenshotKey !== null,
    };
  });
}

export async function getFeedbackForBoard(db: Db, id: string): Promise<BoardFeedbackDetail | null> {
  const [head] = await db.select({ feedback: schema.feedback, reporter: authorCols })
    .from(schema.feedback)
    .leftJoin(schema.user, eq(schema.user.id, schema.feedback.reporterUserId))
    .where(eq(schema.feedback.id, id));
  if (!head) return null;

  const [comments, [followers], labels, links, activity, merged] = await Promise.all([
    db.select({ comment: schema.feedbackComment, author: authorCols })
      .from(schema.feedbackComment)
      .leftJoin(schema.user, eq(schema.user.id, schema.feedbackComment.authorUserId))
      .where(eq(schema.feedbackComment.feedbackId, id))
      .orderBy(asc(schema.feedbackComment.createdAt), asc(schema.feedbackComment.id)),
    db.select({ n: count() }).from(schema.feedbackFollower).where(eq(schema.feedbackFollower.feedbackId, id)),
    db.select({ label: schema.feedbackLabel }).from(schema.feedbackLabelAssignment)
      .innerJoin(schema.feedbackLabel, eq(schema.feedbackLabel.id, schema.feedbackLabelAssignment.labelId))
      .where(eq(schema.feedbackLabelAssignment.feedbackId, id))
      .orderBy(asc(schema.feedbackLabel.name)),
    db.select().from(schema.feedbackLink).where(eq(schema.feedbackLink.feedbackId, id))
      .orderBy(asc(schema.feedbackLink.createdAt), asc(schema.feedbackLink.id)),
    db.select().from(schema.feedbackActivity).where(eq(schema.feedbackActivity.feedbackId, id))
      .orderBy(desc(schema.feedbackActivity.createdAt), desc(schema.feedbackActivity.id)),
    db.select({ id: schema.feedback.id }).from(schema.feedback).where(eq(schema.feedback.mergedIntoId, id))
      .orderBy(asc(schema.feedback.createdAt), asc(schema.feedback.id)),
  ]);

  return {
    feedback: head.feedback,
    reporterName: nameOf(head.reporter) ?? visibleName(null, undefined),
    comments: comments.map((c) => ({ ...c.comment, authorName: nameOf(c.author) })),
    followerCount: Number(followers?.n ?? 0),
    labels: labels.map((l) => l.label),
    links,
    activity,
    mergedIds: merged.map((m) => m.id),
  };
}

/**
 * A reporter comment (`asBoard` false) must be on their own item, is never team only, and flags
 * the item "Needs reply". A public board reply clears that flag; a team-only note leaves it.
 */
export async function addFeedbackComment(
  db: Db,
  i: { feedbackId: string; authorUserId: string; body: string; teamOnly: boolean; asBoard: boolean },
): Promise<FeedbackComment> {
  const body = cleanBody(i.body);
  return db.transaction(async (tx) => {
    const [item] = await tx.select({ reporterUserId: schema.feedback.reporterUserId })
      .from(schema.feedback).where(eq(schema.feedback.id, i.feedbackId)).for('update');
    if (!item || (!i.asBoard && item.reporterUserId !== i.authorUserId)) throw new FeedbackNotFoundError();
    const teamOnly = i.asBoard ? i.teamOnly : false;
    const [row] = await tx.insert(schema.feedbackComment).values({
      id: randomUUID(), feedbackId: i.feedbackId, authorUserId: i.authorUserId, body, teamOnly,
    }).returning();
    const needsReply = !i.asBoard ? true : !teamOnly ? false : undefined;
    await tx.update(schema.feedback)
      .set({ updatedAt: new Date(), ...(needsReply === undefined ? {} : { needsReply }) })
      .where(eq(schema.feedback.id, i.feedbackId));
    await recordFeedbackActivity(tx as unknown as Db, {
      feedbackId: i.feedbackId, actorUserId: i.authorUserId, kind: 'commented', detail: { commentId: row.id, teamOnly },
    });
    return row;
  });
}

/**
 * The reporter may withdraw their item while it is still New. The row (and its comments,
 * followers and activity) is deleted; the caller deletes the returned screenshot from storage.
 */
export async function withdrawFeedback(
  db: Db,
  i: { feedbackId: string; userId: string },
): Promise<{ screenshotKey: string | null }> {
  return db.transaction(async (tx) => {
    const [item] = await tx.select().from(schema.feedback).where(eq(schema.feedback.id, i.feedbackId)).for('update');
    if (!item || item.reporterUserId !== i.userId) throw new FeedbackNotFoundError();
    if (item.status !== 'new') throw new FeedbackForbiddenError('Only new feedback can be withdrawn');
    await tx.delete(schema.feedback).where(eq(schema.feedback.id, i.feedbackId));
    return { screenshotKey: item.screenshotKey };
  });
}

/** Board users see every item; anyone else only their own. */
export async function canSeeFeedback(
  db: Db,
  i: { feedbackId: string; userId: string; isBoard: boolean },
): Promise<boolean> {
  const [item] = await db.select({ reporterUserId: schema.feedback.reporterUserId })
    .from(schema.feedback).where(eq(schema.feedback.id, i.feedbackId));
  if (!item) return false;
  return i.isBoard || item.reporterUserId === i.userId;
}
