import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema, type Db } from '@/db';
import { buildAuth, type Auth } from '@/lib/auth';
import { LocalImageStorage } from '@/lib/images/storage';

let db: Db;
let auth: Auth;
let storage: LocalImageStorage;
let dir: string;
let currentCookie = '';
vi.mock('@/db', async (orig) => ({ ...(await orig<typeof import('@/db')>()), getDb: async () => db }));
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), getAuth: async () => auth }));
vi.mock('@/lib/images/storage', async (orig) => ({ ...(await orig<typeof import('@/lib/images/storage')>()), getImageStorage: () => storage }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(currentCookie ? { cookie: currentCookie } : {}),
  cookies: async () => ({ get: () => undefined, getAll: () => [] }),
}));

import { GET } from './route';

async function cookieFor(email: string) {
  const sent: string[] = [];
  const a = buildAuth(db, { sendOtp: async ({ otp }) => void sent.push(otp) });
  auth = a;
  await a.api.sendVerificationOTP({ body: { email, type: 'sign-in' } });
  const res = await a.api.signInEmailOTP({ body: { email, otp: sent[0] }, asResponse: true });
  return res.headers.get('set-cookie')!.split(';')[0];
}

async function signInAs(email: string, paid: boolean) {
  currentCookie = await cookieFor(email);
  if (paid) await db.update(schema.user).set({ isActiveMember: true, membershipExpiresAt: new Date(Date.now() + 86_400_000) }).where(eq(schema.user.email, email));
}

const get = (key: string) => GET(new Request(`http://localhost/images/${key}`), { params: Promise.resolve({ key: key.split('/') }) });

describe('GET /images/[...key]', () => {
  beforeAll(async () => {
    process.env.BETTER_AUTH_SECRET = 'test-secret-test-secret-test-secret';
    db = await createDb('pglite://memory');
    auth = buildAuth(db);
    dir = await mkdtemp(join(tmpdir(), 'image-route-'));
    storage = new LocalImageStorage(dir);
    await storage.put('tasks/legacy.webp', Buffer.from('task-image'), 'image/webp');
    await storage.put('wiki/page.webp', Buffer.from('wiki-image'), 'image/webp');
  }, 120_000);
  afterAll(async () => { await rm(dir, { recursive: true, force: true }); });
  beforeEach(() => { currentCookie = ''; });

  it('401 without a session, for both prefixes', async () => {
    expect((await get('tasks/legacy.webp')).status).toBe(401);
    expect((await get('wiki/page.webp')).status).toBe(401);
  });

  it('a signed-in member who has not paid gets 403 for task images but still sees wiki images', async () => {
    await signInAs('free@example.org', false);
    const t = await get('tasks/legacy.webp');
    expect(t.status).toBe(403);
    expect(await t.text()).not.toContain('task-image');
    const w = await get('wiki/page.webp');
    expect(w.status).toBe(200);
    expect(Buffer.from(await w.arrayBuffer()).toString()).toBe('wiki-image');
  });

  it('a paid member gets task images', async () => {
    await signInAs('paid@example.org', true);
    const res = await get('tasks/legacy.webp');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('task-image');
  });

  it('404 for unknown or unservable keys', async () => {
    await signInAs('paid2@example.org', true);
    expect((await get('tasks/nope.webp')).status).toBe(404);
    expect((await get('other/x.webp')).status).toBe(404);
  });
});
