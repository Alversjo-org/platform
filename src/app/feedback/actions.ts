'use server';

import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getDb, schema } from '@/db';
import type { FeedbackKind, FeedbackStatus } from '@/db/schema';
import { isStaffOnlyPath, requireFeedbackBoard } from '@/lib/feedback/access';
import {
  addFeedbackLabel, addFeedbackLink, clearNeedsReply, createFeedbackLabel, mergeFeedback, moveFeedback,
  removeFeedbackLabel, setFeedbackStatus,
} from '@/lib/feedback/board';
import { ANCHOR_LIMITS, CONTEXT_LIMITS } from '@/lib/feedback/limits';
import { notifyFollowers } from '@/lib/feedback/notify';
import { normalizePagePath, PAGE_PATH_MAX } from '@/lib/feedback/page-path';
import { storeFeedbackScreenshot } from '@/lib/feedback/screenshots';
import {
  addFeedbackComment, createFeedback, FeedbackForbiddenError, FeedbackInputError, FeedbackNotFoundError, withdrawFeedback,
} from '@/lib/feedback/service';
import { getImageStorage } from '@/lib/images/storage';
import { requirePublicMember, requireUser } from '@/lib/session';
import { withError } from '@/lib/tasks/card-nav';

const SEND_FAILED = 'Something went wrong sending your feedback. Please try again.';

// Everything here comes from the member's browser: every string and number is bounded (the client stays within these).
const num = z.number().finite();
const str = (max: number) => z.string().max(max);
const pagePath = str(PAGE_PATH_MAX).transform((p, ctx) => {
  const clean = normalizePagePath(p);
  if (clean === null) {
    ctx.addIssue({ code: 'custom', message: 'Not a same-site page path' });
    return z.NEVER;
  }
  return clean;
});
const contextSchema = z.object({
  pagePath,
  pageTitle: str(CONTEXT_LIMITS.pageTitle),
  viewportW: num.min(1).max(10000),
  viewportH: num.min(1).max(10000),
  dpr: num.min(0.5).max(8),
  userAgent: str(CONTEXT_LIMITS.userAgent),
  appVersion: str(CONTEXT_LIMITS.appVersion),
});
const anchorSchema = z.object({
  anchorKey: str(ANCHOR_LIMITS.anchorKey).nullable(),
  selector: str(ANCHOR_LIMITS.selector).nullable(),
  xpath: str(ANCHOR_LIMITS.xpath).nullable(),
  quote: z.object({
    exact: str(ANCHOR_LIMITS.quoteExact), prefix: str(ANCHOR_LIMITS.quoteContext), suffix: str(ANCHOR_LIMITS.quoteContext),
  }).nullable(),
  fingerprint: z.object({
    tag: str(ANCHOR_LIMITS.fingerprint),
    role: str(ANCHOR_LIMITS.fingerprint).nullable(),
    ariaLabel: str(ANCHOR_LIMITS.fingerprint).nullable(),
    index: z.number().int().min(0).max(100000),
  }),
  offset: z.object({ x: num.min(0).max(1), y: num.min(0).max(1) }),
  label: str(ANCHOR_LIMITS.label),
});
const mapSchema = z.object({ lon: num.min(-180).max(180), lat: num.min(-90).max(90), featureId: str(200).nullable() });

function isFeedbackError(e: unknown): e is Error {
  return e instanceof FeedbackInputError || e instanceof FeedbackNotFoundError || e instanceof FeedbackForbiddenError;
}

function text(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === 'string' ? v : '';
}

/** Parses an optional JSON form field. Absent or empty is `null`; malformed or the wrong shape throws. */
function jsonField<T>(form: FormData, key: string, schema: z.ZodType<T>): T | null {
  const raw = form.get(key);
  if (typeof raw !== 'string' || raw === '') return null;
  return schema.parse(JSON.parse(raw));
}

async function deleteScreenshot(key: string | null): Promise<void> {
  if (!key) return;
  try {
    await getImageStorage().delete(key);
  } catch (e) {
    console.error('Could not delete feedback screenshot', key, e);
  }
}

export type SubmitFeedbackResult = { ok: true; id: string } | { ok: false; error: string };

/** Any signed-in member may send feedback. Errors come back as values: the dialog shows them. */
export async function submitFeedbackAction(form: FormData): Promise<SubmitFeedbackResult> {
  const user = await requireUser();
  let parsed;
  try {
    parsed = {
      context: contextSchema.parse(JSON.parse(text(form, 'context'))),
      anchor: jsonField(form, 'anchor', anchorSchema),
      map: jsonField(form, 'map', mapSchema),
    };
  } catch {
    return { ok: false, error: SEND_FAILED };
  }
  const shot = form.get('screenshot');
  const file = shot instanceof File && shot.size > 0 ? shot : null;

  let screenshotKey: string | null = null;
  try {
    // Staff pages show other members' data: no screenshot is stored for them (createFeedback drops it anyway).
    if (file && !isStaffOnlyPath(parsed.context.pagePath)) screenshotKey = await storeFeedbackScreenshot(getImageStorage(), file);
    const row = await createFeedback(await getDb(), {
      reporterUserId: user.id,
      kind: text(form, 'kind') as FeedbackKind,
      body: text(form, 'body'),
      ...parsed,
      screenshotKey,
    });
    // The service may drop the key (e.g. a staff page); never leave an orphaned file behind.
    if (screenshotKey && row.screenshotKey !== screenshotKey) await deleteScreenshot(screenshotKey);
    revalidatePath('/feedback');
    return { ok: true, id: row.id };
  } catch (e) {
    await deleteScreenshot(screenshotKey);
    if (e instanceof FeedbackInputError) return { ok: false, error: e.message };
    console.error('Feedback submit failed', e);
    return { ok: false, error: SEND_FAILED };
  }
}

/** Runs a reporter action on their own item and returns to My feedback; typed errors go back as `?error=`. */
async function runReporter(work: (userId: string, feedbackId: string) => Promise<void>, form: FormData): Promise<void> {
  const user = await requireUser();
  let failure: string | null = null;
  try {
    await work(user.id, text(form, 'feedbackId'));
  } catch (e) {
    if (!isFeedbackError(e)) throw e;
    failure = e.message;
  }
  revalidatePath('/feedback/mine');
  redirect(failure === null ? '/feedback/mine' : withError('/feedback/mine', failure));
}

/** The reporter's own comment. It flags the item "Needs reply" and sends no email. */
export async function commentOnMyFeedbackAction(form: FormData): Promise<void> {
  await runReporter(async (userId, feedbackId) => {
    await addFeedbackComment(await getDb(), {
      feedbackId, authorUserId: userId, body: text(form, 'body'), teamOnly: false, asBoard: false,
    });
  }, form);
}

export async function withdrawFeedbackAction(form: FormData): Promise<void> {
  await runReporter(async (userId, feedbackId) => {
    const { screenshotKey } = await withdrawFeedback(await getDb(), { feedbackId, userId });
    await deleteScreenshot(screenshotKey);
  }, form);
}

type BoardUser = Awaited<ReturnType<typeof requireFeedbackBoard>>;

/**
 * Runs one board action. Non-board users get a 404 before anything else; a private board member is sent to
 * consent first (coming back to the card). The consent redirect and our own redirects are outside the try, so
 * Next's redirect signal is never swallowed. `work` may return a different card to open afterwards.
 */
async function runBoard(
  form: FormData,
  work: (user: BoardUser, feedbackId: string) => Promise<string | void>,
  opts: { redirectOnSuccess?: boolean } = {},
): Promise<void> {
  const feedbackId = text(form, 'feedbackId');
  const user = await requireFeedbackBoard();
  const next = `/feedback?card=${encodeURIComponent(feedbackId)}`;
  await requirePublicMember(user, 'feedback', next);

  let failure: string | null = null;
  let card = feedbackId;
  try {
    card = (await work(user, feedbackId)) ?? feedbackId;
  } catch (e) {
    if (!isFeedbackError(e)) throw e;
    failure = e.message;
  }
  if (failure !== null) redirect(withError(next, failure));
  revalidatePath('/feedback');
  if (opts.redirectOnSuccess === false) return;
  redirect(`/feedback?card=${encodeURIComponent(card)}`);
}

async function statusOf(feedbackId: string): Promise<FeedbackStatus | null> {
  const [r] = await (await getDb()).select({ status: schema.feedback.status }).from(schema.feedback)
    .where(eq(schema.feedback.id, feedbackId));
  return r?.status ?? null;
}

export async function moveFeedbackAction(form: FormData): Promise<void> {
  await runBoard(form, async (user, feedbackId) => {
    const db = await getDb();
    const status = text(form, 'status') as FeedbackStatus;
    const before = await statusOf(feedbackId);
    await moveFeedback(db, { feedbackId, actorUserId: user.id, status, afterId: text(form, 'afterId') || null });
    if (before !== status) await notifyFollowers(db, { feedbackId, actorUserId: user.id, event: 'status' });
  }, { redirectOnSuccess: false }); // a kanban drag: stay on the board rather than opening the card
}

export async function setFeedbackStatusAction(form: FormData): Promise<void> {
  await runBoard(form, async (user, feedbackId) => {
    const db = await getDb();
    const status = text(form, 'status') as FeedbackStatus;
    const before = await statusOf(feedbackId);
    await setFeedbackStatus(db, { feedbackId, actorUserId: user.id, status, reason: text(form, 'reason') });
    if (before !== status) await notifyFollowers(db, { feedbackId, actorUserId: user.id, event: 'status' });
  });
}

/** A board reply: public (emails the followers) or, with `teamOnly=on`, a note only the board sees. */
export async function replyToFeedbackAction(form: FormData): Promise<void> {
  await runBoard(form, async (user, feedbackId) => {
    const db = await getDb();
    const teamOnly = text(form, 'teamOnly') === 'on';
    await addFeedbackComment(db, { feedbackId, authorUserId: user.id, body: text(form, 'body'), teamOnly, asBoard: true });
    if (!teamOnly) await notifyFollowers(db, { feedbackId, actorUserId: user.id, event: 'reply' });
  });
}

/** Opens the kept item afterwards: the merged one is no longer on the board. */
export async function mergeFeedbackAction(form: FormData): Promise<void> {
  await runBoard(form, async (user, feedbackId) => {
    const intoId = text(form, 'intoId');
    await mergeFeedback(await getDb(), { feedbackId, intoId, actorUserId: user.id });
    return intoId;
  });
}

/** Assigns an existing label (`labelId`), or creates one from `name` + `color` and assigns it. */
export async function addFeedbackLabelAction(form: FormData): Promise<void> {
  await runBoard(form, async (user, feedbackId) => {
    const db = await getDb();
    const labelId = text(form, 'labelId')
      || (await createFeedbackLabel(db, { name: text(form, 'name'), color: text(form, 'color') })).id;
    await addFeedbackLabel(db, { feedbackId, labelId, actorUserId: user.id });
  });
}

export async function removeFeedbackLabelAction(form: FormData): Promise<void> {
  await runBoard(form, async (user, feedbackId) => {
    await removeFeedbackLabel(await getDb(), { feedbackId, labelId: text(form, 'labelId'), actorUserId: user.id });
  });
}

export async function addFeedbackLinkAction(form: FormData): Promise<void> {
  await runBoard(form, async (user, feedbackId) => {
    await addFeedbackLink(await getDb(), { feedbackId, url: text(form, 'url'), actorUserId: user.id });
  });
}

export async function clearNeedsReplyAction(form: FormData): Promise<void> {
  await runBoard(form, async (user, feedbackId) => {
    await clearNeedsReply(await getDb(), { feedbackId, actorUserId: user.id });
  });
}
