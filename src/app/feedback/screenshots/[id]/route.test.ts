import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema, type Db } from '@/db';
import { buildAuth, type Auth } from '@/lib/auth';
import { LocalImageStorage } from '@/lib/images/storage';

let db: Db;
let auth: Auth;
let storage: LocalImageStorage;
let currentCookie = '';
vi.mock('@/db', async (orig) => ({ ...(await orig<typeof import('@/db')>()), getDb: async () => db }));
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), getAuth: async () => auth }));
vi.mock('@/lib/images/storage', async (orig) => ({ ...(await orig<typeof import('@/lib/images/storage')>()), getImageStorage: () => storage }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(currentCookie ? { cookie: currentCookie } : {}),
  cookies: async () => ({ get: () => undefined, getAll: () => [] }),
}));

import { GET } from './route';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true }))); });

async function signInAs(email: string, paid: boolean) {
  const sent: string[] = [];
  const a = buildAuth(db, { sendOtp: async ({ otp }) => void sent.push(otp) });
  auth = a;
  await a.api.sendVerificationOTP({ body: { email, type: 'sign-in' } });
  const res = await a.api.signInEmailOTP({ body: { email, otp: sent[0] }, asResponse: true });
  currentCookie = res.headers.get('set-cookie')!.split(';')[0];
  if (paid) await db.update(schema.user).set({ isActiveMember: true, membershipExpiresAt: new Date(Date.now() + 86_400_000) }).where(eq(schema.user.email, email));
}

const get = (id: string) => GET(new Request(`http://localhost/feedback/screenshots/${id}`), { params: Promise.resolve({ id }) });
let n = 0;
async function makeFeedback(over: Partial<typeof schema.feedback.$inferInsert> = {}) {
  const id = `fb${++n}`;
  await db.insert(schema.feedback).values({
    id, reporterUserId: 'reporter', kind: 'bug', body: 'x', pagePath: '/events', pageTitle: 'Events',
    viewportW: 390, viewportH: 844, dpr: 2, userAgent: 'ua', appVersion: 'v', screenshotKey: `feedback/${id}.webp`, ...over,
  });
  await storage.put(`feedback/${id}.webp`, Buffer.from('webp-bytes'), 'image/webp');
  return id;
}

describe('GET /feedback/screenshots/[id]', () => {
  beforeAll(async () => {
    process.env.BETTER_AUTH_SECRET = 'test-secret-test-secret-test-secret';
    process.env.ADMIN_EMAILS = 'admin@example.org';
    db = await createDb('pglite://memory');
    auth = buildAuth(db);
    await db.insert(schema.user).values({ id: 'reporter', email: 'reporter@example.org' });
  }, 120_000);

  beforeEach(async () => {
    currentCookie = '';
    const dir = await mkdtemp(join(tmpdir(), 'fb-route-'));
    dirs.push(dir);
    storage = new LocalImageStorage(dir);
  });

  it('401 without a session', async () => {
    expect((await get(await makeFeedback())).status).toBe(401);
  });

  it('404 for another member', async () => {
    const id = await makeFeedback();
    await signInAs('other@example.org', true);
    expect((await get(id)).status).toBe(404);
  });

  it('serves the reporter with the right headers', async () => {
    const id = await makeFeedback();
    await signInAs('reporter@example.org', false);
    const res = await get(id);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('cache-control')).toBe('private, max-age=3600');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await res.text()).toBe('webp-bytes');
  });

  it('serves the board', async () => {
    const id = await makeFeedback();
    await signInAs('admin@example.org', false);
    expect((await get(id)).status).toBe(200);
  });

  it('404 when there is no screenshot', async () => {
    const id = await makeFeedback({ screenshotKey: null });
    await signInAs('reporter@example.org', false);
    expect((await get(id)).status).toBe(404);
  });

  it('serves a merged item to its reporter and the board, not to other members', async () => {
    const kept = await makeFeedback();
    const id = await makeFeedback({ mergedIntoId: kept });
    await signInAs('reporter@example.org', false);
    expect((await get(id)).status).toBe(200);
    await signInAs('admin@example.org', false);
    expect((await get(id)).status).toBe(200);
    await signInAs('other@example.org', true);
    expect((await get(id)).status).toBe(404);
  });
});
