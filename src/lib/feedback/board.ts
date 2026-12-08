import { randomUUID } from 'node:crypto';
import { and, asc, count, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Feedback, FeedbackKind, FeedbackStatus } from '@/db/schema';
import { visibleName } from '@/lib/members/privacy';
import { recordFeedbackActivity } from './activity';
import { FeedbackInputError, FeedbackNotFoundError } from './errors';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const STATUSES: readonly FeedbackStatus[] = ['new', 'planned', 'doing', 'done', 'wont_do'];
const CLOSED: readonly FeedbackStatus[] = ['done', 'wont_do'];
const MAX_REASON = 1000;
const MAX_URL = 2000;
const MAX_LABEL_NAME = 30;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const PREVIEW = 140;
const MIN_GAP = 1e-6;

export type FeedbackLabel = { id: string; name: string; color: string };

export type FeedbackCard = {
  id: string;
  kind: FeedbackKind;
  bodyPreview: string;
  status: FeedbackStatus;
  rank: number;
  reporterName: string;
  pagePath: string;
  hasScreenshot: boolean;
  needsReply: boolean;
  labels: FeedbackLabel[];
  commentCount: number;
  createdAt: Date;
};

export type FeedbackBoardFilters = {
  kind?: FeedbackKind;
  labelId?: string;
  pagePath?: string;
  hasScreenshot?: boolean;
  reporterId?: string;
};

/** Serialises rank changes per column; same key as `createFeedback` uses for New. */
async function lockColumns(tx: Tx, statuses: FeedbackStatus[]): Promise<void> {
  for (const s of [...new Set(statuses)].sort()) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'feedback-col:' + s}))`);
  }
}

/** A board item: exists and is not merged away (merged items are off the board). */
async function loadOnBoard(tx: Tx, id: string): Promise<Feedback> {
  const [item] = await tx.select().from(schema.feedback).where(eq(schema.feedback.id, id)).for('update');
  if (!item) throw new FeedbackNotFoundError();
  if (item.mergedIntoId) throw new FeedbackInputError('This feedback was merged into another item');
  return item;
}

function cleanReason(raw: string | undefined): string {
  const reason = (raw ?? '').trim();
  if (!reason) throw new FeedbackInputError("Say why this won't be done");
  if (reason.length > MAX_REASON) throw new FeedbackInputError(`The reason can be at most ${MAX_REASON} characters`);
  return reason;
}

/**
 * Writes a status change (rank given by the caller) to the item and to every item merged into it,
 * so a merged item always holds the kept item's last status; records the activity.
 */
async function applyStatus(
  tx: Tx,
  item: Feedback,
  i: { status: FeedbackStatus; reason: string | null; rank: number; actorUserId: string },
): Promise<Feedback> {
  const now = new Date();
  const closedAt = CLOSED.includes(i.status) ? (CLOSED.includes(item.status) && item.closedAt ? item.closedAt : now) : null;
  const [row] = await tx.update(schema.feedback)
    .set({ status: i.status, wontDoReason: i.reason, rank: i.rank, closedAt, updatedAt: now })
    .where(eq(schema.feedback.id, item.id))
    .returning();
  if (item.status !== i.status || item.wontDoReason !== i.reason) {
    // Merged items keep their own closedAt (set at merge) for screenshot expiry.
    await tx.update(schema.feedback).set({ status: i.status, wontDoReason: i.reason, updatedAt: now })
      .where(eq(schema.feedback.mergedIntoId, item.id));
    await recordFeedbackActivity(tx as unknown as Db, {
      feedbackId: item.id, actorUserId: i.actorUserId, kind: 'status_changed',
      detail: { from: item.status, to: i.status, ...(i.reason ? { reason: i.reason } : {}) },
    });
  }
  return row;
}

async function lastRank(tx: Tx, status: FeedbackStatus, exceptId: string): Promise<number> {
  const [r] = await tx.select({ max: sql<number | null>`max(${schema.feedback.rank})` }).from(schema.feedback)
    .where(and(eq(schema.feedback.status, status), isNull(schema.feedback.mergedIntoId), ne(schema.feedback.id, exceptId)));
  return (r?.max ?? 0) + 1;
}

/** Sets the status (last in the new column). `wont_do` needs a reason; done/won't do set `closedAt`, others clear it. */
export async function setFeedbackStatus(
  db: Db,
  i: { feedbackId: string; actorUserId: string; status: FeedbackStatus; reason?: string },
): Promise<Feedback> {
  if (!STATUSES.includes(i.status)) throw new FeedbackInputError('Unknown status');
  const reason = i.status === 'wont_do' ? cleanReason(i.reason) : null;
  return db.transaction(async (tx) => {
    await lockColumns(tx, [i.status]);
    const item = await loadOnBoard(tx, i.feedbackId);
    if (item.status === i.status && item.wontDoReason === reason) return item;
    const rank = item.status === i.status ? item.rank : await lastRank(tx, i.status, item.id);
    return applyStatus(tx, item, { status: i.status, reason, rank, actorUserId: i.actorUserId });
  });
}

/**
 * Places an item after `afterId` in the `status` column (null = top); same rank maths as tasks'
 * `moveTask`. Won't do needs a reason, so it is set with `setFeedbackStatus`, never by a drag.
 */
export async function moveFeedback(
  db: Db,
  i: { feedbackId: string; actorUserId: string; status: FeedbackStatus; afterId: string | null },
): Promise<void> {
  if (i.status === 'wont_do') throw new FeedbackInputError("Use Won't do to give a reason");
  if (!STATUSES.includes(i.status)) throw new FeedbackInputError('Unknown status');
  if (i.afterId === i.feedbackId) throw new FeedbackInputError('Cannot place an item after itself');
  await db.transaction(async (tx) => {
    await lockColumns(tx, [i.status]);
    const item = await loadOnBoard(tx, i.feedbackId);

    const t = schema.feedback;
    let column = await tx.select({ id: t.id, rank: t.rank }).from(t)
      .where(and(eq(t.status, i.status), isNull(t.mergedIntoId), ne(t.id, item.id)))
      .orderBy(asc(t.rank), asc(t.createdAt), asc(t.id));
    const afterIdx = () => column.findIndex((c) => c.id === i.afterId);
    if (i.afterId !== null && afterIdx() < 0) throw new FeedbackNotFoundError('Neighbour item not found in that column');
    if (i.afterId !== null) {
      const idx = afterIdx();
      if (idx + 1 < column.length && column[idx + 1].rank - column[idx].rank < MIN_GAP) {
        for (const [n, c] of column.entries()) await tx.update(t).set({ rank: n + 1 }).where(eq(t.id, c.id));
        column = column.map((c, n) => ({ ...c, rank: n + 1 }));
      }
    }
    let rank: number;
    if (i.afterId === null) rank = column.length ? column[0].rank - 1 : 1;
    else {
      const idx = afterIdx();
      const next = column[idx + 1];
      rank = next ? (column[idx].rank + next.rank) / 2 : column[idx].rank + 1;
    }
    await applyStatus(tx, item, { status: i.status, reason: null, rank, actorUserId: i.actorUserId });
  });
}

/**
 * Merges `feedbackId` into `intoId`. The target must be on the board (not merged itself). Items
 * already merged into the source are re-pointed to the target, so chains never exist. Followers
 * of the source (which include those re-pointed items' reporters) follow the target too. The
 * merged items take the target's status; an unanswered reporter comment moves its flag across.
 */
export async function mergeFeedback(
  db: Db,
  i: { feedbackId: string; intoId: string; actorUserId: string },
): Promise<void> {
  if (i.feedbackId === i.intoId) throw new FeedbackInputError('An item cannot be merged into itself');
  await db.transaction(async (tx) => {
    const load = async (id: string) => {
      const [r] = await tx.select().from(schema.feedback).where(eq(schema.feedback.id, id)).for('update');
      if (!r) throw new FeedbackNotFoundError();
      return r;
    };
    const source = await load(i.feedbackId);
    const target = await load(i.intoId);
    if (target.mergedIntoId) throw new FeedbackInputError('That item was itself merged; merge into the item it was merged into');
    if (source.mergedIntoId) throw new FeedbackInputError('This item is already merged');

    const now = new Date();
    const mirror = { status: target.status, wontDoReason: target.wontDoReason, updatedAt: now };
    // `mergedAt` is when each item joined `target`: its reporter sees target's replies from then on. It is
    // compared with comments' `created_at` (the database's now()), so it comes from the same clock.
    const mergedAt = sql`now()`;
    await tx.update(schema.feedback).set({ mergedIntoId: target.id, mergedAt, ...mirror })
      .where(eq(schema.feedback.mergedIntoId, source.id));
    await tx.update(schema.feedback)
      .set({ mergedIntoId: target.id, mergedAt, closedAt: source.closedAt ?? now, needsReply: false, ...mirror })
      .where(eq(schema.feedback.id, source.id));
    if (source.needsReply) {
      await tx.update(schema.feedback).set({ needsReply: true, updatedAt: now }).where(eq(schema.feedback.id, target.id));
    }

    const followers = await tx.select({ userId: schema.feedbackFollower.userId }).from(schema.feedbackFollower)
      .where(eq(schema.feedbackFollower.feedbackId, source.id));
    if (followers.length) {
      await tx.insert(schema.feedbackFollower)
        .values(followers.map((f) => ({ feedbackId: target.id, userId: f.userId })))
        .onConflictDoNothing();
    }

    await recordFeedbackActivity(tx as unknown as Db, {
      feedbackId: source.id, actorUserId: i.actorUserId, kind: 'merged', detail: { intoId: target.id },
    });
    await recordFeedbackActivity(tx as unknown as Db, {
      feedbackId: target.id, actorUserId: i.actorUserId, kind: 'merged', detail: { fromId: source.id },
    });
  });
}

async function assertExists(db: Db, feedbackId: string): Promise<void> {
  const [f] = await db.select({ id: schema.feedback.id }).from(schema.feedback).where(eq(schema.feedback.id, feedbackId));
  if (!f) throw new FeedbackNotFoundError();
}

/** Clears the "Needs reply" flag without replying (the board has handled it another way). */
export async function clearNeedsReply(db: Db, i: { feedbackId: string; actorUserId: string }): Promise<void> {
  await assertExists(db, i.feedbackId);
  await db.update(schema.feedback).set({ needsReply: false, updatedAt: new Date() }).where(eq(schema.feedback.id, i.feedbackId));
}

export async function createFeedbackLabel(db: Db, i: { name: string; color: string }): Promise<FeedbackLabel> {
  const name = i.name.trim();
  if (name.length < 1 || name.length > MAX_LABEL_NAME) {
    throw new FeedbackInputError(`Label name must be 1-${MAX_LABEL_NAME} characters`);
  }
  if (!COLOR_RE.test(i.color)) throw new FeedbackInputError('Label colour must be a #rrggbb hex value');
  const [taken] = await db.select({ id: schema.feedbackLabel.id }).from(schema.feedbackLabel)
    .where(sql`lower(${schema.feedbackLabel.name}) = lower(${name})`);
  if (taken) throw new FeedbackInputError('A label with that name already exists');
  const [row] = await db.insert(schema.feedbackLabel).values({ id: randomUUID(), name, color: i.color }).returning();
  return { id: row.id, name: row.name, color: row.color };
}

export async function addFeedbackLabel(db: Db, i: { feedbackId: string; labelId: string; actorUserId: string }): Promise<void> {
  await assertExists(db, i.feedbackId);
  const [label] = await db.select().from(schema.feedbackLabel).where(eq(schema.feedbackLabel.id, i.labelId));
  if (!label) throw new FeedbackNotFoundError('Label not found');
  const added = await db.insert(schema.feedbackLabelAssignment).values({ feedbackId: i.feedbackId, labelId: i.labelId })
    .onConflictDoNothing().returning();
  if (added.length) {
    await recordFeedbackActivity(db, {
      feedbackId: i.feedbackId, actorUserId: i.actorUserId, kind: 'label_added', detail: { labelId: label.id, name: label.name },
    });
  }
}

export async function removeFeedbackLabel(db: Db, i: { feedbackId: string; labelId: string; actorUserId: string }): Promise<void> {
  const removed = await db.delete(schema.feedbackLabelAssignment)
    .where(and(eq(schema.feedbackLabelAssignment.feedbackId, i.feedbackId), eq(schema.feedbackLabelAssignment.labelId, i.labelId)))
    .returning();
  if (removed.length) {
    await recordFeedbackActivity(db, {
      feedbackId: i.feedbackId, actorUserId: i.actorUserId, kind: 'label_removed', detail: { labelId: i.labelId },
    });
  }
}

/** Links an item to e.g. a PR or issue. Only `https:` URLs. */
export async function addFeedbackLink(
  db: Db,
  i: { feedbackId: string; url: string; actorUserId: string },
): Promise<typeof schema.feedbackLink.$inferSelect> {
  const raw = i.url.trim();
  let parsed: URL;
  try { parsed = new URL(raw); } catch { throw new FeedbackInputError('Enter a full https:// link'); }
  if (parsed.protocol !== 'https:' || raw.length > MAX_URL) throw new FeedbackInputError('Enter a full https:// link');
  await assertExists(db, i.feedbackId);
  const [row] = await db.insert(schema.feedbackLink).values({
    id: randomUUID(), feedbackId: i.feedbackId, url: parsed.href, addedByUserId: i.actorUserId,
  }).returning();
  await recordFeedbackActivity(db, { feedbackId: i.feedbackId, actorUserId: i.actorUserId, kind: 'link_added', detail: { url: row.url } });
  return row;
}

/** The board: open columns by rank, Won't do newest-closed first, and every label. Merged items are left out. */
export async function getFeedbackBoard(
  db: Db,
  fl: FeedbackBoardFilters,
): Promise<{ cards: FeedbackCard[]; wontDo: FeedbackCard[]; labels: FeedbackLabel[] }> {
  const t = schema.feedback;
  const where: SQL[] = [isNull(t.mergedIntoId)];
  if (fl.kind) where.push(eq(t.kind, fl.kind));
  if (fl.pagePath) where.push(eq(t.pagePath, fl.pagePath));
  if (fl.reporterId) where.push(eq(t.reporterUserId, fl.reporterId));
  if (fl.hasScreenshot !== undefined) where.push(fl.hasScreenshot ? isNotNull(t.screenshotKey) : isNull(t.screenshotKey));
  if (fl.labelId) {
    where.push(sql`exists (select 1 from ${schema.feedbackLabelAssignment} a where a.feedback_id = ${t.id} and a.label_id = ${fl.labelId})`);
  }

  const rows = await db.select({
    f: {
      id: t.id, kind: t.kind, body: t.body, status: t.status, rank: t.rank, pagePath: t.pagePath,
      screenshotKey: t.screenshotKey, needsReply: t.needsReply, createdAt: t.createdAt, closedAt: t.closedAt,
    },
    reporter: { id: schema.user.id, name: schema.user.name, nickname: schema.user.nickname, isPublicMember: schema.user.isPublicMember },
    commentCount: sql<number>`(select count(*) from ${schema.feedbackComment} c where c.feedback_id = ${t.id})`.mapWith(Number),
  }).from(t)
    .leftJoin(schema.user, eq(schema.user.id, t.reporterUserId))
    .where(and(...where))
    .orderBy(asc(t.rank), asc(t.createdAt), asc(t.id));

  const [assigned, labels] = await Promise.all([
    rows.length === 0 ? [] : db.select({ feedbackId: schema.feedbackLabelAssignment.feedbackId, label: schema.feedbackLabel })
      .from(schema.feedbackLabelAssignment)
      .innerJoin(schema.feedbackLabel, eq(schema.feedbackLabel.id, schema.feedbackLabelAssignment.labelId))
      .where(inArray(schema.feedbackLabelAssignment.feedbackId, rows.map((r) => r.f.id)))
      .orderBy(asc(schema.feedbackLabel.name)),
    db.select({ id: schema.feedbackLabel.id, name: schema.feedbackLabel.name, color: schema.feedbackLabel.color })
      .from(schema.feedbackLabel).orderBy(asc(schema.feedbackLabel.name)),
  ]);
  const labelsOf = new Map<string, FeedbackLabel[]>();
  for (const a of assigned) {
    const list = labelsOf.get(a.feedbackId) ?? [];
    list.push({ id: a.label.id, name: a.label.name, color: a.label.color });
    labelsOf.set(a.feedbackId, list);
  }

  const toCard = (r: (typeof rows)[number]): FeedbackCard => ({
    id: r.f.id,
    kind: r.f.kind,
    bodyPreview: r.f.body.slice(0, PREVIEW),
    status: r.f.status,
    rank: r.f.rank,
    // The board always sees the reporter's name or nickname (never the email).
    reporterName: visibleName(r.reporter ? { id: r.reporter.id, roles: [] } : null, r.reporter ? { ...r.reporter, email: '' } : undefined),
    pagePath: r.f.pagePath,
    hasScreenshot: r.f.screenshotKey !== null,
    needsReply: r.f.needsReply,
    labels: labelsOf.get(r.f.id) ?? [],
    commentCount: r.commentCount,
    createdAt: r.f.createdAt,
  });

  const wontDoRows = rows.filter((r) => r.f.status === 'wont_do')
    .sort((a, b) => (b.f.closedAt?.getTime() ?? 0) - (a.f.closedAt?.getTime() ?? 0));
  return {
    cards: rows.filter((r) => r.f.status !== 'wont_do').map(toCard),
    wontDo: wontDoRows.map(toCard),
    labels,
  };
}

/** Items the board should look at: New ones plus ones needing a reply, each counted once; merged items excluded. */
export async function countFeedbackAttention(db: Db): Promise<number> {
  const t = schema.feedback;
  const [r] = await db.select({ n: count() }).from(t)
    .where(and(isNull(t.mergedIntoId), or(eq(t.status, 'new'), eq(t.needsReply, true))));
  return Number(r?.n ?? 0);
}

