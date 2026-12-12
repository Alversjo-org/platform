import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import { createEvent } from '@/lib/projects/service';
import { insertAreas } from '@/lib/areas/service';

let db: Db;
vi.mock('@/db', async (orig) => ({ ...(await orig<typeof import('@/db')>()), getDb: async () => db }));
// The old cookie route: pretend the paid member is logged in.
vi.mock('@/lib/session', async (orig) => ({
  ...(await orig<typeof import('@/lib/session')>()),
  requireEventAccess: async () => ({ id: 'paid', email: 'paid@example.org', roles: [] }),
}));

import { GET } from './route';
import { GET as legacyGET } from '../ics/route';

const get = (slug: string, token: string) =>
  GET(new Request(`http://localhost/events/${slug}/calendar.ics?token=${token}`), { params: Promise.resolve({ slug }) });

let slug: string;
let draftSlug: string;

describe('GET /events/<slug>/calendar.ics', () => {
  beforeAll(async () => {
    db = await createDb('pglite://memory');
    const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await db.insert(schema.user).values([
      { id: 'paid', email: 'paid@example.org', isActiveMember: true, membershipExpiresAt: future, icalToken: 'paid-token' },
      { id: 'organiser', email: 'organiser@example.org', isActiveMember: true, membershipExpiresAt: future, icalToken: 'organiser-token' },
      { id: 'lapsed', email: 'lapsed@example.org', isActiveMember: false, icalToken: 'lapsed-token' },
    ]);
    await insertAreas(db, [{ id: 'a1', name: 'Downtown' }, { id: 'a2', name: 'Bison South' }]);
    const event = await createEvent(db, { title: 'Alversjö work day', summary: 'Bring gloves', ownerUserId: 'organiser' });
    const startsAt = new Date('2026-12-10T18:00:00Z');
    const endsAt = new Date('2026-12-10T19:30:00Z');
    await db.insert(schema.eventDetails).values({ projectId: event.id, startsAt, endsAt, hasCapacityLimit: false });
    await db.insert(schema.eventArea).values([
      { id: 'b1', eventProjectId: event.id, areaId: 'a1', from: startsAt, to: endsAt },
      { id: 'b2', eventProjectId: event.id, areaId: 'a2', from: startsAt, to: endsAt },
    ]);
    await db.update(schema.project).set({ status: 'published' }).where(eq(schema.project.id, event.id));
    slug = event.slug;
    const draft = await createEvent(db, { title: 'Secret draft', summary: '', ownerUserId: 'organiser' });
    await db.insert(schema.eventDetails).values({ projectId: draft.id, startsAt, endsAt, hasCapacityLimit: false });
    draftSlug = draft.slug;
  });

  it('serves an event whose title has ö (ASCII slug) as an attachment to a paid member', async () => {
    expect(slug).toMatch(/^alversjo-/);
    const res = await get(slug, 'paid-token');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/calendar; charset=utf-8');
    expect(res.headers.get('Content-Disposition')).toBe(`attachment; filename="${slug}.ics"`);
    expect(res.headers.get('Content-Disposition')).toMatch(/\.ics"$/);
    const body = (await res.text()).replace(/\r\n /g, '');
    expect(body).toContain('SUMMARY:Alversjö work day');
    expect(body).toMatch(new RegExp(`URL:https?://[^\\r]+/events/${slug}\\r\\n`));
    expect(body).toContain('LOCATION:Downtown\\, Bison South');
  });

  it('answers 404 to an unknown token, a lapsed member, and a draft of someone else', async () => {
    expect((await get(slug, 'no-such-token')).status).toBe(404);
    expect((await get(slug, 'lapsed-token')).status).toBe(404);
    expect((await get(draftSlug, 'paid-token')).status).toBe(404);
    expect((await get('no-such-event', 'paid-token')).status).toBe(404);
  });

  it('lets an organiser download their own draft', async () => {
    expect((await get(draftSlug, 'organiser-token')).status).toBe(200);
  });

  it('redirects the old /ics URL to calendar.ics with the member\'s own token', async () => {
    const res = await legacyGET(new Request(`http://localhost/events/${slug}/ics`), { params: Promise.resolve({ slug }) });
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get('Location')!);
    expect(location.pathname).toBe(`/events/${slug}/calendar.ics`);
    expect(location.searchParams.get('token')).toBe('paid-token');
  });
});
