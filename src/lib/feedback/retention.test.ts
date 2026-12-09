import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import type { FeedbackStatus } from '@/db/schema';
import { LocalImageStorage, type ImageStorage } from '@/lib/images/storage';
import { expireFeedbackScreenshots } from './retention';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2027-06-01T12:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * DAY);

let db: Db;
let storage: LocalImageStorage;
let dir: string;

beforeEach(async () => {
  db = await createDb('pglite://memory');
  dir = await mkdtemp(join(tmpdir(), 'fb-retention-'));
  storage = new LocalImageStorage(dir);
  await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

async function item(id: string, o: { status?: FeedbackStatus; closedAt?: Date | null; mergedIntoId?: string | null; screenshot?: boolean } = {}) {
  const key = o.screenshot === false ? null : `feedback/${id}.webp`;
  if (key) await storage.put(key, Buffer.from('img'), 'image/webp');
  await db.insert(schema.feedback).values({
    id, reporterUserId: 'u1', kind: 'bug', body: 'x', status: o.status ?? 'done',
    pagePath: '/events', pageTitle: 'Events', viewportW: 1000, viewportH: 800, dpr: 1, userAgent: 'ua', appVersion: 'v',
    screenshotKey: key, closedAt: o.closedAt ?? null, mergedIntoId: o.mergedIntoId ?? null,
  });
  return key;
}
const keyOf = async (id: string) => (await db.select().from(schema.feedback).where(eq(schema.feedback.id, id)))[0].screenshotKey;
const activityKinds = async (id: string) =>
  (await db.select().from(schema.feedbackActivity).where(eq(schema.feedbackActivity.feedbackId, id))).map((a) => a.kind);

describe('expireFeedbackScreenshots', () => {
  it('deletes the screenshot of an item done 181 days ago, nulls the key and records activity', async () => {
    const key = await item('old', { status: 'done', closedAt: daysAgo(181) });
    expect(await expireFeedbackScreenshots(db, storage, now)).toBe(1);
    expect(await keyOf('old')).toBeNull();
    expect(await storage.get(key!)).toBeNull();
    expect(await activityKinds('old')).toEqual(['screenshot_expired']);
  });

  it('expires won\'t-do and merged items too', async () => {
    await item('target', { status: 'new', screenshot: false });
    await item('wont', { status: 'wont_do', closedAt: daysAgo(200) });
    await item('merged', { status: 'new', closedAt: daysAgo(200), mergedIntoId: 'target' });
    expect(await expireFeedbackScreenshots(db, storage, now)).toBe(2);
    expect(await keyOf('wont')).toBeNull();
    expect(await keyOf('merged')).toBeNull();
  });

  it('a failed storage delete skips that item (kept for the next run) and the run goes on', async () => {
    const bad = await item('bad', { status: 'done', closedAt: daysAgo(200) });
    await item('good', { status: 'done', closedAt: daysAgo(200) });
    const flaky: ImageStorage = {
      get: (key) => storage.get(key), put: (key, buffer, type) => storage.put(key, buffer, type),
      delete: async (key: string) => {
        if (key === bad) throw new Error('storage down');
        await storage.delete(key);
      },
    };
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await expireFeedbackScreenshots(db, flaky, now)).toBe(1);
    expect(await keyOf('bad')).toBe(bad);
    expect(await activityKinds('bad')).toEqual([]);
    expect(await keyOf('good')).toBeNull();
    expect(log).toHaveBeenCalledWith('Could not expire feedback screenshot', 'bad', expect.any(Error));
    log.mockRestore();
  });

  it('keeps the screenshot of an item closed 179 days ago', async () => {
    const key = await item('recent', { status: 'done', closedAt: daysAgo(179) });
    expect(await expireFeedbackScreenshots(db, storage, now)).toBe(0);
    expect(await keyOf('recent')).toBe(key);
    expect(await storage.get(key!)).not.toBeNull();
  });

  it('keeps the screenshot of an open item', async () => {
    const key = await item('open', { status: 'planned', closedAt: null });
    expect(await expireFeedbackScreenshots(db, storage, now)).toBe(0);
    expect(await keyOf('open')).toBe(key);
  });

  it('keeps the screenshot of an open item that still carries an old closedAt (freed from a merge)', async () => {
    const key = await item('freed', { status: 'new', closedAt: daysAgo(300), mergedIntoId: null });
    expect(await expireFeedbackScreenshots(db, storage, now)).toBe(0);
    expect(await keyOf('freed')).toBe(key);
    expect(await storage.get(key!)).not.toBeNull();
    expect(await activityKinds('freed')).toEqual([]);
  });
});
