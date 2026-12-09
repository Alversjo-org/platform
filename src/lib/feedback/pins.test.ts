import { describe, expect, it } from 'vitest';
import { createDb, schema } from '@/db';
import type { FeedbackAnchor } from '@/db/schema';
import { cleanPinPath, listPinsForPage, PIN_PREVIEW_MAX } from './pins';
import { createFeedback } from './service';

const anchor: FeedbackAnchor = {
  anchorKey: 'event-sauna', selector: '#signup', xpath: null, quote: { exact: 'Sign up', prefix: '', suffix: '' },
  fingerprint: { tag: 'button', role: null, ariaLabel: null, index: 0 },
  offset: { x: 0.5, y: 0.5 }, label: 'button "Sign up"',
};

async function setup() {
  const db = await createDb('pglite://memory');
  await db.insert(schema.user).values([
    { id: 'u1', email: 'u1@example.org', name: 'Reporter' },
    { id: 'u2', email: 'u2@example.org', name: 'Other' },
    { id: 'b1', email: 'b1@example.org', name: 'Board' },
  ]);
  return db;
}
type TestDb = Awaited<ReturnType<typeof setup>>;

let n = 0;
async function make(db: TestDb, over: Partial<typeof schema.feedback.$inferInsert> = {}) {
  const id = `p${++n}`;
  await db.insert(schema.feedback).values({
    id, reporterUserId: 'u1', kind: 'bug', body: 'The button is cut off', pagePath: '/events/sauna', pageTitle: 'Sauna',
    viewportW: 390, viewportH: 844, dpr: 2, userAgent: 'ua', appVersion: 'v', anchor,
    createdAt: new Date(Date.UTC(2026, 11, 1, 0, 0, n)), ...over,
  });
  return id;
}

const ids = (pins: { id: string }[]) => pins.map((p) => p.id);

describe('listPinsForPage', () => {
  it('a member sees their own open pins on the page, oldest first, and nothing else', async () => {
    const db = await setup();
    const own = await make(db);
    const planned = await make(db, { status: 'planned' });
    await make(db, { reporterUserId: 'u2' });
    await make(db, { status: 'done' });
    await make(db, { status: 'wont_do', wontDoReason: 'no' });
    await make(db, { mergedIntoId: own });
    await make(db, { pagePath: '/events/other' });
    await make(db, { anchor: null });

    const pins = await listPinsForPage(db, { pagePath: '/events/sauna', userId: 'u1', isBoard: false, all: false });
    expect(ids(pins)).toEqual([own, planned]);
  });

  it('ignores `all` for a member', async () => {
    const db = await setup();
    const own = await make(db);
    await make(db, { reporterUserId: 'u2' });
    const pins = await listPinsForPage(db, { pagePath: '/events/sauna', userId: 'u1', isBoard: false, all: true });
    expect(ids(pins)).toEqual([own]);
  });

  it('a board user sees their own pins without `all` and everyone\'s open pins with it', async () => {
    const db = await setup();
    const theirs = await make(db);
    const mine = await make(db, { reporterUserId: 'b1' });
    await make(db, { status: 'done' });
    expect(ids(await listPinsForPage(db, { pagePath: '/events/sauna', userId: 'b1', isBoard: true, all: false }))).toEqual([mine]);
    expect(ids(await listPinsForPage(db, { pagePath: '/events/sauna', userId: 'b1', isBoard: true, all: true }))).toEqual([theirs, mine]);
  });

  it('a board user also gets the focused item, even closed or merged; a member does not get someone else\'s', async () => {
    const db = await setup();
    const kept = await make(db);
    const merged = await make(db, { reporterUserId: 'u2', mergedIntoId: kept });
    const done = await make(db, { reporterUserId: 'u2', status: 'done' });
    const board = (focusId: string) => listPinsForPage(db, { pagePath: '/events/sauna', userId: 'b1', isBoard: true, all: false, focusId });
    expect(ids(await board(merged))).toEqual([merged]);
    expect(ids(await board(done))).toEqual([done]);
    expect(ids(await listPinsForPage(db, { pagePath: '/events/sauna', userId: 'u1', isBoard: false, all: false, focusId: done }))).toEqual([kept]);
  });

  it('returns only the PagePin fields, with a short preview and the count of replies from others', async () => {
    const db = await setup();
    const id = await make(db, { body: `  ${'word '.repeat(60)}\n\nmore`, mapLon: 14.1, mapLat: 59.2, status: 'doing' });
    await db.insert(schema.feedbackComment).values([
      { id: 'c1', feedbackId: id, authorUserId: 'b1', body: 'On it' },
      { id: 'c2', feedbackId: id, authorUserId: 'b1', body: 'internal', teamOnly: true },
      { id: 'c3', feedbackId: id, authorUserId: 'u1', body: 'Thanks' },
    ]);
    const [pin] = await listPinsForPage(db, { pagePath: '/events/sauna', userId: 'u1', isBoard: false, all: false });
    expect(Object.keys(pin).sort()).toEqual(['anchor', 'bodyPreview', 'id', 'map', 'replies', 'status']);
    expect(pin.bodyPreview.length).toBeLessThanOrEqual(PIN_PREVIEW_MAX);
    expect(pin.bodyPreview.startsWith('word word')).toBe(true);
    expect(pin.bodyPreview.endsWith('…')).toBe(true);
    expect(pin).toMatchObject({ id, anchor, status: 'doing', replies: 1, map: { lon: 14.1, lat: 59.2, featureId: null } });
  });

  it('keeps a map-only pin and gives map null without coordinates', async () => {
    const db = await setup();
    const mapOnly = await make(db, { anchor: null, mapLon: 14, mapLat: 59 });
    const plain = await make(db);
    const pins = await listPinsForPage(db, { pagePath: '/events/sauna', userId: 'u1', isBoard: false, all: false });
    expect(ids(pins)).toEqual([mapOnly, plain]);
    expect(pins[1].map).toBeNull();
  });

  it('never returns anything on a staff-only page', async () => {
    const db = await setup();
    const id = await make(db, { pagePath: '/members', reporterUserId: 'b1' });
    expect(await listPinsForPage(db, { pagePath: '/members', userId: 'b1', isBoard: true, all: true, focusId: id })).toEqual([]);
  });
});

describe('cleanPinPath', () => {
  it('accepts same-site paths and drops the query and hash', () => {
    expect(cleanPinPath('/events/x?feedback=1#top')).toBe('/events/x');
    expect(cleanPinPath('/')).toBe('/');
  });

  it('turns the encoded and the decoded form of a non-ASCII path into the stored form', () => {
    expect(cleanPinPath('/events/alversj%C3%B6-fest')).toBe('/events/alversjö-fest');
    expect(cleanPinPath('/events/alversjö-fest')).toBe('/events/alversjö-fest');
  });

  it('rejects anything else', () => {
    for (const bad of [null, '', 'events', '//evil.example', '/\\evil', 'https://x.org/', '/' + 'a'.repeat(500)]) {
      expect(cleanPinPath(bad)).toBeNull();
    }
  });
});

describe('pins on a non-ASCII page', () => {
  it('a pin sent from the encoded location is found from either form of the path', async () => {
    const db = await setup();
    const f = await createFeedback(db, {
      reporterUserId: 'u1', kind: 'bug', body: 'Wrong date', anchor,
      context: { pagePath: '/events/alversj%C3%B6-fest', pageTitle: 'Fest', viewportW: 390, viewportH: 844, dpr: 2, userAgent: 'ua', appVersion: 'v' },
    });
    for (const asked of ['/events/alversjö-fest', '/events/alversj%C3%B6-fest']) {
      const pins = await listPinsForPage(db, { pagePath: cleanPinPath(asked)!, userId: 'u1', isBoard: false, all: false });
      expect(ids(pins), asked).toEqual([f.id]);
    }
  });
});
