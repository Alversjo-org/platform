import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@/db';
import { FeedbackInputError } from './errors';
import { addFeedbackComment, createFeedback, listMyFeedback, type FeedbackContext } from './service';
import {
  addFeedbackLabel, addFeedbackLink, clearNeedsReply, countFeedbackAttention, createFeedbackLabel, getFeedbackBoard, mergeFeedback,
  moveFeedback, removeFeedbackLabel, setFeedbackStatus,
} from './board';

const context: FeedbackContext = {
  pagePath: '/events', pageTitle: 'Events', viewportW: 390, viewportH: 844, dpr: 3,
  userAgent: 'test-agent', appVersion: 'abc123',
};

async function setup() {
  const db = await createDb('pglite://memory');
  await db.insert(schema.user).values([
    { id: 'u1', email: 'u1@example.org', name: 'Reporter' },
    { id: 'u2', email: 'u2@example.org', name: 'Other' },
    { id: 'b', email: 'b@example.org', name: 'Board', isPublicMember: true },
  ]);
  return db;
}
type TestDb = Awaited<ReturnType<typeof setup>>;

const create = (db: TestDb, over: Partial<Parameters<typeof createFeedback>[1]> = {}) =>
  createFeedback(db, { reporterUserId: 'u1', kind: 'bug', body: 'It broke', context, ...over });

const row = async (db: TestDb, id: string) =>
  (await db.select().from(schema.feedback).where(eq(schema.feedback.id, id)))[0];

const followersOf = async (db: TestDb, id: string) =>
  (await db.select().from(schema.feedbackFollower).where(eq(schema.feedbackFollower.feedbackId, id)))
    .map((f) => f.userId).sort();

describe('feedback/board status', () => {
  it("won't do needs a reason; closing sets closedAt and reopening clears it", async () => {
    const db = await setup();
    const f = await create(db);
    await expect(setFeedbackStatus(db, { feedbackId: f.id, actorUserId: 'b', status: 'wont_do' }))
      .rejects.toBeInstanceOf(FeedbackInputError);
    await expect(setFeedbackStatus(db, { feedbackId: f.id, actorUserId: 'b', status: 'wont_do', reason: '   ' }))
      .rejects.toBeInstanceOf(FeedbackInputError);

    const closed = await setFeedbackStatus(db, { feedbackId: f.id, actorUserId: 'b', status: 'wont_do', reason: ' Out of scope ' });
    expect(closed.status).toBe('wont_do');
    expect(closed.wontDoReason).toBe('Out of scope');
    expect(closed.closedAt).toBeInstanceOf(Date);

    const reopened = await setFeedbackStatus(db, { feedbackId: f.id, actorUserId: 'b', status: 'planned' });
    expect(reopened.closedAt).toBeNull();
    expect(reopened.wontDoReason).toBeNull();

    const acts = await db.select().from(schema.feedbackActivity).where(eq(schema.feedbackActivity.feedbackId, f.id));
    expect(acts.filter((a) => a.kind === 'status_changed').map((a) => a.actorUserId)).toEqual(['b', 'b']);
  });

  it('done sets closedAt', async () => {
    const db = await setup();
    const f = await create(db);
    expect((await setFeedbackStatus(db, { feedbackId: f.id, actorUserId: 'b', status: 'done' })).closedAt).toBeInstanceOf(Date);
  });
});

describe('feedback/board move', () => {
  it('orders cards in a column by afterId and refuses wont_do', async () => {
    const db = await setup();
    const a = await create(db, { body: 'a' });
    const b = await create(db, { body: 'b' });
    const c = await create(db, { body: 'c' });
    await moveFeedback(db, { feedbackId: c.id, actorUserId: 'b', status: 'new', afterId: null });
    await moveFeedback(db, { feedbackId: a.id, actorUserId: 'b', status: 'new', afterId: b.id });
    let board = await getFeedbackBoard(db, {});
    expect(board.cards.map((x) => x.bodyPreview)).toEqual(['c', 'b', 'a']);

    await moveFeedback(db, { feedbackId: b.id, actorUserId: 'b', status: 'doing', afterId: null });
    board = await getFeedbackBoard(db, {});
    expect(board.cards.find((x) => x.id === b.id)?.status).toBe('doing');

    await expect(moveFeedback(db, { feedbackId: a.id, actorUserId: 'b', status: 'wont_do', afterId: null }))
      .rejects.toBeInstanceOf(FeedbackInputError);
  });
});

describe('feedback/board merge', () => {
  it('refuses merging into itself or into an item that is itself merged', async () => {
    const db = await setup();
    const a = await create(db);
    const b = await create(db);
    const c = await create(db);
    await expect(mergeFeedback(db, { feedbackId: a.id, intoId: a.id, actorUserId: 'b' })).rejects.toBeInstanceOf(FeedbackInputError);
    await mergeFeedback(db, { feedbackId: b.id, intoId: c.id, actorUserId: 'b' });
    await expect(mergeFeedback(db, { feedbackId: a.id, intoId: b.id, actorUserId: 'b' })).rejects.toBeInstanceOf(FeedbackInputError);
  });

  it('copies followers, hides the merged item from the board and mirrors the kept status', async () => {
    const db = await setup();
    const kept = await create(db, { body: 'kept' });
    const dupe = await create(db, { reporterUserId: 'u2', body: 'dupe' });
    await setFeedbackStatus(db, { feedbackId: kept.id, actorUserId: 'b', status: 'planned' });
    await mergeFeedback(db, { feedbackId: dupe.id, intoId: kept.id, actorUserId: 'b' });

    expect(await followersOf(db, kept.id)).toEqual(['u1', 'u2']);
    const d = await row(db, dupe.id);
    expect(d.mergedIntoId).toBe(kept.id);
    expect(d.closedAt).toBeInstanceOf(Date);

    const board = await getFeedbackBoard(db, {});
    expect(board.cards.map((x) => x.id)).toEqual([kept.id]);

    const [mine] = await listMyFeedback(db, 'u2');
    expect(mine.merged).toBe(true);
    expect(mine.effectiveStatus).toBe('planned');

    const acts = await db.select().from(schema.feedbackActivity).where(eq(schema.feedbackActivity.kind, 'merged'));
    expect(acts.map((a) => a.feedbackId).sort()).toEqual([kept.id, dupe.id].sort());
  });

  it('re-points items already merged into the merged item (no chains)', async () => {
    const db = await setup();
    const x = await create(db, { body: 'x' });
    const y = await create(db, { body: 'y' });
    const z = await create(db, { reporterUserId: 'u2', body: 'z' });
    await mergeFeedback(db, { feedbackId: z.id, intoId: x.id, actorUserId: 'b' });
    await mergeFeedback(db, { feedbackId: x.id, intoId: y.id, actorUserId: 'b' });
    expect((await row(db, z.id)).mergedIntoId).toBe(y.id);
    expect(await followersOf(db, y.id)).toEqual(['u1', 'u2']);
  });

  it('a merged reporter sees only the kept item\'s board replies written from the merge on', async () => {
    const db = await setup();
    const tick = () => new Promise((r) => setTimeout(r, 8));
    const kept = await create(db, { body: 'kept' });
    const dupe = await create(db, { reporterUserId: 'u2', body: 'dupe' });
    await addFeedbackComment(db, { feedbackId: kept.id, authorUserId: 'b', body: 'reply to the kept reporter', teamOnly: false, asBoard: true });
    await tick();
    await mergeFeedback(db, { feedbackId: dupe.id, intoId: kept.id, actorUserId: 'b' });
    await tick();
    await addFeedbackComment(db, { feedbackId: kept.id, authorUserId: 'b', body: 'reply to everyone', teamOnly: false, asBoard: true });

    expect((await row(db, dupe.id)).mergedAt).toBeInstanceOf(Date);
    const [mine] = await listMyFeedback(db, 'u2');
    expect(mine.replies.map((c) => c.body)).toEqual(['reply to everyone']);
  });

  it('an item re-pointed by a later merge counts from that later merge', async () => {
    const db = await setup();
    const tick = () => new Promise((r) => setTimeout(r, 8));
    const x = await create(db, { body: 'x' });
    const y = await create(db, { body: 'y' });
    const z = await create(db, { reporterUserId: 'u2', body: 'z' });
    await mergeFeedback(db, { feedbackId: z.id, intoId: x.id, actorUserId: 'b' });
    await tick();
    await addFeedbackComment(db, { feedbackId: y.id, authorUserId: 'b', body: 'reply to y before z joined', teamOnly: false, asBoard: true });
    await tick();
    await mergeFeedback(db, { feedbackId: x.id, intoId: y.id, actorUserId: 'b' });
    await tick();
    await addFeedbackComment(db, { feedbackId: y.id, authorUserId: 'b', body: 'reply after', teamOnly: false, asBoard: true });

    const [mine] = await listMyFeedback(db, 'u2');
    expect(mine.replies.map((c) => c.body)).toEqual(['reply after']);
  });

  it('status on the kept item reaches merged items, which survive the kept reporter leaving', async () => {
    const db = await setup();
    const kept = await create(db, { reporterUserId: 'u2', body: 'kept' });
    const dupe = await create(db, { body: 'dupe' });
    await mergeFeedback(db, { feedbackId: dupe.id, intoId: kept.id, actorUserId: 'b' });
    await setFeedbackStatus(db, { feedbackId: kept.id, actorUserId: 'b', status: 'doing' });
    expect((await row(db, dupe.id)).status).toBe('doing');

    await db.delete(schema.user).where(eq(schema.user.id, 'u2'));
    const d = await row(db, dupe.id);
    expect(d.mergedIntoId).toBeNull();
    expect(d.status).toBe('doing');
    expect((await getFeedbackBoard(db, {})).cards.map((c) => c.id)).toEqual([dupe.id]);
  });
});

describe('feedback/board attention', () => {
  it('counts new items and items needing a reply once each', async () => {
    const db = await setup();
    await create(db);
    const planned = await create(db);
    const both = await create(db);
    await setFeedbackStatus(db, { feedbackId: planned.id, actorUserId: 'b', status: 'planned' });
    await db.update(schema.feedback).set({ needsReply: true }).where(eq(schema.feedback.id, planned.id));
    await db.update(schema.feedback).set({ needsReply: true }).where(eq(schema.feedback.id, both.id));
    await create(db, { body: 'merged away' }).then((m) =>
      mergeFeedback(db, { feedbackId: m.id, intoId: planned.id, actorUserId: 'b' }));
    expect(await countFeedbackAttention(db)).toBe(3);
  });
});

describe('feedback/board labels, links and filters', () => {
  it('rejects links that are not https', async () => {
    const db = await setup();
    const f = await create(db);
    await expect(addFeedbackLink(db, { feedbackId: f.id, url: 'javascript:alert(1)', actorUserId: 'b' }))
      .rejects.toBeInstanceOf(FeedbackInputError);
    await expect(addFeedbackLink(db, { feedbackId: f.id, url: 'http://x', actorUserId: 'b' }))
      .rejects.toBeInstanceOf(FeedbackInputError);
    await expect(addFeedbackLink(db, { feedbackId: f.id, url: 'not a url', actorUserId: 'b' }))
      .rejects.toBeInstanceOf(FeedbackInputError);
    const link = await addFeedbackLink(db, { feedbackId: f.id, url: 'https://github.com/x/y/pull/1', actorUserId: 'b' });
    expect(link.addedByUserId).toBe('b');
  });

  it('labels cards and filters the board', async () => {
    const db = await setup();
    const a = await create(db, { body: 'x'.repeat(200) });
    const b = await create(db, { reporterUserId: 'u2', kind: 'idea', screenshotKey: 'feedback/s.webp', context: { ...context, pagePath: '/map' } });
    const label = await createFeedbackLabel(db, { name: ' Map ', color: '#00aa00' });
    expect(label.name).toBe('Map');
    await expect(createFeedbackLabel(db, { name: 'x', color: 'red' })).rejects.toBeInstanceOf(FeedbackInputError);
    await addFeedbackLabel(db, { feedbackId: b.id, labelId: label.id, actorUserId: 'b' });

    const all = await getFeedbackBoard(db, {});
    const cardA = all.cards.find((c) => c.id === a.id)!;
    expect(cardA.bodyPreview).toHaveLength(140);
    expect(cardA.reporterName).toBe('Reporter');
    expect(all.cards.find((c) => c.id === b.id)!.labels).toEqual([{ id: label.id, name: 'Map', color: '#00aa00' }]);
    expect(all.labels.map((l) => l.id)).toEqual([label.id]);

    const ids = async (fl: Parameters<typeof getFeedbackBoard>[1]) => (await getFeedbackBoard(db, fl)).cards.map((c) => c.id);
    expect(await ids({ kind: 'idea' })).toEqual([b.id]);
    expect(await ids({ labelId: label.id })).toEqual([b.id]);
    expect(await ids({ pagePath: '/map' })).toEqual([b.id]);
    expect(await ids({ hasScreenshot: true })).toEqual([b.id]);
    expect(await ids({ hasScreenshot: false })).toEqual([a.id]);
    expect(await ids({ reporterId: 'u1' })).toEqual([a.id]);

    await removeFeedbackLabel(db, { feedbackId: b.id, labelId: label.id, actorUserId: 'b' });
    expect(await ids({ labelId: label.id })).toEqual([]);
  });

  it("puts won't do items in their own list", async () => {
    const db = await setup();
    const f = await create(db);
    await setFeedbackStatus(db, { feedbackId: f.id, actorUserId: 'b', status: 'wont_do', reason: 'No' });
    const board = await getFeedbackBoard(db, {});
    expect(board.cards).toEqual([]);
    expect(board.wontDo.map((c) => c.id)).toEqual([f.id]);
  });
});

describe('feedback/board clearNeedsReply', () => {
  it('clears the flag and rejects an unknown item', async () => {
    const db = await setup();
    const f = await create(db);
    await db.update(schema.feedback).set({ needsReply: true }).where(eq(schema.feedback.id, f.id));
    await clearNeedsReply(db, { feedbackId: f.id, actorUserId: 'b' });
    expect((await row(db, f.id)).needsReply).toBe(false);
    await expect(clearNeedsReply(db, { feedbackId: 'nope', actorUserId: 'b' })).rejects.toThrow();
  });
});
