import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import type { EventFormValues } from '@/lib/events/event-form';
import { InvalidSeriesError, type SeriesRule } from '@/lib/events/series-dates';
import { createEventSeries, EventCreationBlockedError } from './service';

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
    await db.insert(schema.area).values({ id: 'a1', name: 'Kitchen' });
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
