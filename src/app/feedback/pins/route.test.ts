import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema, type Db } from '@/db';
import type { FeedbackAnchor } from '@/db/schema';
import { buildAuth, type Auth } from '@/lib/auth';

let db: Db;
let auth: Auth;
let currentCookie = '';
vi.mock('@/db', async (orig) => ({ ...(await orig<typeof import('@/db')>()), getDb: async () => db }));
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), getAuth: async () => auth }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(currentCookie ? { cookie: currentCookie } : {}),
  cookies: async () => ({ get: () => undefined, getAll: () => [] }),
}));

import { GET } from './route';

async function signInAs(email: string, paid: boolean) {
  const sent: string[] = [];
  const a = buildAuth(db, { sendOtp: async ({ otp }) => void sent.push(otp) });
  auth = a;
  await a.api.sendVerificationOTP({ body: { email, type: 'sign-in' } });
  const res = await a.api.signInEmailOTP({ body: { email, otp: sent[0] }, asResponse: true });
  currentCookie = res.headers.get('set-cookie')!.split(';')[0];
  if (paid) await db.update(schema.user).set({ isActiveMember: true, membershipExpiresAt: new Date(Date.now() + 86_400_000) }).where(eq(schema.user.email, email));
}

const anchor: FeedbackAnchor = {
  anchorKey: null, selector: '#x', xpath: null, quote: null,
  fingerprint: { tag: 'button', role: null, ariaLabel: null, index: 0 }, offset: { x: 0.5, y: 0.5 }, label: 'button',
};

let n = 0;
async function makeFeedback(reporterUserId: string, over: Partial<typeof schema.feedback.$inferInsert> = {}) {
  const id = `pin${++n}`;
  await db.insert(schema.feedback).values({
    id, reporterUserId, kind: 'bug', body: `Secret-ish full text of ${id} `.repeat(20), pagePath: '/events/x', pageTitle: 'Events',
    viewportW: 390, viewportH: 844, dpr: 2, userAgent: 'ua', appVersion: 'v', anchor, ...over,
  });
  return id;
}

const userId = async (email: string) => (await db.select().from(schema.user).where(eq(schema.user.email, email)))[0].id;
const get = (query: string) => GET(new Request(`http://localhost/feedback/pins?${query}`));
const ids = async (res: Response) => ((await res.json()) as { id: string }[]).map((p) => p.id);

describe('GET /feedback/pins', () => {
  let memberPin: string;
  let otherPin: string;

  beforeAll(async () => {
    process.env.BETTER_AUTH_SECRET = 'test-secret-test-secret-test-secret';
    process.env.ADMIN_EMAILS = 'admin@example.org';
    db = await createDb('pglite://memory');
    auth = buildAuth(db);
    // Sign each person in once so their user rows exist.
    await signInAs('member@example.org', true);
    await signInAs('other@example.org', true);
    await signInAs('admin@example.org', true);
    memberPin = await makeFeedback(await userId('member@example.org'));
    otherPin = await makeFeedback(await userId('other@example.org'));
  }, 120_000);

  beforeEach(() => {
    currentCookie = '';
  });

  it('401 without a session', async () => {
    expect((await get('path=/events/x')).status).toBe(401);
  });

  it('400 for a missing or foreign path', async () => {
    await signInAs('member@example.org', true);
    expect((await get('')).status).toBe(400);
    expect((await get('path=//evil.example/x')).status).toBe(400);
    expect((await get('path=events')).status).toBe(400);
  });

  it('a member gets only their own pins, even when asking for all and for someone else\'s item', async () => {
    await signInAs('member@example.org', true);
    expect(await ids(await get(`path=/events/x&all=1&focus=${otherPin}`))).toEqual([memberPin]);
  });

  it('strips the query and hash from the path', async () => {
    await signInAs('member@example.org', true);
    expect(await ids(await get(`path=${encodeURIComponent('/events/x?feedback=1#top')}`))).toEqual([memberPin]);
  });

  it('a board user gets everyone\'s pins with all=1, as previews only', async () => {
    await signInAs('admin@example.org', true);
    const res = await get('path=/events/x&all=1');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const pins = (await res.json()) as Record<string, unknown>[];
    expect(pins.map((p) => p.id)).toEqual([memberPin, otherPin]);
    for (const p of pins) {
      expect(Object.keys(p).sort()).toEqual(['anchor', 'bodyPreview', 'id', 'map', 'replies', 'status']);
      expect((p.bodyPreview as string).length).toBeLessThanOrEqual(140);
    }
    expect(JSON.stringify(pins)).not.toContain('example.org');
  });

  it('a board user without all=1 gets the focused item only besides their own', async () => {
    await signInAs('admin@example.org', true);
    expect(await ids(await get('path=/events/x'))).toEqual([]);
    expect(await ids(await get(`path=/events/x&focus=${otherPin}`))).toEqual([otherPin]);
  });

  it('nothing on staff-only pages', async () => {
    await signInAs('member@example.org', true);
    await makeFeedback(await userId('member@example.org'), { pagePath: '/members' });
    expect(await (await get('path=/members')).json()).toEqual([]);
  });
});
