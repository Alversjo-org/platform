import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Feedback, FeedbackAnchor, FeedbackComment, FeedbackKind, FeedbackStatus } from '@/db/schema';
import { visibleName } from '@/lib/members/privacy';
import { isStaffOnlyPath } from './access';
import { recordFeedbackActivity } from './activity';
import { FeedbackForbiddenError, FeedbackInputError, FeedbackNotFoundError } from './errors';
import { CONTEXT_LIMITS } from './limits';
import { normalizePagePath } from './page-path';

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
  /** What the pin points at, e.g. `button "Sign up"` (null without a DOM anchor). */
  pinLabel: string | null;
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
  /** Ids of items merged directly into this one. */
  mergedIds: string[];
  /**
   * All comments (team-only included) on items merged into this one, directly or via a chain,
   * oldest first; `feedbackId` is the source item. They stay on their own item, never copied here.
   */
  mergedComments: BoardFeedbackComment[];
  /** The name of the map feature the pin is on; null without one, or when it has no name. */
  mapFeatureName: string | null;
};

function cleanBody(raw: string): string {
  const body = raw.trim();
  if (!body) throw new FeedbackInputError('Please describe it in a few words');
  if (body.length > MAX_BODY) throw new FeedbackInputError(`Feedback can be at most ${MAX_BODY} characters`);
  return body;
}

/** The stored form of the page path; anything but a same-site path is refused, so the staff-page rule can't be sidestepped. */
function cleanPath(path: string): string {
  const clean = normalizePagePath(path);
  if (clean === null) throw new FeedbackInputError('The page address is not valid');
  return clean;
}

type NameRow = { id: string; name: string; nickname: string | null; isPublicMember: boolean };

/** A name as `viewerId` may see it (the member privacy rule); never the email. */
function nameFor(viewerId: string, u: NameRow | null): string | null {
  if (!u) return null;
  return visibleName({ id: viewerId, roles: [] }, { ...u, email: '' });
}

/**
 * Board view: the board is always told who reported and who commented (design §3, "Names";
 * feedback is never shown to other members), so names are resolved as the person would see
 * their own: name or nickname, never the email.
 */
function boardName(u: NameRow | null): string | null {
  return u ? nameFor(u.id, u) : null;
}

/** The item a merged item ends up in, following the chain (cycle-safe); the item itself if not merged. */
async function finalKeptId(db: Db, id: string): Promise<string> {
  const seen = new Set<string>([id]);
  let cur = id;
  for (;;) {
    const [r] = await db.select({ mergedIntoId: schema.feedback.mergedIntoId }).from(schema.feedback)
      .where(eq(schema.feedback.id, cur));
    if (!r?.mergedIntoId || seen.has(r.mergedIntoId)) return cur;
    cur = r.mergedIntoId;
    seen.add(cur);
  }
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
      // Client-supplied context is cut to size here too (the action already rejects anything larger).
      pageTitle: i.context.pageTitle.slice(0, CONTEXT_LIMITS.pageTitle),
      viewportW: i.context.viewportW,
      viewportH: i.context.viewportH,
      dpr: i.context.dpr,
      userAgent: i.context.userAgent.slice(0, CONTEXT_LIMITS.userAgent),
      appVersion: i.context.appVersion.slice(0, CONTEXT_LIMITS.appVersion),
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
 * The member's own items, newest first. A merged item keeps its own visible comments and mirrors
 * the item it was merged into (following any chain): its status and the board's public replies
 * there written since the merge, but never that item's text, reporter, reporter's comments, screenshot or pin.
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
  const comments = await visibleComments(db, [...new Set([...own.map((f) => f.id), ...[...kept.values()].map((k) => k.id)])]);
  const toVisible = (c: (typeof comments)[number], fromTeam: boolean): VisibleComment => ({
    id: c.comment.id,
    body: c.comment.body,
    createdAt: c.comment.createdAt,
    // The reporter is the viewer: a private board member stays "A member".
    authorName: nameFor(userId, c.author),
    fromTeam,
  });

  return own.map((f) => {
    const k = kept.get(f.id)!;
    const merged = k.id !== f.id;
    const replies = comments
      .filter((c) => c.comment.feedbackId === f.id)
      .map((c) => toVisible(c, c.comment.authorUserId !== f.reporterUserId));
    if (merged) {
      // From someone else's kept item, only the team's replies, and only those written since the merge
      // (earlier ones were addressed to its reporter); never its reporter's comments. A row merged
      // before `mergedAt` existed and without a 'merged' activity has no cut-off.
      const since = f.mergedAt?.getTime() ?? -Infinity;
      replies.push(...comments
        .filter((c) => c.comment.feedbackId === k.id && c.comment.authorUserId !== k.reporterUserId)
        .filter((c) => c.comment.createdAt.getTime() >= since)
        .map((c) => toVisible(c, true)));
      replies.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    }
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
      pinLabel: f.anchor?.label ?? null,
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

  const featureId = head.feedback.mapFeatureId;
  const [comments, [followers], labels, links, activity, merged, features] = await Promise.all([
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
    featureId
      ? db.select({ name: schema.mapFeature.name }).from(schema.mapFeature).where(eq(schema.mapFeature.id, featureId))
      : Promise.resolve([]),
  ]);

  // Every item merged in, directly or through a chain (cycle-safe).
  const mergedInIds: string[] = [];
  const seen = new Set<string>([id]);
  let frontier = merged.map((m) => m.id).filter((m) => !seen.has(m));
  while (frontier.length) {
    for (const m of frontier) { seen.add(m); mergedInIds.push(m); }
    const next = await db.select({ id: schema.feedback.id }).from(schema.feedback)
      .where(inArray(schema.feedback.mergedIntoId, frontier));
    frontier = next.map((m) => m.id).filter((m) => !seen.has(m));
  }
  const mergedComments = mergedInIds.length === 0 ? [] : await db
    .select({ comment: schema.feedbackComment, author: authorCols })
    .from(schema.feedbackComment)
    .leftJoin(schema.user, eq(schema.user.id, schema.feedbackComment.authorUserId))
    .where(inArray(schema.feedbackComment.feedbackId, mergedInIds))
    .orderBy(asc(schema.feedbackComment.createdAt), asc(schema.feedbackComment.id));

  return {
    feedback: head.feedback,
    reporterName: boardName(head.reporter) ?? visibleName(null, undefined),
    comments: comments.map((c) => ({ ...c.comment, authorName: boardName(c.author) })),
    mergedComments: mergedComments.map((c) => ({ ...c.comment, authorName: boardName(c.author) })),
    followerCount: Number(followers?.n ?? 0),
    labels: labels.map((l) => l.label),
    links,
    activity,
    mergedIds: merged.map((m) => m.id),
    mapFeatureName: features[0]?.name || null,
  };
}

/**
 * A reporter comment (`asBoard` false) must be on their own item, is never team only, and flags
 * the item "Needs reply"; on a merged item the comment stays on the reporter's own item (never
 * copied: the kept item's reporter must not see it) and the flag goes on the kept item, where
 * the board works. A public board reply clears the flag; a team-only note leaves it.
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
    if (i.asBoard) {
      await tx.update(schema.feedback)
        .set({ updatedAt: new Date(), ...(teamOnly ? {} : { needsReply: false }) })
        .where(eq(schema.feedback.id, i.feedbackId));
    } else {
      await tx.update(schema.feedback).set({ updatedAt: new Date() }).where(eq(schema.feedback.id, i.feedbackId));
      const keptId = await finalKeptId(tx as unknown as Db, i.feedbackId);
      await tx.update(schema.feedback).set({ needsReply: true, updatedAt: new Date() }).where(eq(schema.feedback.id, keptId));
    }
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
    if (item.mergedIntoId) throw new FeedbackForbiddenError('Merged feedback can’t be withdrawn');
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
