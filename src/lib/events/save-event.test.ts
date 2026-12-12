import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import { listEventAreas, syncEventAreas } from '@/lib/areas/booking-service';
import { InvalidCapacityError } from '@/lib/events/details-service';
import { combineStockholmDateAndTime } from '@/lib/timezone';
import type { EventFormValues } from './event-form';
import { UpcomingEditNotAllowedError } from '@/lib/projects/authorization';
import { createEventSeries, InvalidTransitionError, NotInSeriesError } from '@/lib/projects/service';
import { InvalidEventSpanError, saveAndPublishEvent, saveEvent, submitEventForm } from './save-event';
import { insertAreas } from '@/lib/areas/service';

const oldFrom = combineStockholmDateAndTime('2026-12-07', '19:00');
const oldTo = combineStockholmDateAndTime('2026-12-07', '20:30');
const newFrom = combineStockholmDateAndTime('2026-12-10', '19:00');
const newTo = combineStockholmDateAndTime('2026-12-10', '20:30');
const setupFrom = combineStockholmDateAndTime('2026-12-06', '10:00');
const setupTo = combineStockholmDateAndTime('2026-12-07', '21:00');

function values(overrides: Partial<EventFormValues> = {}, details: Partial<EventFormValues['details']> = {}): EventFormValues {
  return {
    title: 'Winter supper',
    summary: 'Soup and bread',
    body: 'Bring a bowl.',
    projectGroupId: null,
    areaIds: ['kitchen', 'hall'],
    repeat: null,
    ...overrides,
    details: {
      startsAt: newFrom, endsAt: newTo, hasCapacityLimit: false, capacity: null,
      signupOpensAt: null, signupClosesAt: null, priceSek: 0, priceNote: null, contactNote: null,
      showSignupsToParticipants: false, onlineUrl: null,
      ...details,
    },
  };
}

describe('saveEvent and syncEventAreas', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
    await insertAreas(db, [
      { id: 'kitchen', name: 'Kitchen' }, { id: 'hall', name: 'Hall' }, { id: 'yard', name: 'Yard' },
    ]);
    await db.insert(schema.projectGroup).values({ id: 'g1', name: 'Kitchen group' });
    await db.insert(schema.project).values([
      { id: 'e1', slug: 'e1', title: 'Old title', summary: 'Old', kind: 'event', status: 'draft', ownerUserId: 'u1' },
      { id: 'e2', slug: 'e2', title: 'Other event', kind: 'event', status: 'published', ownerUserId: 'u1' },
    ]);
    await db.insert(schema.eventDetails).values({ projectId: 'e1', startsAt: oldFrom, endsAt: oldTo, hasCapacityLimit: false, capacity: null });
    await db.insert(schema.eventArea).values([
      { id: 'b-kitchen', eventProjectId: 'e1', areaId: 'kitchen', from: oldFrom, to: oldTo },
      { id: 'b-hall', eventProjectId: 'e1', areaId: 'hall', from: setupFrom, to: setupTo, setupNote: 'Setup the day before' },
      { id: 'b-yard', eventProjectId: 'e1', areaId: 'yard', from: oldFrom, to: oldTo },
    ]);
  });

  const booking = async (id: string) => (await db.select().from(schema.eventArea).where(eq(schema.eventArea.id, id)))[0];

  it('removes the booking of an area that is no longer in areaIds', async () => {
    await saveEvent(db, { projectId: 'e1', values: values({ areaIds: ['kitchen', 'hall'] }) });
    expect(await booking('b-yard')).toBeUndefined();
    expect((await listEventAreas(db, 'e1')).map((b) => b.areaId).sort()).toEqual(['hall', 'kitchen']);
  });

  it('moves a booking that matched the old event span when the event moves from 7 to 10 Dec', async () => {
    await saveEvent(db, { projectId: 'e1', values: values() });
    const moved = await booking('b-kitchen');
    expect(moved.from).toEqual(newFrom);
    expect(moved.to).toEqual(newTo);
  });

  it('leaves a booking with a custom setup span unchanged', async () => {
    await saveEvent(db, { projectId: 'e1', values: values() });
    const hall = await booking('b-hall');
    expect(hall.from).toEqual(setupFrom);
    expect(hall.to).toEqual(setupTo);
    expect(hall.setupNote).toBe('Setup the day before');
  });

  it('saves title, summary, body, group and details', async () => {
    await saveEvent(db, { projectId: 'e1', values: values({ projectGroupId: 'g1' }, { hasCapacityLimit: true, capacity: 12 }) });
    const [project] = await db.select().from(schema.project).where(eq(schema.project.id, 'e1'));
    expect(project).toMatchObject({ title: 'Winter supper', summary: 'Soup and bread', body: 'Bring a bowl.', projectGroupId: 'g1' });
    const [details] = await db.select().from(schema.eventDetails).where(eq(schema.eventDetails.projectId, 'e1'));
    expect(details).toMatchObject({ startsAt: newFrom, endsAt: newTo, capacity: 12 });
  });

  it('saves, changes and clears the online link', async () => {
    const online = async () => (await db.select().from(schema.eventDetails).where(eq(schema.eventDetails.projectId, 'e1')))[0].onlineUrl;
    await saveEvent(db, { projectId: 'e1', values: values({}, { onlineUrl: 'https://meet.jit.si/alversjo' }) });
    expect(await online()).toBe('https://meet.jit.si/alversjo');
    await saveEvent(db, { projectId: 'e1', values: values({}, { onlineUrl: null }) });
    expect(await online()).toBeNull();
  });

  it('books newly selected areas for the new span and reports overlaps', async () => {
    await db.insert(schema.eventArea).values({ id: 'b-other', eventProjectId: 'e2', areaId: 'yard', from: newFrom, to: newTo });
    await db.delete(schema.eventArea).where(eq(schema.eventArea.id, 'b-yard'));
    const { overlaps } = await saveEvent(db, { projectId: 'e1', values: values({ areaIds: ['kitchen', 'hall', 'yard'] }) });
    const yard = (await listEventAreas(db, 'e1')).find((b) => b.areaId === 'yard')!;
    expect(yard.from).toEqual(newFrom);
    expect(yard.to).toEqual(newTo);
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]).toMatchObject({ eventProjectId: 'e2', eventTitle: 'Other event' });
  });

  it('reports overlaps for bookings moved onto a span another event already uses', async () => {
    await db.insert(schema.eventArea).values({ id: 'b-other', eventProjectId: 'e2', areaId: 'kitchen', from: newFrom, to: newTo });
    const { overlaps } = await saveEvent(db, { projectId: 'e1', values: values() });
    expect(overlaps.map((o) => o.eventAreaId)).toEqual(['b-other']);
  });

  it('does not repeat overlap warnings for bookings that did not change', async () => {
    await db.insert(schema.eventArea).values({ id: 'b-other', eventProjectId: 'e2', areaId: 'kitchen', from: oldFrom, to: oldTo });
    const { overlaps } = await saveEvent(db, { projectId: 'e1', values: values({}, { startsAt: oldFrom, endsAt: oldTo }) });
    expect(overlaps).toEqual([]);
  });

  it('rolls everything back when the details are invalid: the title stays unchanged', async () => {
    await expect(saveEvent(db, { projectId: 'e1', values: values({}, { hasCapacityLimit: true, capacity: null }) }))
      .rejects.toBeInstanceOf(InvalidCapacityError);
    const [project] = await db.select().from(schema.project).where(eq(schema.project.id, 'e1'));
    expect(project.title).toBe('Old title');
    expect((await booking('b-yard'))).toBeDefined();
  });

  it('rejects an end that is not after the start, writing nothing', async () => {
    await expect(saveEvent(db, { projectId: 'e1', values: values({}, { startsAt: newTo, endsAt: newFrom }) }))
      .rejects.toBeInstanceOf(InvalidEventSpanError);
    const [project] = await db.select().from(schema.project).where(eq(schema.project.id, 'e1'));
    expect(project.title).toBe('Old title');
  });

  it('syncEventAreas with no old span moves nothing and books new areas', async () => {
    const { overlaps } = await db.transaction((tx) => syncEventAreas(tx, {
      eventProjectId: 'e1', areaIds: ['kitchen'], oldSpan: null, newSpan: { from: newFrom, to: newTo },
    }));
    expect(overlaps).toEqual([]);
    const rows = await listEventAreas(db, 'e1');
    expect(rows.map((b) => b.id)).toEqual(['b-kitchen']);
    expect(rows[0].from).toEqual(oldFrom);
  });

  const project = async (id: string) => (await db.select().from(schema.project).where(eq(schema.project.id, id)))[0];

  it('saveAndPublishEvent saves the new title, date and areas, then publishes', async () => {
    await saveAndPublishEvent(db, { projectId: 'e1', values: values({ title: 'New title', areaIds: ['kitchen'] }), actorUserId: 'u1' });
    const p = await project('e1');
    expect(p.status).toBe('published');
    expect(p.title).toBe('New title');
    const [d] = await db.select().from(schema.eventDetails).where(eq(schema.eventDetails.projectId, 'e1'));
    expect(d.startsAt).toEqual(newFrom);
    expect((await listEventAreas(db, 'e1')).map((b) => b.areaId)).toEqual(['kitchen']);
  });

  it('saveAndPublishEvent publishes nothing when saving fails', async () => {
    await expect(saveAndPublishEvent(db, {
      projectId: 'e1', values: values({ title: 'New title' }, { startsAt: newTo, endsAt: newFrom }), actorUserId: 'u1',
    })).rejects.toBeInstanceOf(InvalidEventSpanError);
    const p = await project('e1');
    expect(p.status).toBe('draft');
    expect(p.title).toBe('Old title');
  });

  it('saveAndPublishEvent saves nothing when the event cannot be published', async () => {
    await db.update(schema.project).set({ status: 'archived' }).where(eq(schema.project.id, 'e1'));
    await expect(saveAndPublishEvent(db, { projectId: 'e1', values: values({ title: 'New title' }), actorUserId: 'u1' }))
      .rejects.toBeInstanceOf(InvalidTransitionError);
    const p = await project('e1');
    expect(p.status).toBe('archived');
    expect(p.title).toBe('Old title');
  });

  it('submitEventForm: Publish by a private member saves the content but leaves the event a draft', async () => {
    const res = await submitEventForm(db, { projectId: 'e1', values: values({ title: 'New title' }), actorUserId: 'u1', intent: 'publish', isPublicMember: false });
    expect(res).toMatchObject({ published: false, needsConsent: true });
    const p = await project('e1');
    expect(p.status).toBe('draft');
    expect(p.title).toBe('New title');
  });

  it('submitEventForm: Publish by a public member saves and publishes', async () => {
    const res = await submitEventForm(db, { projectId: 'e1', values: values({ title: 'New title' }), actorUserId: 'u1', intent: 'publish', isPublicMember: true });
    expect(res).toMatchObject({ published: true, needsConsent: false });
    const p = await project('e1');
    expect(p.status).toBe('published');
    expect(p.title).toBe('New title');
  });

  it('submitEventForm: Save never publishes', async () => {
    const res = await submitEventForm(db, { projectId: 'e1', values: values({ title: 'New title' }), actorUserId: 'u1', intent: 'save', isPublicMember: true });
    expect(res).toMatchObject({ published: false, needsConsent: false });
    expect((await project('e1')).status).toBe('draft');
  });
});

describe('saveEvent with applyToUpcoming (series dates)', () => {
  let db: Db;
  let dates: { id: string; startsAt: Date; endsAt: Date; signupOpensAt: Date | null }[];
  const weekly4 = { freq: 'weekly', count: 4 } as const;

  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values([{ id: 'u1', email: 'u1@example.org' }, { id: 'u2', email: 'u2@example.org' }]);
    await insertAreas(db, [{ id: 'kitchen', name: 'Kitchen' }, { id: 'hall', name: 'Hall' }]);
    const created = await createEventSeries(db, {
      ownerUserId: 'u1', rule: weekly4,
      values: values({ title: 'Knitting', areaIds: ['kitchen'], repeat: weekly4 }, { signupOpensAt: combineStockholmDateAndTime('2026-12-08', '09:00') }),
    });
    dates = [];
    for (const p of created) {
      const [d] = await db.select().from(schema.eventDetails).where(eq(schema.eventDetails.projectId, p.id));
      dates.push({ id: p.id, startsAt: d.startsAt, endsAt: d.endsAt, signupOpensAt: d.signupOpensAt });
    }
  });

  const projectOf = async (id: string) => (await db.select().from(schema.project).where(eq(schema.project.id, id)))[0];
  const detailsOf = async (id: string) => (await db.select().from(schema.eventDetails).where(eq(schema.eventDetails.projectId, id)))[0];
  /** The edit form of date `i` (0-based) with its own times and the given changes. */
  const formFor = (i: number, overrides: Partial<EventFormValues> = {}, details: Partial<EventFormValues['details']> = {}) =>
    values({ title: 'Knitting', areaIds: ['kitchen'], ...overrides }, { startsAt: dates[i].startsAt, endsAt: dates[i].endsAt, signupOpensAt: dates[i].signupOpensAt, ...details });

  it('applies a new title and texts from date 2 of 4 to dates 2-4, not date 1, keeping their own times', async () => {
    const res = await saveEvent(db, {
      projectId: dates[1].id, applyToUpcoming: true, actorUserId: 'u1',
      values: formFor(1, { title: 'Yarn night', summary: 'New summary', body: 'New body' }, {
        hasCapacityLimit: true, capacity: 8, priceSek: 5000, priceNote: 'swish', contactNote: 'call', onlineUrl: 'https://meet.example.org/yarn',
      }),
    });
    expect(res.upcomingCount).toBe(2);
    expect((await projectOf(dates[0].id)).title).toBe('Knitting');
    for (const i of [1, 2, 3]) {
      expect(await projectOf(dates[i].id)).toMatchObject({ title: 'Yarn night', summary: 'New summary', body: 'New body' });
      const d = await detailsOf(dates[i].id);
      expect(d).toMatchObject({ hasCapacityLimit: true, capacity: 8, priceSek: 5000, priceNote: 'swish', contactNote: 'call', onlineUrl: 'https://meet.example.org/yarn' });
      expect(d.startsAt).toEqual(dates[i].startsAt);
      expect(d.endsAt).toEqual(dates[i].endsAt);
      expect(d.signupOpensAt).toEqual(dates[i].signupOpensAt);
    }
    expect(await detailsOf(dates[0].id)).toMatchObject({ capacity: null, priceSek: 0, onlineUrl: null });
  });

  it('skips a cancelled date 3 and an archived date', async () => {
    await db.update(schema.project).set({ status: 'cancelled' }).where(eq(schema.project.id, dates[2].id));
    await db.update(schema.project).set({ status: 'archived' }).where(eq(schema.project.id, dates[3].id));
    const res = await saveEvent(db, { projectId: dates[0].id, applyToUpcoming: true, actorUserId: 'u1', values: formFor(0, { title: 'Yarn night' }) });
    expect(res.upcomingCount).toBe(1);
    expect((await projectOf(dates[1].id)).title).toBe('Yarn night');
    expect((await projectOf(dates[2].id)).title).toBe('Knitting');
    expect((await projectOf(dates[3].id)).title).toBe('Knitting');
  });

  it('applies to published and closed dates too', async () => {
    await db.update(schema.project).set({ status: 'published' }).where(eq(schema.project.id, dates[2].id));
    await db.update(schema.project).set({ status: 'closed' }).where(eq(schema.project.id, dates[3].id));
    await saveEvent(db, { projectId: dates[1].id, applyToUpcoming: true, actorUserId: 'u1', values: formFor(1, { title: 'Yarn night' }) });
    expect((await projectOf(dates[2].id)).title).toBe('Yarn night');
    expect((await projectOf(dates[3].id)).title).toBe('Yarn night');
  });

  it('applies the area choice, booking each later date for its own span', async () => {
    await saveEvent(db, { projectId: dates[1].id, applyToUpcoming: true, actorUserId: 'u1', values: formFor(1, { areaIds: ['hall'] }) });
    expect((await listEventAreas(db, dates[0].id)).map((b) => b.areaId)).toEqual(['kitchen']);
    for (const i of [1, 2, 3]) {
      const rows = await listEventAreas(db, dates[i].id);
      expect(rows.map((b) => b.areaId)).toEqual(['hall']);
      expect(rows[0].from).toEqual(dates[i].startsAt);
      expect(rows[0].to).toEqual(dates[i].endsAt);
    }
  });

  it('without the flag only this date changes', async () => {
    const res = await saveEvent(db, { projectId: dates[1].id, values: formFor(1, { title: 'Yarn night' }) });
    expect(res.upcomingCount).toBe(0);
    expect((await projectOf(dates[2].id)).title).toBe('Knitting');
  });

  it('refuses and changes nothing when the actor may not edit one of the later dates', async () => {
    await db.insert(schema.projectMember).values([
      { projectId: dates[1].id, userId: 'u2', role: 'cocreator' }, { projectId: dates[2].id, userId: 'u2', role: 'cocreator' },
    ]);
    await expect(saveEvent(db, { projectId: dates[1].id, applyToUpcoming: true, actorUserId: 'u2', values: formFor(1, { title: 'Yarn night', areaIds: ['hall'] }) }))
      .rejects.toBeInstanceOf(UpcomingEditNotAllowedError);
    for (const d of dates) expect((await projectOf(d.id)).title).toBe('Knitting');
    expect((await listEventAreas(db, dates[1].id)).map((b) => b.areaId)).toEqual(['kitchen']);
  });

  it('lets a co-creator of every affected date apply (the edit permission)', async () => {
    await db.insert(schema.projectMember).values([1, 2, 3].map((i) => ({ projectId: dates[i].id, userId: 'u2', role: 'cocreator' as const })));
    await saveEvent(db, { projectId: dates[1].id, applyToUpcoming: true, actorUserId: 'u2', values: formFor(1, { title: 'Yarn night' }) });
    expect((await projectOf(dates[3].id)).title).toBe('Yarn night');
  });

  it('refuses the flag on an event that is not part of a series, changing nothing', async () => {
    await db.insert(schema.project).values({ id: 'solo', slug: 'solo', title: 'Solo', kind: 'event', status: 'draft', ownerUserId: 'u1' });
    await expect(saveEvent(db, { projectId: 'solo', applyToUpcoming: true, actorUserId: 'u1', values: values({ title: 'Changed' }) }))
      .rejects.toBeInstanceOf(NotInSeriesError);
    expect((await projectOf('solo')).title).toBe('Solo');
  });

  it('submitEventForm passes the flag through', async () => {
    await submitEventForm(db, {
      projectId: dates[1].id, values: formFor(1, { title: 'Yarn night' }), actorUserId: 'u1', intent: 'save', isPublicMember: true, applyToUpcoming: true,
    });
    expect((await projectOf(dates[3].id)).title).toBe('Yarn night');
  });
});
