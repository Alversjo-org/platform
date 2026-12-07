import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import { InvalidTransitionError, transitionStatus } from '@/lib/projects/service';
import { cancelEvent, countActiveSignups, listReinvitable, markReinvited } from './cancellation';
import { cancelSignup, signUp } from './signup-service';
import { backOnNotice, cancelledNotice } from './notices';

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
