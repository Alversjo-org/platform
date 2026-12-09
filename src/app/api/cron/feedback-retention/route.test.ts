import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '@/db';

let db: Db;
vi.mock('@/db', async (orig) => ({ ...(await orig<typeof import('@/db')>()), getDb: async () => db }));

const { POST } = await import('./route');

describe('POST /api/cron/feedback-retention', () => {
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    process.env.CRON_SECRET = 'shh';
  });

  it('rejects without the bearer secret', async () => {
    expect((await POST(new Request('http://x', { method: 'POST' }))).status).toBe(401);
    expect((await POST(new Request('http://x', { method: 'POST', headers: { authorization: 'Bearer wrong' } }))).status).toBe(401);
  });

  it('answers only with the number of expired screenshots', async () => {
    const res = await POST(new Request('http://x', { method: 'POST', headers: { authorization: 'Bearer shh' } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ expired: 0 });
  });
});
