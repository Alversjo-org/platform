import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import type { Project } from '@/db/schema';
import { SeriesCancelNotAllowedError } from '@/lib/projects/authorization';
import { createEventSeries, InvalidTransitionError, NotInSeriesError, transitionStatus } from '@/lib/projects/service';
import { combineStockholmDateAndTime } from '@/lib/timezone';
import { cancelEvent, cancelRestOfSeries, countActiveSignups, listReinvitable, markReinvited } from './cancellation';
import type { EventFormValues } from './event-form';
import { formatSeriesDate } from './format';
import { cancelSignup, signUp } from './signup-service';
import { backOnNotice, cancelledNotice, joinEventDates } from './notices';

describe('cancellation', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values([
      { id: 'owner', email: 'owner@example.org' }, { id: 'a', email: 'a@example.org' },
      { id: 'b', email: 'b@example.org' }, { id: 'c', email: 'c@example.org' },
    ]);
    await db.insert(schema.project).values({ id: 'e1', slug: 'e1', title: 'Test event', kind: 'event', ownerUserId: 'owner', status: 'published', publishedAt: new Date() });
    await db.insert(schema.eventDetails).values({
      projectId: 'e1', startsAt: new Date('2099-06-20T10:00:00Z'), endsAt: new Date('2099-06-20T18:00:00Z'), hasCapacityLimit: true, capacity: 1,
    });
    await signUp(db, { eventProjectId: 'e1', userId: 'a', seats: 1, note: null }); // going
    await signUp(db, { eventProjectId: 'e1', userId: 'b', seats: 1, note: null }); // waitlist
    await signUp(db, { eventProjectId: 'e1', userId: 'c', seats: 1, note: null }); // waitlist
    await cancelSignup(db, { eventProjectId: 'e1', userId: 'c' }); // self-cancelled
  });

  const status = async (userId: string) => (await db.select().from(schema.eventSignup)
    .where(and(eq(schema.eventSignup.eventProjectId, 'e1'), eq(schema.eventSignup.userId, userId))))[0].status;

  async function cancelRestorePublish() {
    const res = await cancelEvent(db, { projectId: 'e1', actorUserId: 'owner' });
    await transitionStatus(db, { projectId: 'e1', to: 'draft', actorUserId: 'owner' });
    await transitionStatus(db, { projectId: 'e1', to: 'published', actorUserId: 'owner' });
    return res;
  }

  it('cancels, clearing exactly the going and waitlist sign-ups', async () => {
    const { project, cleared } = await cancelEvent(db, { projectId: 'e1', actorUserId: 'owner' });
    expect(project.status).toBe('cancelled');
    expect(cleared.map((c) => c.userId).sort()).toEqual(['a', 'b']);
    expect(cleared.find((c) => c.userId === 'a')?.email).toBe('a@example.org');
    expect(await status('a')).toBe('event_cancelled');
    expect(await status('b')).toBe('event_cancelled');
    expect(await status('c')).toBe('cancelled');
  });

  it('counts the going and waitlist sign-ups a cancel would clear', async () => {
    expect(await countActiveSignups(db, 'e1')).toBe(2);
    await cancelEvent(db, { projectId: 'e1', actorUserId: 'owner' });
    expect(await countActiveSignups(db, 'e1')).toBe(0);
  });

  it('a second cancel throws and clears nothing more', async () => {
    await cancelEvent(db, { projectId: 'e1', actorUserId: 'owner' });
    await expect(cancelEvent(db, { projectId: 'e1', actorUserId: 'owner' })).rejects.toBeInstanceOf(InvalidTransitionError);
  });

  it('lists re-invitable members only while published, never self-cancelled ones', async () => {
    await cancelEvent(db, { projectId: 'e1', actorUserId: 'owner' });
    expect(await listReinvitable(db, 'e1')).toEqual([]); // still cancelled
    await transitionStatus(db, { projectId: 'e1', to: 'draft', actorUserId: 'owner' });
    expect(await listReinvitable(db, 'e1')).toEqual([]);
    await transitionStatus(db, { projectId: 'e1', to: 'published', actorUserId: 'owner' });
    const list = await listReinvitable(db, 'e1');
    expect(list.map((r) => r.userId).sort()).toEqual(['a', 'b']);
  });

  it('markReinvited returns the rows the first time and nothing the second', async () => {
    await cancelRestorePublish();
    const ids = (await listReinvitable(db, 'e1')).map((r) => r.userId);
    const first = await markReinvited(db, { projectId: 'e1', userIds: ids });
    expect(first.map((r) => r.userId).sort()).toEqual(['a', 'b']);
    expect(first.find((r) => r.userId === 'a')?.email).toBe('a@example.org');
    expect(await markReinvited(db, { projectId: 'e1', userIds: ids })).toEqual([]);
    expect(await listReinvitable(db, 'e1')).toEqual([]);
  });

  it('markReinvited never touches a self-cancelled member', async () => {
    await cancelRestorePublish();
    expect(await markReinvited(db, { projectId: 'e1', userIds: ['c'] })).toEqual([]);
  });

  it('a re-invited member can sign up again', async () => {
    await cancelRestorePublish();
    await markReinvited(db, { projectId: 'e1', userIds: ['a'] });
    expect((await signUp(db, { eventProjectId: 'e1', userId: 'a', seats: 1, note: null })).status).toBe('going');
    expect(await status('a')).toBe('going');
    expect((await listReinvitable(db, 'e1')).map((r) => r.userId)).toEqual(['b']);
  });

  it('builds the notices', () => {
    const input = { title: 'Test event', when: 'Sat 20 Jun, 10:00', eventUrl: 'https://example.org/events/e1' };
    expect(cancelledNotice(input).subject).toBe('Test event on Sat 20 Jun, 10:00 has been cancelled');
    expect(backOnNotice(input).subject).toBe('Test event is back on');
    expect(backOnNotice(input).text.trimEnd().endsWith('Sign up again: https://example.org/events/e1')).toBe(true);
  });
});

describe('cancelRestOfSeries', () => {
  let db: Db;
  let d: Project[];
  const weekly5 = { freq: 'weekly', count: 5 } as const;
  const seriesValues: EventFormValues = {
    title: 'Knitting', summary: '', body: '', projectGroupId: null, areaIds: [], repeat: weekly5,
    details: {
      startsAt: combineStockholmDateAndTime('2099-12-10', '19:00'), endsAt: combineStockholmDateAndTime('2099-12-10', '20:30'),
      hasCapacityLimit: false, capacity: null, signupOpensAt: null, signupClosesAt: null,
      priceSek: 0, priceNote: null, contactNote: null, showSignupsToParticipants: false, onlineUrl: null,
    },
  };

  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values([
      { id: 'owner', email: 'owner@example.org' }, { id: 'u2', email: 'u2@example.org' }, { id: 'admin', email: 'admin@example.org' },
      { id: 'a', email: 'a@example.org' }, { id: 'b', email: 'b@example.org' }, { id: 'c', email: 'c@example.org' }, { id: 'e', email: 'e@example.org' },
    ]);
    await db.insert(schema.userRole).values({ userId: 'admin', role: 'admin' });
    d = await createEventSeries(db, { ownerUserId: 'owner', values: seriesValues, rule: weekly5 });
    for (const p of d.slice(0, 4)) await transitionStatus(db, { projectId: p.id, to: 'published', actorUserId: 'owner' }); // date 5 stays a draft
    await signUp(db, { eventProjectId: d[1].id, userId: 'a', seats: 1, note: null });
    await signUp(db, { eventProjectId: d[2].id, userId: 'a', seats: 1, note: null });
    await signUp(db, { eventProjectId: d[3].id, userId: 'b', seats: 1, note: null });
    await signUp(db, { eventProjectId: d[1].id, userId: 'c', seats: 1, note: null });
    await cancelSignup(db, { eventProjectId: d[1].id, userId: 'c' }); // self-cancelled
    await signUp(db, { eventProjectId: d[0].id, userId: 'e', seats: 1, note: null }); // date 1, untouched
  });

  const statusOf = async (id: string) => (await db.select().from(schema.project).where(eq(schema.project.id, id)))[0].status;
  const signupOf = async (projectId: string, userId: string) => (await db.select().from(schema.eventSignup)
    .where(and(eq(schema.eventSignup.eventProjectId, projectId), eq(schema.eventSignup.userId, userId))))[0].status;
  const dateOf = async (p: Project) => {
    const [row] = await db.select().from(schema.eventDetails).where(eq(schema.eventDetails.projectId, p.id));
    return formatSeriesDate(row.startsAt, row.endsAt);
  };

  it('from date 2: cancels published dates 2-4, archives the draft date 5, leaves date 1 alone', async () => {
    const res = await cancelRestOfSeries(db, { projectId: d[1].id, actorUserId: 'owner' });
    expect(res.cancelled.map((p) => p.id)).toEqual([d[1].id, d[2].id, d[3].id]);
    expect(res.cancelled.every((p) => p.status === 'cancelled')).toBe(true);
    expect(res.archived.map((p) => p.id)).toEqual([d[4].id]);
    expect(await statusOf(d[0].id)).toBe('published');
    expect(await statusOf(d[4].id)).toBe('archived');
    expect(await signupOf(d[0].id, 'e')).toBe('going');
    expect(await signupOf(d[1].id, 'a')).toBe('event_cancelled');
    expect(await signupOf(d[2].id, 'a')).toBe('event_cancelled');
  });

  it('lists each member once with all of their cancelled dates, and never a self-cancelled member', async () => {
    const { cleared } = await cancelRestOfSeries(db, { projectId: d[1].id, actorUserId: 'owner' });
    expect([...cleared].sort((x, y) => x.userId.localeCompare(y.userId))).toEqual([
      { userId: 'a', email: 'a@example.org', dates: [await dateOf(d[1]), await dateOf(d[2])] },
      { userId: 'b', email: 'b@example.org', dates: [await dateOf(d[3])] },
    ]);
    expect(await signupOf(d[1].id, 'c')).toBe('cancelled');
  });

  it('cancels a closed date too, clearing its sign-ups', async () => {
    await transitionStatus(db, { projectId: d[3].id, to: 'closed', actorUserId: 'owner' });
    const res = await cancelRestOfSeries(db, { projectId: d[1].id, actorUserId: 'owner' });
    expect(res.cancelled.map((p) => p.id)).toContain(d[3].id);
    expect(await signupOf(d[3].id, 'b')).toBe('event_cancelled');
  });

  it('skips a date that is already cancelled', async () => {
    await cancelEvent(db, { projectId: d[2].id, actorUserId: 'owner' });
    const res = await cancelRestOfSeries(db, { projectId: d[1].id, actorUserId: 'owner' });
    expect(res.cancelled.map((p) => p.id)).toEqual([d[1].id, d[3].id]);
    expect(res.cleared.find((m) => m.userId === 'a')?.dates).toEqual([await dateOf(d[1])]);
  });

  it('a second call throws InvalidTransitionError and clears or logs nothing more', async () => {
    await cancelRestOfSeries(db, { projectId: d[1].id, actorUserId: 'owner' });
    const logged = (await db.select().from(schema.decisionLog)).length;
    await expect(cancelRestOfSeries(db, { projectId: d[1].id, actorUserId: 'owner' })).rejects.toBeInstanceOf(InvalidTransitionError);
    expect((await db.select().from(schema.decisionLog)).length).toBe(logged);
  });

  it('refuses and changes nothing when the actor does not manage every affected date', async () => {
    await db.insert(schema.projectMember).values([
      { projectId: d[1].id, userId: 'u2', role: 'lead' }, { projectId: d[2].id, userId: 'u2', role: 'lead' },
      { projectId: d[3].id, userId: 'u2', role: 'lead' }, { projectId: d[4].id, userId: 'u2', role: 'cocreator' },
    ]);
    await expect(cancelRestOfSeries(db, { projectId: d[1].id, actorUserId: 'u2' })).rejects.toBeInstanceOf(SeriesCancelNotAllowedError);
    for (const p of d.slice(0, 4)) expect(await statusOf(p.id)).toBe('published');
    expect(await statusOf(d[4].id)).toBe('draft');
    expect(await signupOf(d[1].id, 'a')).toBe('going');
  });

  it('lets a member-admin cancel the rest', async () => {
    const res = await cancelRestOfSeries(db, { projectId: d[3].id, actorUserId: 'admin' });
    expect(res.cancelled.map((p) => p.id)).toEqual([d[3].id]);
    expect(res.archived.map((p) => p.id)).toEqual([d[4].id]);
  });

  it('refuses an event that is not part of a series', async () => {
    await db.insert(schema.project).values({ id: 'solo', slug: 'solo', title: 'Solo', kind: 'event', status: 'published', ownerUserId: 'owner' });
    await expect(cancelRestOfSeries(db, { projectId: 'solo', actorUserId: 'owner' })).rejects.toBeInstanceOf(NotInSeriesError);
  });

  it('is all or nothing: if one date fails, no date is cancelled and no sign-up cleared', async () => {
    // Simulate date 4 failing half-way: any update of its project row raises.
    await db.execute(sql.raw(`CREATE FUNCTION refuse_update() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'simulated failure'; END $$ LANGUAGE plpgsql`));
    await db.execute(sql.raw(`CREATE TRIGGER refuse_d4 BEFORE UPDATE ON project FOR EACH ROW WHEN (OLD.id = '${d[3].id}') EXECUTE FUNCTION refuse_update()`));
    await expect(cancelRestOfSeries(db, { projectId: d[1].id, actorUserId: 'owner' })).rejects.toThrow(); // drizzle wraps the trigger's 'simulated failure'
    expect(await statusOf(d[1].id)).toBe('published');
    expect(await statusOf(d[2].id)).toBe('published');
    expect(await signupOf(d[1].id, 'a')).toBe('going');
  });

  it('builds one readable notice per member from their dates', async () => {
    const { cleared } = await cancelRestOfSeries(db, { projectId: d[1].id, actorUserId: 'owner' });
    const a = cleared.find((m) => m.userId === 'a')!;
    const notice = cancelledNotice({ title: 'Knitting', when: joinEventDates(a.dates), dates: a.dates, eventUrl: 'https://example.org/events/k' });
    expect(notice.subject).toBe('Knitting: 2 dates cancelled');
    for (const date of a.dates) expect(notice.text).toContain(date);
    const b = cleared.find((m) => m.userId === 'b')!;
    expect(cancelledNotice({ title: 'Knitting', when: joinEventDates(b.dates), dates: b.dates, eventUrl: 'https://example.org/events/k' }).subject)
      .toBe(`Knitting on ${b.dates[0]} has been cancelled`);
  });
});
