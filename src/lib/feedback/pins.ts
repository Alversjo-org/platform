import { and, asc, eq, inArray, isNotNull, isNull, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { FeedbackAnchor, FeedbackStatus } from '@/db/schema';
import { isStaffOnlyPath } from './staff-paths';

export const PIN_PREVIEW_MAX = 140;
const PATH_MAX = 1000;

/**
 * A pin as the page draws it. Deliberately small: no reporter, no full text, so a board user's
 * "show all" view of other members' notes carries nothing beyond the preview.
 */
export type PagePin = {
  id: string;
  anchor: FeedbackAnchor | null;
  map: { lon: number; lat: number; featureId: string | null } | null;
  status: FeedbackStatus;
  /** The note's text, whitespace collapsed, at most {@link PIN_PREVIEW_MAX} characters. */
  bodyPreview: string;
  /** Visible replies from someone other than the reporter. */
  replies: number;
};

/** A same-site path ("/…", not "//host" or "/\host") without query or hash, or null. */
export function cleanPinPath(raw: string | null): string | null {
  if (!raw || !/^\/(?![/\\])/.test(raw)) return null;
  const path = raw.split(/[?#]/)[0];
  return path.length <= PATH_MAX ? path : null;
}

function preview(body: string): string {
  const text = body.replace(/\s+/g, ' ').trim();
  return text.length > PIN_PREVIEW_MAX ? `${text.slice(0, PIN_PREVIEW_MAX - 1)}…` : text;
}

const CLOSED: FeedbackStatus[] = ['done', 'wont_do'];

/**
 * The pins to draw on `pagePath` for this viewer: their own open items (not done, won't do or
 * merged); for a board user with `all`, everyone's open items; and for a board user, the item
 * `focusId` (opened from the board) whatever its state. Nothing on staff-only pages.
 */
export async function listPinsForPage(
  db: Db,
  i: { pagePath: string; userId: string; isBoard: boolean; all: boolean; focusId?: string | null },
): Promise<PagePin[]> {
  if (isStaffOnlyPath(i.pagePath)) return [];
  const f = schema.feedback;
  const open = and(notInArray(f.status, CLOSED), isNull(f.mergedIntoId));
  const whose = i.isBoard && i.all ? undefined : eq(f.reporterUserId, i.userId);
  const wanted: SQL[] = [and(open, whose)!];
  if (i.isBoard && i.focusId) wanted.push(eq(f.id, i.focusId));

  const rows = await db.select({
    id: f.id, anchor: f.anchor, mapLon: f.mapLon, mapLat: f.mapLat, mapFeatureId: f.mapFeatureId,
    status: f.status, body: f.body, reporterUserId: f.reporterUserId,
  }).from(f)
    .where(and(eq(f.pagePath, i.pagePath), or(isNotNull(f.anchor), isNotNull(f.mapLon)), or(...wanted)))
    .orderBy(asc(f.createdAt), asc(f.id));
  if (rows.length === 0) return [];

  const c = schema.feedbackComment;
  const counts = await db.select({ feedbackId: c.feedbackId, n: sql<number>`count(*)::int` })
    .from(c).innerJoin(f, eq(f.id, c.feedbackId))
    .where(and(inArray(c.feedbackId, rows.map((r) => r.id)), eq(c.teamOnly, false), ne(c.authorUserId, f.reporterUserId)))
    .groupBy(c.feedbackId);
  const replies = new Map(counts.map((r) => [r.feedbackId, Number(r.n)]));

  return rows.map((r) => ({
    id: r.id,
    anchor: r.anchor,
    map: r.mapLon !== null && r.mapLat !== null ? { lon: r.mapLon, lat: r.mapLat, featureId: r.mapFeatureId } : null,
    status: r.status,
    bodyPreview: preview(r.body),
    replies: replies.get(r.id) ?? 0,
  }));
}
