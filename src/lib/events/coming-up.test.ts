import { describe, expect, it } from 'vitest';
import { createDb, schema } from '@/db';
import { listComingUp, listPublishedEvents } from './coming-up';
import { insertAreas } from '@/lib/areas/service';

describe('listComingUp', () => {
  it('lists the next published events with their areas and going seats, soonest first', async () => {
    const db = await createDb('pglite://memory');
    const now = new Date('2026-11-03T12:00:00Z');
    await db.insert(schema.user).values([{ id: 'u1', email: 'a@example.org' }, { id: 'u2', email: 'b@example.org' }]);
    const rows = [['later', 'published', '2026-11-20T18:00:00Z'], ['soon', 'published', '2026-11-14T09:00:00Z'], ['past', 'published', '2026-10-01T09:00:00Z'], ['draft', 'draft', '2026-11-10T09:00:00Z']] as const;
    await db.insert(schema.project).values(rows.map(([id, status]) => ({ id, slug: id, title: id, summary: '', body: '', kind: 'event' as const, status, visibility: 'members' as const, ownerUserId: 'u1' })));
    await db.insert(schema.eventDetails).values(rows.map(([id, , startsAt]) => ({ projectId: id, startsAt: new Date(startsAt), endsAt: new Date(new Date(startsAt).getTime() + 3600_000), hasCapacityLimit: false })));
    await insertAreas(db, [{ id: 'a1', name: 'Gate-Keepers' }]);
    await db.insert(schema.eventArea).values({ id: 'ea1', eventProjectId: 'soon', areaId: 'a1', from: new Date('2026-11-14T09:00:00Z'), to: new Date('2026-11-14T12:00:00Z') });
    await db.insert(schema.eventSignup).values([
      { eventProjectId: 'soon', userId: 'u1', status: 'going', seats: 2 },
      { eventProjectId: 'soon', userId: 'u2', status: 'waitlist', seats: 1 },
    ]);

    const list = await listComingUp(db, now);
    expect(list.map((e) => e.slug)).toEqual(['soon', 'later']);
    expect(list[0]).toMatchObject({ areas: ['Gate-Keepers'], going: 2 });
    expect(list[1]).toMatchObject({ areas: [], going: 0 });
  });

  it('keeps closed events listed and hides cancelled and archived ones', async () => {
    const db = await createDb('pglite://memory');
    const now = new Date('2026-11-03T12:00:00Z');
    await db.insert(schema.user).values({ id: 'u1', email: 'a@example.org' });
    const rows = [['pub', 'published', '2026-11-10T09:00:00Z'], ['clo', 'closed', '2026-11-11T09:00:00Z'], ['can', 'cancelled', '2026-11-12T09:00:00Z'], ['arc', 'archived', '2026-11-13T09:00:00Z']] as const;
    await db.insert(schema.project).values(rows.map(([id, status]) => ({ id, slug: id, title: id, summary: '', body: '', kind: 'event' as const, status, visibility: 'members' as const, ownerUserId: 'u1' })));
    await db.insert(schema.eventDetails).values(rows.map(([id, , startsAt]) => ({ projectId: id, startsAt: new Date(startsAt), endsAt: new Date(new Date(startsAt).getTime() + 3600_000), hasCapacityLimit: false })));
    expect((await listPublishedEvents(db)).map((e) => e.slug)).toEqual(['pub', 'clo']);
    expect((await listComingUp(db, now)).map((e) => e.slug)).toEqual(['pub', 'clo']);
  });

  it('marks events with an online link as online', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'a@example.org' });
    await db.insert(schema.project).values(['online', 'onsite'].map((id) => ({ id, slug: id, title: id, kind: 'event' as const, status: 'published' as const, ownerUserId: 'u1' })));
    await db.insert(schema.eventDetails).values([
      { projectId: 'online', startsAt: new Date('2026-11-10T09:00:00Z'), endsAt: new Date('2026-11-10T10:00:00Z'), hasCapacityLimit: false, onlineUrl: 'https://meet.jit.si/alversjo' },
      { projectId: 'onsite', startsAt: new Date('2026-11-11T09:00:00Z'), endsAt: new Date('2026-11-11T10:00:00Z'), hasCapacityLimit: false },
    ]);
    const list = await listPublishedEvents(db);
    expect(list.map((e) => [e.slug, e.online])).toEqual([['online', true], ['onsite', false]]);
    expect(JSON.stringify(list)).not.toContain('meet.jit.si');
  });
});
