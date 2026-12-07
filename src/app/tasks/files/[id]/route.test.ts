import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema, type Db } from '@/db';
import { buildAuth, type Auth } from '@/lib/auth';
import { LocalImageStorage } from '@/lib/images/storage';
import { addAttachment } from '@/lib/tasks/files/attachments';
import { createTask } from '@/lib/tasks/service';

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

let taskId: string;
let actorId: string;
async function upload(name: string, bytes: Buffer, declaredType: string) {
  const a = await addAttachment(db, storage, { taskId, file: { name, bytes, declaredType }, actorUserId: actorId });
  return a.id;
}
const get = (id: string, qs = '') => GET(new Request(`http://localhost/tasks/files/${id}${qs}`), { params: Promise.resolve({ id }) });

describe('GET /tasks/files/[id]', () => {
  // One in-memory DB for the file: creating PGlite per test is slow. Each test gets its own task + storage.
  beforeAll(async () => {
    process.env.BETTER_AUTH_SECRET = 'test-secret-test-secret-test-secret';
    process.env.ADMIN_EMAILS = 'admin@example.org';
    db = await createDb('pglite://memory');
    auth = buildAuth(db);
    await db.insert(schema.user).values({ id: 'owner', email: 'owner@example.org' });
  }, 120_000);

  beforeEach(async () => {
    currentCookie = '';
    const dir = await mkdtemp(join(tmpdir(), 'file-route-'));
    dirs.push(dir);
    storage = new LocalImageStorage(dir);
    actorId = 'owner';
    taskId = (await createTask(db, { description: 'Task', createdByUserId: 'owner' })).id;
  });

  it('401 without a session', async () => {
    const id = await upload('a.txt', Buffer.from('hi'), 'text/plain');
    expect((await get(id)).status).toBe(401);
  });

  it('403 with no body for a signed-in member who has not paid', async () => {
    const id = await upload('a.txt', Buffer.from('hi'), 'text/plain');
    await signInAs('free@example.org', false);
    const res = await get(id);
    expect(res.status).toBe(403);
    expect((await res.arrayBuffer()).byteLength).toBe(0);
  });

  it('serves an HTML upload as a sandboxed attachment, never inline', async () => {
    const id = await upload('x.png', Buffer.from('<html><script>alert(1)</script></html>'), 'image/png');
    await signInAs('paid@example.org', true);
    const res = await get(id);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/^attachment;/);
    expect(res.headers.get('content-disposition')).not.toMatch(/inline/);
    expect(res.headers.get('content-security-policy')).toBe('sandbox');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('content-length')).toBe(String((await res.arrayBuffer()).byteLength));
  });

  it('serves a PDF inline as application/pdf', async () => {
    const id = await upload('doc.pdf', Buffer.from('%PDF-1.4\n%%EOF\n'), 'application/pdf');
    await signInAs('paid@example.org', true);
    const res = await get(id);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toMatch(/^inline;/);
  });

  it('?variant=display is smaller than full; junk falls back to full', async () => {
    const png = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#a33' } })
      .composite([{ input: Buffer.alloc(300 * 300 * 3, 7), raw: { width: 300, height: 300, channels: 3 }, top: 10, left: 10 }])
      .png().toBuffer();
    const id = await upload('p.png', png, 'image/png');
    await signInAs('paid@example.org', true);
    const full = await get(id);
    const display = await get(id, '?variant=display');
    const junk = await get(id, '?variant=%00whatever');
    expect(full.headers.get('content-type')).toBe('image/webp');
    expect(display.headers.get('content-type')).toBe('image/webp');
    const [f, d, j] = await Promise.all([full, display, junk].map(async (r) => (await r.arrayBuffer()).byteLength));
    expect(d).toBeLessThan(f);
    expect(j).toBe(f);
  });

  it('404 for an unknown id', async () => {
    await signInAs('paid@example.org', true);
    expect((await get('nope')).status).toBe(404);
  });

  it('builds valid headers for a name with emoji, quote and newline', async () => {
    const id = await upload('ü😀"\n.pdf', Buffer.from('%PDF-1.4\n%%EOF\n'), 'application/pdf');
    await signInAs('paid@example.org', true);
    const res = await get(id);
    expect(res.status).toBe(200);
    const cd = res.headers.get('content-disposition')!;
    const m = /filename="([^"]*)"; filename\*=UTF-8''(\S+)$/.exec(cd)!;
    expect(m).not.toBeNull();
    expect(m[1]).toMatch(/^[\x20-\x7e]*$/);
    expect(m[1]).not.toMatch(/["\\%]/);
    const decoded = decodeURIComponent(m[2]);
    expect(decoded).not.toMatch(/[\n"]/);
    expect(decoded.endsWith('.pdf')).toBe(true);
  });

  it('lets an admin who is not a paid member through', async () => {
    const id = await upload('a.txt', Buffer.from('hi'), 'text/plain');
    await signInAs('admin@example.org', false);
    const res = await get(id);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('hi');
  });
});
