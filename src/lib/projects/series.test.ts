import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import type { EventFormValues } from '@/lib/events/event-form';
import { InvalidSeriesError, type SeriesRule } from '@/lib/events/series-dates';
import { submitEventForm } from '@/lib/events/save-event';
import type { SessionUser } from '@/lib/session';
import { insertAreas } from '@/lib/areas/service';
import {
  assertCanPublishSeries, assertSeriesPublishable, cancelRestChoice, listVisibleSeriesDates, NotAuthorizedError, seriesPublishChoice, upcomingEditChoice,
} from './authorization';
import {
  createEventSeries, EventCreationBlockedError, IncompleteEventError, InvalidTransitionError, listSeriesDates, NotInSeriesError, publishSeries, transitionStatus,
} from './service';

// Thursday 10 Dec 2026, 19:00-21:00 Stockholm (CET, UTC+1).
function values(overrides: Partial<EventFormValues> = {}): EventFormValues {
  return {
    title: 'Knitting evening', summary: 'Bring yarn', body: 'We knit together', projectGroupId: null, areaIds: ['a1'],
    details: {
      startsAt: new Date('2026-12-10T18:00:00Z'), endsAt: new Date('2026-12-10T20:00:00Z'),
      hasCapacityLimit: true, capacity: 10, signupOpensAt: null, signupClosesAt: null,
      priceSek: 2500, priceNote: 'cash', contactNote: 'ask at the door', showSignupsToParticipants: false,
      onlineUrl: 'https://meet.example.org/knit',
    },
    repeat: null,
    ...overrides,
  };
}

const weekly4: SeriesRule = { freq: 'weekly', count: 4 };

describe('createEventSeries', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values([
      { id: 'u1', email: 'u1@example.org' }, { id: 'blocked', email: 'blocked@example.org', canCreateEvents: false },
    ]);
    await insertAreas(db, [{ id: 'a1', name: 'Kitchen' }]);
  });

  async function counts() {
    return {
      series: (await db.select().from(schema.eventSeries)).length,
      projects: (await db.select().from(schema.project)).length,
      members: (await db.select().from(schema.projectMember)).length,
      details: (await db.select().from(schema.eventDetails)).length,
      areas: (await db.select().from(schema.eventArea)).length,
    };
  }

  it('creates weekly x4 as four drafts in one series, each with its own details, bookings and dated slug', async () => {
    const created = await createEventSeries(db, { ownerUserId: 'u1', values: values({ repeat: weekly4 }), rule: weekly4 });
    expect(created).toHaveLength(4);

    const [series] = await db.select().from(schema.eventSeries);
    expect(series).toMatchObject({ rule: weekly4, createdByUserId: 'u1' });

    const projects = await db.select().from(schema.project).orderBy(asc(schema.project.seriesIndex));
    expect(projects).toHaveLength(4);
    expect(projects.map((p) => p.seriesId)).toEqual([series.id, series.id, series.id, series.id]);
    expect(projects.map((p) => p.seriesIndex)).toEqual([1, 2, 3, 4]);
    expect(projects.map((p) => p.slug)).toEqual([
      'knitting-evening-2026-12-10', 'knitting-evening-2026-12-17', 'knitting-evening-2026-12-24', 'knitting-evening-2026-12-31',
    ]);
    expect(created.map((p) => p.id)).toEqual(projects.map((p) => p.id));
    for (const p of projects) {
      expect(p).toMatchObject({ title: 'Knitting evening', summary: 'Bring yarn', body: 'We knit together', kind: 'event', status: 'draft', ownerUserId: 'u1' });
    }

    const members = await db.select().from(schema.projectMember);
    expect(members).toHaveLength(4);
    expect(members.every((m) => m.userId === 'u1' && m.role === 'lead')).toBe(true);

    const details = await db.select().from(schema.eventDetails).orderBy(asc(schema.eventDetails.startsAt));
    expect(details).toHaveLength(4);
    expect(details.map((d) => d.startsAt.toISOString())).toEqual([
      '2026-12-10T18:00:00.000Z', '2026-12-17T18:00:00.000Z', '2026-12-24T18:00:00.000Z', '2026-12-31T18:00:00.000Z',
    ]);
    for (const d of details) {
      expect(d).toMatchObject({ capacity: 10, hasCapacityLimit: true, priceSek: 2500, priceNote: 'cash', contactNote: 'ask at the door', onlineUrl: 'https://meet.example.org/knit' });
      expect(d.endsAt.getTime() - d.startsAt.getTime()).toBe(2 * 3600_000);
    }

    for (const p of projects) {
      const [d] = details.filter((row) => row.projectId === p.id);
      const bookings = await db.select().from(schema.eventArea).where(eq(schema.eventArea.eventProjectId, p.id));
      expect(bookings).toHaveLength(1);
      expect(bookings[0]).toMatchObject({ areaId: 'a1', from: d.startsAt, to: d.endsAt });
    }
  });

  it('moves the sign-up window along with each date', async () => {
    const v = values({ repeat: weekly4 });
    v.details.signupClosesAt = new Date('2026-12-09T18:00:00Z'); // the day before the first date
    await createEventSeries(db, { ownerUserId: 'u1', values: v, rule: weekly4 });
    const details = await db.select().from(schema.eventDetails).orderBy(asc(schema.eventDetails.startsAt));
    expect(details.map((d) => d.signupClosesAt?.toISOString())).toEqual([
      '2026-12-09T18:00:00.000Z', '2026-12-16T18:00:00.000Z', '2026-12-23T18:00:00.000Z', '2026-12-30T18:00:00.000Z',
    ]);
  });

  it.each<[string, SeriesRule, Partial<EventFormValues>]>([
    ['more than 26 dates', { freq: 'weekly', count: 30 }, {}],
    ['monthly from a 5th Thursday (31 Dec 2026)', { freq: 'monthly', count: 3 }, {
      details: { ...values().details, startsAt: new Date('2026-12-31T18:00:00Z'), endsAt: new Date('2026-12-31T20:00:00Z') },
    }],
  ])('creates nothing for an invalid rule: %s', async (_, rule, overrides) => {
    await expect(createEventSeries(db, { ownerUserId: 'u1', values: values({ ...overrides, repeat: rule }), rule })).rejects.toBeInstanceOf(InvalidSeriesError);
    expect(await counts()).toEqual({ series: 0, projects: 0, members: 0, details: 0, areas: 0 });
  });

  it('rolls back the whole series when an area is unknown', async () => {
    await expect(createEventSeries(db, { ownerUserId: 'u1', values: values({ areaIds: ['a1', 'no-such-area'], repeat: weekly4 }), rule: weekly4 })).rejects.toThrow();
    expect(await counts()).toEqual({ series: 0, projects: 0, members: 0, details: 0, areas: 0 });
  });

  it('creates nothing for a user who may not create events', async () => {
    await expect(createEventSeries(db, { ownerUserId: 'blocked', values: values({ repeat: weekly4 }), rule: weekly4 })).rejects.toBeInstanceOf(EventCreationBlockedError);
    expect(await counts()).toEqual({ series: 0, projects: 0, members: 0, details: 0, areas: 0 });
  });

  it('gives a second identical series unique slugs', async () => {
    const rule: SeriesRule = { freq: 'weekly', count: 2 };
    await createEventSeries(db, { ownerUserId: 'u1', values: values({ areaIds: [], repeat: rule }), rule });
    const second = await createEventSeries(db, { ownerUserId: 'u1', values: values({ areaIds: [], repeat: rule }), rule });
    expect(second.map((p) => p.slug)).toEqual(['knitting-evening-2026-12-10-2', 'knitting-evening-2026-12-17-2']);
    expect(await db.select().from(schema.eventSeries)).toHaveLength(2);
  });
});

describe('publishing and listing a series', () => {
  let db: Db;
  const u1: SessionUser = { id: 'u1', email: 'u1@example.org', roles: [] };
  const u2: SessionUser = { id: 'u2', email: 'u2@example.org', roles: [] };
  const stranger: SessionUser = { id: 'stranger', email: 'stranger@example.org', roles: [] };
  const admin: SessionUser = { id: 'admin', email: 'admin@example.org', roles: ['admin'] };

  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values([
      { id: 'u1', email: 'u1@example.org' }, { id: 'u2', email: 'u2@example.org' },
      { id: 'stranger', email: 'stranger@example.org' }, { id: 'admin', email: 'admin@example.org' },
    ]);
    await insertAreas(db, [{ id: 'a1', name: 'Kitchen' }]);
  });

  async function series(count: number) {
    const rule: SeriesRule = { freq: 'weekly', count };
    const created = await createEventSeries(db, { ownerUserId: 'u1', values: values({ areaIds: [], repeat: rule }), rule });
    return { seriesId: created[0].seriesId!, dates: created };
  }
  async function statusOf(id: string) {
    const [row] = await db.select().from(schema.project).where(eq(schema.project.id, id));
    return row;
  }
  async function statusChanges() {
    return (await db.select().from(schema.decisionLog)).filter((r) => r.action === 'status_change');
  }

  it('publishSeries publishes every draft of a 4-date series and leaves an archived date alone', async () => {
    const { seriesId, dates } = await series(4);
    await transitionStatus(db, { projectId: dates[2].id, to: 'archived', actorUserId: 'u1' });
    const before = (await statusChanges()).length;

    const published = await publishSeries(db, { seriesId, actorUserId: 'u1' });

    expect(published.map((p) => p.id)).toEqual([dates[0].id, dates[1].id, dates[3].id]);
    expect(published.every((p) => p.status === 'published' && p.publishedAt instanceof Date)).toBe(true);
    expect((await statusOf(dates[2].id)).status).toBe('archived');
    expect((await statusOf(dates[2].id)).publishedAt).toBeNull();
    for (const i of [0, 1, 3]) expect((await statusOf(dates[i].id)).status).toBe('published');
    const changes = (await statusChanges()).filter((c) => JSON.parse(c.diff).to === 'published');
    expect(changes).toHaveLength(3);
    expect((await statusChanges()).length - before).toBe(3);
    expect(changes.map((c) => c.entityId).sort()).toEqual([dates[0].id, dates[1].id, dates[3].id].sort());
    for (const c of changes) {
      expect(c.actorUserId).toBe('u1');
      expect(JSON.parse(c.diff)).toEqual({ from: 'draft', to: 'published' });
    }
  });

  it('publishSeries leaves already published dates (and their publishedAt) untouched', async () => {
    const { seriesId, dates } = await series(2);
    const first = await transitionStatus(db, { projectId: dates[0].id, to: 'published', actorUserId: 'u1' });
    const published = await publishSeries(db, { seriesId, actorUserId: 'u1' });
    expect(published.map((p) => p.id)).toEqual([dates[1].id]);
    expect((await statusOf(dates[0].id)).publishedAt).toEqual(first.publishedAt);
  });

  it('publishSeries publishes nothing when one draft date cannot be published', async () => {
    const { seriesId, dates } = await series(4);
    await db.delete(schema.eventDetails).where(eq(schema.eventDetails.projectId, dates[2].id));
    const before = (await statusChanges()).length;

    await expect(publishSeries(db, { seriesId, actorUserId: 'u1' })).rejects.toBeInstanceOf(IncompleteEventError);

    for (const d of dates) expect(await statusOf(d.id)).toMatchObject({ status: 'draft', publishedAt: null });
    expect(await statusChanges()).toHaveLength(before);
  });

  it('listSeriesDates returns every date with its details, ordered by seriesIndex', async () => {
    const { seriesId, dates } = await series(3);
    // Reverse the positions so insertion order and index order differ.
    for (const [i, d] of dates.entries()) {
      await db.update(schema.project).set({ seriesIndex: 3 - i }).where(eq(schema.project.id, d.id));
    }
    const listed = await listSeriesDates(db, seriesId);
    expect(listed.map((r) => r.project.id)).toEqual([dates[2].id, dates[1].id, dates[0].id]);
    expect(listed.map((r) => r.details.projectId)).toEqual([dates[2].id, dates[1].id, dates[0].id]);
    expect(await listSeriesDates(db, 'no-such-series')).toEqual([]);
  });

  it('assertCanPublishSeries refuses an actor who does not lead every draft date', async () => {
    const { seriesId, dates } = await series(3);
    await db.insert(schema.projectMember).values([
      { projectId: dates[0].id, userId: 'u2', role: 'lead' }, { projectId: dates[1].id, userId: 'u2', role: 'lead' },
      { projectId: dates[2].id, userId: 'u2', role: 'cocreator' },
    ]);
    await expect(assertCanPublishSeries(db, seriesId, u1)).resolves.toBeUndefined();
    await expect(assertCanPublishSeries(db, seriesId, admin)).resolves.toBeUndefined();
    await expect(assertCanPublishSeries(db, seriesId, u2)).rejects.toBeInstanceOf(NotAuthorizedError);
    await expect(assertCanPublishSeries(db, seriesId, stranger)).rejects.toBeInstanceOf(NotAuthorizedError);
    // Only draft dates count: once the date u2 does not lead is published, u2 may publish the rest.
    await transitionStatus(db, { projectId: dates[2].id, to: 'published', actorUserId: 'u1' });
    await expect(assertCanPublishSeries(db, seriesId, u2)).resolves.toBeUndefined();
  });

  it('submitEventForm publishSeries by a public member saves this date, then publishes every draft date', async () => {
    const { dates } = await series(3);
    const v = values({ areaIds: [], title: 'Knitting night' });
    v.details = { ...v.details, startsAt: new Date('2026-12-17T18:00:00Z'), endsAt: new Date('2026-12-17T20:00:00Z') };
    const res = await submitEventForm(db, { projectId: dates[1].id, values: v, actorUserId: 'u1', intent: 'publishSeries', isPublicMember: true });
    expect(res).toMatchObject({ published: true, publishedCount: 3, needsConsent: false });
    expect(await statusOf(dates[1].id)).toMatchObject({ status: 'published', title: 'Knitting night' });
    expect(await statusOf(dates[0].id)).toMatchObject({ status: 'published', title: 'Knitting evening' });
    expect((await statusOf(dates[2].id)).status).toBe('published');
  });

  it('submitEventForm publishSeries by a private member saves this date but publishes nothing', async () => {
    const { dates } = await series(3);
    const v = values({ areaIds: [], title: 'Knitting night' });
    v.details = { ...v.details, startsAt: new Date('2026-12-17T18:00:00Z'), endsAt: new Date('2026-12-17T20:00:00Z') };
    const res = await submitEventForm(db, { projectId: dates[1].id, values: v, actorUserId: 'u1', intent: 'publishSeries', isPublicMember: false });
    expect(res).toMatchObject({ published: false, needsConsent: true });
    expect(await statusOf(dates[1].id)).toMatchObject({ status: 'draft', title: 'Knitting night' });
    for (const d of dates) expect((await statusOf(d.id)).status).toBe('draft');
  });

  it('submitEventForm publishSeries on a one-off event changes nothing', async () => {
    const [p] = await db.insert(schema.project).values({ id: 'solo', slug: 'solo', title: 'Solo', kind: 'event', ownerUserId: 'u1' }).returning();
    await expect(submitEventForm(db, { projectId: p.id, values: values({ areaIds: [] }), actorUserId: 'u1', intent: 'publishSeries', isPublicMember: true }))
      .rejects.toThrow(/not part of a series/);
    expect(await statusOf('solo')).toMatchObject({ status: 'draft', title: 'Solo' });
  });

  describe('seriesPublishChoice', () => {
    it('offers "publish all" with the draft count to a lead of every draft date and to an admin', async () => {
      const { dates } = await series(3);
      expect(await seriesPublishChoice(db, dates[1], u1)).toEqual({ canPublishAll: true, draftCount: 3 });
      expect(await seriesPublishChoice(db, dates[1], admin)).toEqual({ canPublishAll: true, draftCount: 3 });
    });

    it('does not offer it (and gives no count) to a lead of only this date', async () => {
      const { dates } = await series(3);
      await db.insert(schema.projectMember).values({ projectId: dates[0].id, userId: 'u2', role: 'lead' });
      expect(await seriesPublishChoice(db, dates[0], u2)).toEqual({ canPublishAll: false, draftCount: 0 });
    });

    it('counts only the draft dates: an archived date is left out', async () => {
      const { dates } = await series(3);
      await transitionStatus(db, { projectId: dates[2].id, to: 'archived', actorUserId: 'u1' });
      expect(await seriesPublishChoice(db, dates[0], u1)).toEqual({ canPublishAll: true, draftCount: 2 });
    });

    it('does not offer it for a one-off event or a date that is not a draft', async () => {
      const { dates } = await series(2);
      const [solo] = await db.insert(schema.project).values({ id: 'solo', slug: 'solo', title: 'Solo', kind: 'event', ownerUserId: 'u1' }).returning();
      await db.insert(schema.projectMember).values({ projectId: 'solo', userId: 'u1', role: 'lead' });
      expect(await seriesPublishChoice(db, solo, u1)).toEqual({ canPublishAll: false, draftCount: 0 });
      const published = await transitionStatus(db, { projectId: dates[0].id, to: 'published', actorUserId: 'u1' });
      expect(await seriesPublishChoice(db, published, u1)).toEqual({ canPublishAll: false, draftCount: 0 });
    });

    it('does not offer "publish all" when this is the only draft date left (never "Publish all 1 dates")', async () => {
      const { dates } = await series(2);
      await transitionStatus(db, { projectId: dates[1].id, to: 'published', actorUserId: 'u1' });
      expect(await seriesPublishChoice(db, dates[0], u1)).toEqual({ canPublishAll: false, draftCount: 0 });
    });
  });

  describe('upcomingEditChoice', () => {
    it('offers the checkbox with the number of later live dates to someone who may edit them all', async () => {
      const { dates } = await series(4);
      await transitionStatus(db, { projectId: dates[3].id, to: 'archived', actorUserId: 'u1' });
      expect(await upcomingEditChoice(db, dates[0], u1)).toEqual({ canApply: true, count: 2 });
      expect(await upcomingEditChoice(db, dates[0], admin)).toEqual({ canApply: true, count: 2 });
    });

    it('does not offer it on the last live date, to someone missing a later date, or for a one-off event', async () => {
      const { dates } = await series(3);
      expect(await upcomingEditChoice(db, dates[2], u1)).toEqual({ canApply: false, count: 0 });
      await db.insert(schema.projectMember).values([{ projectId: dates[0].id, userId: 'u2', role: 'cocreator' }, { projectId: dates[1].id, userId: 'u2', role: 'cocreator' }]);
      expect(await upcomingEditChoice(db, dates[0], u2)).toEqual({ canApply: false, count: 0 });
      const [solo] = await db.insert(schema.project).values({ id: 'solo', slug: 'solo', title: 'Solo', kind: 'event', ownerUserId: 'u1' }).returning();
      expect(await upcomingEditChoice(db, solo, admin)).toEqual({ canApply: false, count: 0 });
    });
  });

  describe('cancelRestChoice', () => {
    it('counts the dates to cancel and to archive and the distinct people to e-mail', async () => {
      const { dates } = await series(4);
      for (const d of dates.slice(0, 3)) await transitionStatus(db, { projectId: d.id, to: 'published', actorUserId: 'u1' });
      await db.insert(schema.eventSignup).values([
        { eventProjectId: dates[1].id, userId: 'u2', seats: 1, status: 'going' },
        { eventProjectId: dates[2].id, userId: 'u2', seats: 1, status: 'waitlist' },
        { eventProjectId: dates[2].id, userId: 'stranger', seats: 1, status: 'going' },
        { eventProjectId: dates[0].id, userId: 'admin', seats: 1, status: 'going' }, // date 1: not affected
        { eventProjectId: dates[1].id, userId: 'admin', seats: 1, status: 'cancelled' }, // self-cancelled: not told
      ]);
      expect(await cancelRestChoice(db, dates[1], u1)).toEqual({ canCancel: true, cancelCount: 2, archiveCount: 1, peopleCount: 2 });
    });

    it('is not offered to someone who does not manage every affected date, nor for a one-off event or when nothing is left', async () => {
      const { dates } = await series(2);
      await db.insert(schema.projectMember).values({ projectId: dates[0].id, userId: 'u2', role: 'lead' });
      const no = { canCancel: false, cancelCount: 0, archiveCount: 0, peopleCount: 0 };
      expect(await cancelRestChoice(db, dates[0], u2)).toEqual(no);
      const last = await transitionStatus(db, { projectId: dates[1].id, to: 'archived', actorUserId: 'u1' }); // the last date, nothing live from here on
      expect(await cancelRestChoice(db, last, u1)).toEqual(no);
      const [solo] = await db.insert(schema.project).values({ id: 'solo', slug: 'solo', title: 'Solo', kind: 'event', status: 'published', ownerUserId: 'u1' }).returning();
      expect(await cancelRestChoice(db, solo, admin)).toEqual(no);
    });
  });

  describe('assertSeriesPublishable', () => {
    it('passes for a lead of every draft date on a draft series date', async () => {
      const { dates } = await series(2);
      await expect(assertSeriesPublishable(db, dates[0], u1)).resolves.toBe(dates[0].seriesId);
    });

    it('refuses a closed date and a one-off event', async () => {
      const { dates } = await series(2);
      await transitionStatus(db, { projectId: dates[0].id, to: 'published', actorUserId: 'u1' });
      const closed = await transitionStatus(db, { projectId: dates[0].id, to: 'closed', actorUserId: 'u1' });
      await expect(assertSeriesPublishable(db, closed, u1)).rejects.toBeInstanceOf(InvalidTransitionError);
      const [solo] = await db.insert(schema.project).values({ id: 'solo', slug: 'solo', title: 'Solo', kind: 'event', ownerUserId: 'u1' }).returning();
      await db.insert(schema.projectMember).values({ projectId: 'solo', userId: 'u1', role: 'lead' });
      await expect(assertSeriesPublishable(db, solo, u1)).rejects.toBeInstanceOf(NotInSeriesError);
    });

    it('refuses someone without manage on this date or on another draft date', async () => {
      const { dates } = await series(2);
      await db.insert(schema.projectMember).values({ projectId: dates[0].id, userId: 'u2', role: 'lead' });
      await expect(assertSeriesPublishable(db, dates[0], u2)).rejects.toBeInstanceOf(NotAuthorizedError);
      await expect(assertSeriesPublishable(db, dates[1], stranger)).rejects.toBeInstanceOf(NotAuthorizedError);
    });
  });

  describe('listVisibleSeriesDates', () => {
    // Dates: 1 published (the page being viewed), 2 draft, 3 cancelled, 4 archived, 5 closed.
    async function mixed() {
      const { dates } = await series(5);
      const to = (i: number, s: 'published' | 'cancelled' | 'archived' | 'closed') => transitionStatus(db, { projectId: dates[i].id, to: s, actorUserId: 'u1' });
      await to(0, 'published');
      await to(2, 'published'); await to(2, 'cancelled');
      await to(3, 'archived');
      await to(4, 'published'); await to(4, 'closed');
      await db.insert(schema.projectMember).values(dates.map((d) => ({ projectId: d.id, userId: 'u2', role: 'cocreator' as const })));
      return dates;
    }
    const ids = (rows: { project: { id: string } }[]) => rows.map((r) => r.project.id);

    it('shows a member who is not an organiser only the published and closed other dates', async () => {
      const dates = await mixed();
      expect(ids(await listVisibleSeriesDates(db, dates[0], stranger))).toEqual([dates[4].id]);
    });

    it('shows a co-organiser drafts too, but not cancelled or archived dates', async () => {
      const dates = await mixed();
      expect(ids(await listVisibleSeriesDates(db, dates[0], u2))).toEqual([dates[1].id, dates[4].id]);
    });

    it('shows a lead and an admin every other date, never the one being viewed', async () => {
      const dates = await mixed();
      const others = [dates[1].id, dates[2].id, dates[3].id, dates[4].id];
      expect(ids(await listVisibleSeriesDates(db, dates[0], u1))).toEqual(others);
      expect(ids(await listVisibleSeriesDates(db, dates[0], admin))).toEqual(others);
    });

    it('is empty for a one-off event', async () => {
      const [p] = await db.insert(schema.project).values({ id: 'solo', slug: 'solo', title: 'Solo', kind: 'event', ownerUserId: 'u1' }).returning();
      expect(await listVisibleSeriesDates(db, p, u1)).toEqual([]);
    });
  });
});
