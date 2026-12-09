import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@/db';
import type { FeedbackAnchor } from '@/db/schema';
import { FeedbackForbiddenError, FeedbackInputError, FeedbackNotFoundError } from './errors';
import {
  addFeedbackComment, canSeeFeedback, createFeedback, getFeedbackForBoard, listMyFeedback, withdrawFeedback,
  type FeedbackContext,
} from './service';

const context: FeedbackContext = {
  pagePath: '/events', pageTitle: 'Events', viewportW: 390, viewportH: 844, dpr: 3,
  userAgent: 'test-agent', appVersion: 'abc123',
};

const anchor: FeedbackAnchor = {
  anchorKey: 'signup', selector: '#signup', xpath: null, quote: null,
  fingerprint: { tag: 'button', role: null, ariaLabel: null, index: 0 },
  offset: { x: 0.5, y: 0.5 }, label: 'button "Sign up"',
};

async function setup() {
  const db = await createDb('pglite://memory');
  await db.insert(schema.user).values([
    { id: 'u1', email: 'u1@example.org', name: 'Reporter' },
    { id: 'u2', email: 'u2@example.org', name: 'Other' },
    { id: 'u3', email: 'u3@example.org', name: 'Board', isPublicMember: true },
    { id: 'u4', email: 'u4@example.org', name: 'Private Board', isPublicMember: false },
  ]);
  await db.insert(schema.mapFeature).values({
    id: 'f1', kind: 'building', geometry: { type: 'Point', coordinates: [14, 59] },
  });
  return db;
}
type TestDb = Awaited<ReturnType<typeof setup>>;

const create = (db: TestDb, over: Partial<Parameters<typeof createFeedback>[1]> = {}) =>
  createFeedback(db, { reporterUserId: 'u1', kind: 'bug', body: 'It broke', context, ...over });

const row = async (db: TestDb, id: string) =>
  (await db.select().from(schema.feedback).where(eq(schema.feedback.id, id)))[0];

const tick = () => new Promise((r) => setTimeout(r, 8));

describe('feedback/service create', () => {
  it('refuses a page path that is not a same-site absolute path', async () => {
    const db = await setup();
    for (const pagePath of ['members/x', '//members', '/\\members', '', 'https://evil.example/members']) {
      await expect(create(db, { context: { ...context, pagePath }, anchor, screenshotKey: 'feedback/a.webp' }), pagePath)
        .rejects.toBeInstanceOf(FeedbackInputError);
    }
    expect(await db.select().from(schema.feedback)).toEqual([]);
  });

  it('stores a non-ASCII path decoded, whichever form was sent', async () => {
    const db = await setup();
    expect((await create(db, { context: { ...context, pagePath: '/events/alversj%C3%B6-fest' } })).pagePath).toBe('/events/alversjö-fest');
    expect((await create(db, { context: { ...context, pagePath: '/events/alversjö-fest' } })).pagePath).toBe('/events/alversjö-fest');
  });

  it('an encoded staff path is still a staff path', async () => {
    const db = await setup();
    const f = await create(db, { context: { ...context, pagePath: '/%6Dembers/x' }, anchor, screenshotKey: 'feedback/a.webp' });
    expect(f.pagePath).toBe('/members/x');
    expect([f.anchor, f.screenshotKey]).toEqual([null, null]);
  });

  it('trims the body, strips query and hash, follows and records created', async () => {
    const db = await setup();
    const f = await create(db, { body: '  hello  ', context: { ...context, pagePath: '/events/x?a=1#x' } });
    expect(f.body).toBe('hello');
    expect(f.pagePath).toBe('/events/x');
    expect(f.status).toBe('new');
    const followers = await db.select().from(schema.feedbackFollower).where(eq(schema.feedbackFollower.feedbackId, f.id));
    expect(followers.map((x) => x.userId)).toEqual(['u1']);
    const acts = await db.select().from(schema.feedbackActivity).where(eq(schema.feedbackActivity.feedbackId, f.id));
    expect(acts.map((a) => [a.kind, a.actorUserId])).toEqual([['created', 'u1']]);
  });

  it('rejects empty and over-long bodies and unknown kinds', async () => {
    const db = await setup();
    await expect(create(db, { body: '  \n ' })).rejects.toBeInstanceOf(FeedbackInputError);
    await expect(create(db, { body: 'x'.repeat(5001) })).rejects.toBeInstanceOf(FeedbackInputError);
    await expect(create(db, { body: 'x'.repeat(5000) })).resolves.toBeTruthy();
    // @ts-expect-error unknown kind on purpose
    await expect(create(db, { kind: 'wish' })).rejects.toBeInstanceOf(FeedbackInputError);
  });

  it('cuts client context strings to size', async () => {
    const db = await setup();
    const f = await create(db, {
      context: { ...context, pageTitle: 't'.repeat(400), userAgent: 'u'.repeat(600), appVersion: 'v'.repeat(100) },
    });
    expect([f.pageTitle.length, f.userAgent.length, f.appVersion.length]).toEqual([300, 500, 64]);
  });

  it('ranks new items last in the New column', async () => {
    const db = await setup();
    const a = await create(db);
    const b = await create(db);
    expect(b.rank).toBeGreaterThan(a.rank);
  });

  it('stores anchor, map and screenshot on ordinary pages', async () => {
    const db = await setup();
    const f = await create(db, {
      context: { ...context, pagePath: '/map' }, anchor, screenshotKey: 'feedback/a.webp',
      map: { lon: 14.1, lat: 59.2, featureId: 'f1' },
    });
    expect(f.anchor).toEqual(anchor);
    expect([f.mapLon, f.mapLat, f.mapFeatureId, f.screenshotKey]).toEqual([14.1, 59.2, 'f1', 'feedback/a.webp']);
  });

  it('gives the board the name of the map feature a pin is on (null without one or for an unnamed feature)', async () => {
    const db = await setup();
    await db.insert(schema.mapFeature).values({ id: 'well', kind: 'building', name: 'The Well', geometry: { type: 'Point', coordinates: [14, 59] } });
    const named = await create(db, { context: { ...context, pagePath: '/map' }, map: { lon: 14.1, lat: 59.2, featureId: 'well' } });
    const unnamed = await create(db, { context: { ...context, pagePath: '/map' }, map: { lon: 14.1, lat: 59.2, featureId: 'f1' } });
    const none = await create(db);
    expect((await getFeedbackForBoard(db, named.id))!.mapFeatureName).toBe('The Well');
    expect((await getFeedbackForBoard(db, unnamed.id))!.mapFeatureName).toBeNull();
    expect((await getFeedbackForBoard(db, none.id))!.mapFeatureName).toBeNull();
  });

  it('drops anchor, map and screenshot on staff-only pages', async () => {
    const db = await setup();
    const f = await create(db, {
      context: { ...context, pagePath: '/members/x' }, anchor, screenshotKey: 'feedback/a.webp',
      map: { lon: 14.1, lat: 59.2, featureId: 'f1' },
    });
    const r = await row(db, f.id);
    expect([r.anchor, r.mapLon, r.mapLat, r.mapFeatureId, r.screenshotKey]).toEqual([null, null, null, null, null]);
  });
});

describe('feedback/service visibility', () => {
  it('only the reporter sees their item; the board sees everything', async () => {
    const db = await setup();
    const f = await create(db);
    expect(await listMyFeedback(db, 'u2')).toEqual([]);
    expect((await listMyFeedback(db, 'u1')).map((x) => x.id)).toEqual([f.id]);
    expect(await canSeeFeedback(db, { feedbackId: f.id, userId: 'u2', isBoard: false })).toBe(false);
    expect(await canSeeFeedback(db, { feedbackId: f.id, userId: 'u1', isBoard: false })).toBe(true);
    expect(await canSeeFeedback(db, { feedbackId: f.id, userId: 'u3', isBoard: true })).toBe(true);
    expect(await canSeeFeedback(db, { feedbackId: 'nope', userId: 'u3', isBoard: true })).toBe(false);
  });

  it('lists newest first with pin and screenshot flags', async () => {
    const db = await setup();
    const a = await create(db, { anchor });
    await tick();
    const b = await create(db, { screenshotKey: 'feedback/b.webp' });
    const mine = await listMyFeedback(db, 'u1');
    expect(mine.map((x) => x.id)).toEqual([b.id, a.id]);
    expect(mine.map((x) => [x.hasPin, x.hasScreenshot])).toEqual([[false, true], [true, false]]);
    expect(mine.map((x) => x.pinLabel)).toEqual([null, 'button "Sign up"']);
    expect(mine[0]).toMatchObject({ merged: false, effectiveStatus: 'new' });
  });
});

describe('feedback/service comments', () => {
  it('reporter comments flag needsReply; board replies clear it unless team only', async () => {
    const db = await setup();
    const f = await create(db);
    await addFeedbackComment(db, { feedbackId: f.id, authorUserId: 'u1', body: ' more info ', teamOnly: true, asBoard: false });
    const first = await row(db, f.id);
    expect(first.needsReply).toBe(true);
    const own = (await db.select().from(schema.feedbackComment).where(eq(schema.feedbackComment.feedbackId, f.id)))[0];
    expect(own.teamOnly).toBe(false);
    expect(own.body).toBe('more info');

    await tick();
    await addFeedbackComment(db, { feedbackId: f.id, authorUserId: 'u3', body: 'internal note', teamOnly: true, asBoard: true });
    expect((await row(db, f.id)).needsReply).toBe(true);

    await tick();
    await addFeedbackComment(db, { feedbackId: f.id, authorUserId: 'u3', body: 'thanks, on it', teamOnly: false, asBoard: true });
    expect((await row(db, f.id)).needsReply).toBe(false);

    const [mine] = await listMyFeedback(db, 'u1');
    expect(mine.replies.map((c) => [c.body, c.fromTeam, c.authorName])).toEqual([
      ['more info', false, 'Reporter'],
      ['thanks, on it', true, 'Board'],
    ]);
    expect(JSON.stringify(mine)).not.toContain('internal note');
    expect(JSON.stringify(mine)).not.toContain('@example.org');

    const acts = await db.select().from(schema.feedbackActivity).where(eq(schema.feedbackActivity.feedbackId, f.id));
    expect(acts.filter((a) => a.kind === 'commented')).toHaveLength(3);
  });

  it('a private board replier is "A member" to the reporter', async () => {
    const db = await setup();
    const f = await create(db);
    await addFeedbackComment(db, { feedbackId: f.id, authorUserId: 'u4', body: 'looking', teamOnly: false, asBoard: true });
    const [mine] = await listMyFeedback(db, 'u1');
    expect(mine.replies.map((c) => [c.body, c.authorName])).toEqual([['looking', 'A member']]);
    expect(JSON.stringify(mine)).not.toContain('Private Board');
    // The board still sees who replied.
    expect((await getFeedbackForBoard(db, f.id))!.comments[0].authorName).toBe('Private Board');
  });

  it('rejects empty comments', async () => {
    const db = await setup();
    const f = await create(db);
    await expect(addFeedbackComment(db, { feedbackId: f.id, authorUserId: 'u1', body: '  ', teamOnly: false, asBoard: false }))
      .rejects.toBeInstanceOf(FeedbackInputError);
  });

  it('another member cannot comment on someone else\'s item', async () => {
    const db = await setup();
    const f = await create(db);
    await expect(addFeedbackComment(db, { feedbackId: f.id, authorUserId: 'u2', body: 'hi', teamOnly: false, asBoard: false }))
      .rejects.toBeInstanceOf(FeedbackNotFoundError);
    await expect(addFeedbackComment(db, { feedbackId: 'nope', authorUserId: 'u3', body: 'hi', teamOnly: false, asBoard: true }))
      .rejects.toBeInstanceOf(FeedbackNotFoundError);
  });
});

describe('feedback/service merged items in My feedback', () => {
  it('mirror the kept item\'s status and board replies, never its body or reporter', async () => {
    const db = await setup();
    const kept = await createFeedback(db, { reporterUserId: 'u2', kind: 'bug', body: 'kept secret text', context, screenshotKey: 'feedback/k.webp' });
    const dup = await create(db, { body: 'my duplicate' });
    await addFeedbackComment(db, { feedbackId: kept.id, authorUserId: 'u2', body: 'kept reporter comment', teamOnly: false, asBoard: false });
    await tick();
    await addFeedbackComment(db, { feedbackId: kept.id, authorUserId: 'u3', body: 'team only on kept', teamOnly: true, asBoard: true });
    await tick();
    await addFeedbackComment(db, { feedbackId: kept.id, authorUserId: 'u3', body: 'fixed soon', teamOnly: false, asBoard: true });
    await db.update(schema.feedback).set({ mergedIntoId: kept.id }).where(eq(schema.feedback.id, dup.id));
    await db.update(schema.feedback).set({ status: 'doing' }).where(eq(schema.feedback.id, kept.id));

    const [mine] = await listMyFeedback(db, 'u1');
    expect(mine).toMatchObject({ id: dup.id, body: 'my duplicate', merged: true, status: 'new', effectiveStatus: 'doing', hasScreenshot: false });
    expect(mine.replies.map((c) => [c.body, c.fromTeam])).toEqual([['fixed soon', true]]);
    const json = JSON.stringify(mine);
    for (const leak of ['kept secret text', 'kept reporter comment', 'team only on kept', 'Other', 'feedback/k.webp']) {
      expect(json).not.toContain(leak);
    }
  });
});

describe('feedback/service comments on merged items', () => {
  async function merged() {
    const db = await setup();
    const kept = await createFeedback(db, { reporterUserId: 'u2', kind: 'bug', body: 'kept', context });
    const dup = await create(db, { body: 'dup' });
    await addFeedbackComment(db, { feedbackId: dup.id, authorUserId: 'u1', body: 'before merge', teamOnly: false, asBoard: false });
    await tick();
    await addFeedbackComment(db, { feedbackId: dup.id, authorUserId: 'u3', body: 'board on dup', teamOnly: false, asBoard: true });
    await tick();
    await db.update(schema.feedback).set({ mergedIntoId: kept.id }).where(eq(schema.feedback.id, dup.id));
    await addFeedbackComment(db, { feedbackId: kept.id, authorUserId: 'u3', body: 'board on kept', teamOnly: false, asBoard: true });
    await tick();
    return { db, kept, dup };
  }

  it('keep the item\'s own pre-merge conversation alongside the kept item\'s board replies', async () => {
    const { db } = await merged();
    const [mine] = await listMyFeedback(db, 'u1');
    expect(mine.replies.map((c) => [c.body, c.fromTeam])).toEqual([
      ['before merge', false], ['board on dup', true], ['board on kept', true],
    ]);
  });

  it('a reporter comment stays on their item and flags the kept item', async () => {
    const { db, kept, dup } = await merged();
    expect((await row(db, kept.id)).needsReply).toBe(false);
    const c = await addFeedbackComment(db, { feedbackId: dup.id, authorUserId: 'u1', body: 'still broken', teamOnly: false, asBoard: false });
    expect(c.feedbackId).toBe(dup.id);
    expect((await row(db, kept.id)).needsReply).toBe(true);
    const [mine] = await listMyFeedback(db, 'u1');
    expect(mine.replies.at(-1)!.body).toBe('still broken');

    // The kept item's reporter never sees the merged reporter's comments.
    const keptMine = JSON.stringify(await listMyFeedback(db, 'u2'));
    for (const leak of ['still broken', 'before merge', 'board on dup', 'Reporter']) expect(keptMine).not.toContain(leak);

    // The board sees them on the kept item, with their source.
    const d = (await getFeedbackForBoard(db, kept.id))!;
    expect(d.mergedComments.map((m) => [m.feedbackId, m.body, m.authorName])).toEqual([
      [dup.id, 'before merge', 'Reporter'], [dup.id, 'board on dup', 'Board'], [dup.id, 'still broken', 'Reporter'],
    ]);
    expect(d.comments.map((m) => m.body)).toEqual(['board on kept']);
  });
});

describe('feedback/service board detail', () => {
  it('returns the item with names, all comments, followers, labels, links, activity and merged-in ids', async () => {
    const db = await setup();
    const f = await create(db);
    const dup = await createFeedback(db, { reporterUserId: 'u2', kind: 'idea', body: 'same', context });
    await db.update(schema.feedback).set({ mergedIntoId: f.id }).where(eq(schema.feedback.id, dup.id));
    await db.insert(schema.feedbackFollower).values({ feedbackId: f.id, userId: 'u2' });
    await db.insert(schema.feedbackLabel).values({ id: 'l1', name: 'UI', color: 'blue' });
    await db.insert(schema.feedbackLabelAssignment).values({ feedbackId: f.id, labelId: 'l1' });
    await db.insert(schema.feedbackLink).values({ id: 'k1', feedbackId: f.id, url: 'https://github.com/x/y/pull/1', addedByUserId: 'u3' });
    await addFeedbackComment(db, { feedbackId: f.id, authorUserId: 'u3', body: 'internal', teamOnly: true, asBoard: true });

    const d = await getFeedbackForBoard(db, f.id);
    expect(d).not.toBeNull();
    expect(d!.feedback.id).toBe(f.id);
    expect(d!.reporterName).toBe('Reporter'); // private member, still named to the board
    expect(d!.comments.map((c) => [c.body, c.teamOnly, c.authorName])).toEqual([['internal', true, 'Board']]);
    expect(d!.followerCount).toBe(2);
    expect(d!.labels.map((l) => l.name)).toEqual(['UI']);
    expect(d!.links.map((l) => l.url)).toEqual(['https://github.com/x/y/pull/1']);
    expect(d!.activity.map((a) => a.kind).sort()).toEqual(['commented', 'created']);
    expect(d!.mergedIds).toEqual([dup.id]);
    expect(JSON.stringify(d)).not.toContain('@example.org');
    expect(await getFeedbackForBoard(db, 'nope')).toBeNull();
  });
});

describe('feedback/service withdraw', () => {
  it('the reporter can withdraw while new and gets the screenshot key back', async () => {
    const db = await setup();
    const f = await create(db, { screenshotKey: 'feedback/s.webp' });
    expect(await withdrawFeedback(db, { feedbackId: f.id, userId: 'u1' })).toEqual({ screenshotKey: 'feedback/s.webp' });
    expect(await row(db, f.id)).toBeUndefined();
  });

  it('is forbidden once planned and not found for others', async () => {
    const db = await setup();
    const f = await create(db);
    await expect(withdrawFeedback(db, { feedbackId: f.id, userId: 'u2' })).rejects.toBeInstanceOf(FeedbackNotFoundError);
    await db.update(schema.feedback).set({ status: 'planned' }).where(eq(schema.feedback.id, f.id));
    await expect(withdrawFeedback(db, { feedbackId: f.id, userId: 'u1' })).rejects.toBeInstanceOf(FeedbackForbiddenError);
    expect(await row(db, f.id)).toBeDefined();
  });

  it('is forbidden once merged into another item', async () => {
    const db = await setup();
    const kept = await create(db);
    const f = await create(db);
    await db.update(schema.feedback).set({ mergedIntoId: kept.id }).where(eq(schema.feedback.id, f.id));
    await expect(withdrawFeedback(db, { feedbackId: f.id, userId: 'u1' })).rejects.toBeInstanceOf(FeedbackForbiddenError);
    expect(await row(db, f.id)).toBeDefined();
  });
});
