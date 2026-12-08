import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createDb, schema, type Db } from '@/db';

let db: Db;
vi.mock('@/db', async (orig) => ({ ...(await orig<typeof import('@/db')>()), getDb: async () => db }));

import { GET } from './route';

const feed = (token: string) => GET(new Request(`http://localhost/events/members.ics?token=${token}`));

describe('GET /events/members.ics', () => {
  // One database for the whole file: the tests after the first reuse its users.
  beforeAll(async () => { db = await createDb('pglite://memory'); });

  it('serves the feed to a paid member and nothing once the membership has lapsed', async () => {
    const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await db.insert(schema.user).values([
      { id: 'paid', email: 'paid@example.org', isActiveMember: true, membershipExpiresAt: future, icalToken: 'paid-token' },
      { id: 'lapsed', email: 'lapsed@example.org', isActiveMember: false, icalToken: 'lapsed-token' },
    ]);
    expect((await feed('paid-token')).status).toBe(200);
    expect((await feed('lapsed-token')).status).toBe(404);
  });

  it('lists published and closed events, recently cancelled ones as STATUS:CANCELLED, and nothing else', async () => {
    const day = 24 * 60 * 60 * 1000;
    const startsAt = new Date(Date.now() + 10 * day);
    const endsAt = new Date(startsAt.getTime() + 2 * 60 * 60 * 1000);
    const events = [
      { id: 'pub', status: 'published', updatedAt: new Date() },
      { id: 'closed', status: 'closed', updatedAt: new Date() },
      { id: 'cancelled-recent', status: 'cancelled', updatedAt: new Date(Date.now() - 5 * day) },
      { id: 'cancelled-old', status: 'cancelled', updatedAt: new Date(Date.now() - 31 * day) },
      { id: 'draft', status: 'draft', updatedAt: new Date() },
      { id: 'archived', status: 'archived', updatedAt: new Date() },
    ] as const;
    for (const e of events) {
      await db.insert(schema.project).values({ id: e.id, slug: e.id, title: `Event ${e.id}`, kind: 'event', status: e.status, ownerUserId: 'paid', updatedAt: e.updatedAt });
      await db.insert(schema.eventDetails).values({ projectId: e.id, startsAt, endsAt, hasCapacityLimit: false });
    }
    const body = (await (await feed('paid-token')).text()).replace(/\r\n /g, '');
    const blocks = body.split('BEGIN:VEVENT').slice(1);
    const byUid = new Map(blocks.map((b) => [/UID:(\S+)/.exec(b)![1], b]));
    expect([...byUid.keys()].sort()).toEqual(['cancelled-recent', 'closed', 'pub']);
    expect(byUid.get('pub')).toContain('STATUS:CONFIRMED');
    expect(byUid.get('closed')).toContain('STATUS:CONFIRMED');
    expect(byUid.get('cancelled-recent')).toContain('STATUS:CANCELLED');
    expect(byUid.get('pub')).toMatch(/URL:\S+\/events\/pub\r\n/);
  });

  it('says "Online (link on the event page)" for an online-only event and never contains the link', async () => {
    const startsAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
    await db.insert(schema.project).values({ id: 'online', slug: 'online', title: 'Online talk', kind: 'event', status: 'published', ownerUserId: 'paid' });
    await db.insert(schema.eventDetails).values({
      projectId: 'online', startsAt, endsAt: new Date(startsAt.getTime() + 3600_000), hasCapacityLimit: false,
      onlineUrl: 'https://meet.jit.si/alversjo-secret-room',
    });
    const body = (await (await feed('paid-token')).text()).replace(/\r\n /g, '');
    const block = body.split('BEGIN:VEVENT').find((b) => b.includes('UID:online'))!;
    expect(block).toContain('LOCATION:Online (link on the event page)');
    expect(body).not.toContain('meet.jit.si');
  });
});
