import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import { createProjectGroup } from '@/lib/project-groups/service';
import type { EventFormValues } from '@/lib/events/event-form';
import { insertAreas } from '@/lib/areas/service';
import {
  createEvent, createEventWithDetails, duplicateEvent, EventCreationBlockedError, getProjectBySlug, IncompleteEventError, InvalidTransitionError,
  listDraftEventsForUser, listHiddenEventsForManager, setProjectGroup, transitionStatus,
} from './service';

async function draftEventWithDetailsAndArea(db: Db) {
  const p = await createEvent(db, { title: 'Ready event', summary: '', ownerUserId: 'u1' });
  await db.insert(schema.eventDetails).values({ projectId: p.id, startsAt: new Date(), endsAt: new Date(), hasCapacityLimit: false });
  await insertAreas(db, [{ id: 'a1', name: 'Kitchen' }]);
  await db.insert(schema.eventArea).values({ id: 'ea1', eventProjectId: p.id, areaId: 'a1', from: new Date(), to: new Date() });
  return p;
}

describe('createEvent', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values([
      { id: 'u1', email: 'u1@example.org' }, { id: 'blocked', email: 'blocked@example.org', canCreateEvents: false },
    ]);
  });

  it('creates a draft event with the owner as lead', async () => {
    const p = await createEvent(db, { title: 'Sauna build', summary: 'Rebuild the sauna', ownerUserId: 'u1' });
    expect(p).toMatchObject({ title: 'Sauna build', summary: 'Rebuild the sauna', kind: 'event', status: 'draft', visibility: 'members', ownerUserId: 'u1' });
    const [member] = await db.select().from(schema.projectMember).where(eq(schema.projectMember.projectId, p.id));
    expect(member).toMatchObject({ userId: 'u1', role: 'lead' });
  });

  it('gives non-ASCII titles an ASCII slug that opens by any spelling', async () => {
    const p = await createEvent(db, { title: 'Alversjö talk', summary: '', ownerUserId: 'u1' });
    expect(p.slug).toBe('alversjo-talk');
    expect((await getProjectBySlug(db, 'alversjö-talk'))?.id).toBe(p.id);
    expect((await getProjectBySlug(db, 'alversj%C3%B6-talk'))?.id).toBe(p.id);
  });

  it('accepts an optional body at creation time', async () => {
    const p = await createEvent(db, { title: 'With body', summary: '', body: 'Full details here', ownerUserId: 'u1' });
    expect(p.body).toBe('Full details here');
  });

  it('dedupes the slug when the title repeats', async () => {
    const a = await createEvent(db, { title: 'Work day', summary: '', ownerUserId: 'u1' });
    const b = await createEvent(db, { title: 'Work day', summary: '', ownerUserId: 'u1' });
    expect(a.slug).toBe('work-day');
    expect(b.slug).not.toBe(a.slug);
    expect(await getProjectBySlug(db, b.slug)).toMatchObject({ id: b.id });
  });

  it('rejects creation for a user with canCreateEvents=false', async () => {
    await expect(createEvent(db, { title: 'X', summary: '', ownerUserId: 'blocked' })).rejects.toBeInstanceOf(EventCreationBlockedError);
  });
});

describe('createEventWithDetails', () => {
  let db: Db;
  beforeAll(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values([
      { id: 'u1', email: 'u1@example.org' }, { id: 'blocked', email: 'blocked@example.org', canCreateEvents: false },
    ]);
    await insertAreas(db, [{ id: 'a1', name: 'Kitchen' }]);
  });

  function values(overrides: Partial<EventFormValues> = {}): EventFormValues {
    return {
      title: 'Bread baking', summary: 'Sourdough', body: 'Bring flour', projectGroupId: null, areaIds: [], repeat: null,
      details: {
        startsAt: new Date('2027-06-20T08:00:00Z'), endsAt: new Date('2027-06-20T12:00:00Z'),
        hasCapacityLimit: true, capacity: 8, signupOpensAt: null, signupClosesAt: null,
        priceSek: 0, priceNote: null, contactNote: null, showSignupsToParticipants: false,
        onlineUrl: 'https://meet.jit.si/alversjo',
      },
      ...overrides,
    };
  }

  async function counts() {
    return {
      projects: (await db.select().from(schema.project)).length,
      members: (await db.select().from(schema.projectMember)).length,
      details: (await db.select().from(schema.eventDetails)).length,
      areas: (await db.select().from(schema.eventArea)).length,
    };
  }

  it('creates the draft, lead membership, details, group and area bookings together', async () => {
    const group = await createProjectGroup(db, { name: 'Kitchen crew', costCentreCode: null, parentId: null });
    const p = await createEventWithDetails(db, { ownerUserId: 'u1', values: values({ projectGroupId: group.id, areaIds: ['a1'] }) });
    expect(p).toMatchObject({ title: 'Bread baking', summary: 'Sourdough', body: 'Bring flour', kind: 'event', status: 'draft', projectGroupId: group.id, slug: 'bread-baking' });
    const [member] = await db.select().from(schema.projectMember).where(eq(schema.projectMember.projectId, p.id));
    expect(member).toMatchObject({ userId: 'u1', role: 'lead' });
    const [details] = await db.select().from(schema.eventDetails).where(eq(schema.eventDetails.projectId, p.id));
    expect(details).toMatchObject({ capacity: 8, hasCapacityLimit: true, onlineUrl: 'https://meet.jit.si/alversjo' });
    const bookings = await db.select().from(schema.eventArea).where(eq(schema.eventArea.eventProjectId, p.id));
    expect(bookings).toHaveLength(1);
    expect(bookings[0]).toMatchObject({ areaId: 'a1', from: new Date('2027-06-20T08:00:00Z'), to: new Date('2027-06-20T12:00:00Z') });
  });

  it('writes nothing when an area booking fails (unknown area, FK violation)', async () => {
    const before = await counts();
    await expect(createEventWithDetails(db, { ownerUserId: 'u1', values: values({ title: 'Rolled back', areaIds: ['a1', 'no-such-area'] }) })).rejects.toThrow();
    expect(await counts()).toEqual(before);
    expect(await getProjectBySlug(db, 'rolled-back')).toBeNull();
  });

  it('writes nothing for a user who may not create events', async () => {
    const before = await counts();
    await expect(createEventWithDetails(db, { ownerUserId: 'blocked', values: values() })).rejects.toBeInstanceOf(EventCreationBlockedError);
    expect(await counts()).toEqual(before);
  });
});

describe('transitionStatus', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
  });

  it('publishes a complete draft and records publishedAt + a decision log row', async () => {
    const p = await draftEventWithDetailsAndArea(db);
    const published = await transitionStatus(db, { projectId: p.id, to: 'published', actorUserId: 'u1' });
    expect(published.status).toBe('published');
    expect(published.publishedAt).not.toBeNull();
    const [log] = await db.select().from(schema.decisionLog).where(eq(schema.decisionLog.entityId, p.id));
    expect(log).toMatchObject({ entity: 'project', action: 'status_change' });
  });

  it('rejects publishing a draft with no event_details', async () => {
    const p = await createEvent(db, { title: 'Bare', summary: '', ownerUserId: 'u1' });
    await expect(transitionStatus(db, { projectId: p.id, to: 'published', actorUserId: 'u1' })).rejects.toBeInstanceOf(IncompleteEventError);
  });

  it('publishes a draft with event_details but no area booked (areas are optional)', async () => {
    const p = await createEvent(db, { title: 'No area', summary: '', ownerUserId: 'u1' });
    await db.insert(schema.eventDetails).values({ projectId: p.id, startsAt: new Date(), endsAt: new Date(), hasCapacityLimit: false });
    const published = await transitionStatus(db, { projectId: p.id, to: 'published', actorUserId: 'u1' });
    expect(published.status).toBe('published');
  });

  it('rejects a transition not in ALLOWED_TRANSITIONS', async () => {
    const p = await createEvent(db, { title: 'Draft only', summary: '', ownerUserId: 'u1' });
    await expect(transitionStatus(db, { projectId: p.id, to: 'cancelled', actorUserId: 'u1' })).rejects.toBeInstanceOf(InvalidTransitionError);
  });

  it('allows closed to cancelled (R12) and still refuses draft to cancelled and archived to published', async () => {
    const p = await draftEventWithDetailsAndArea(db);
    const step = (to: 'draft' | 'published' | 'cancelled' | 'closed' | 'archived') => transitionStatus(db, { projectId: p.id, to, actorUserId: 'u1' });
    await expect(step('cancelled')).rejects.toBeInstanceOf(InvalidTransitionError); // draft → cancelled
    await step('published');
    await step('closed');
    expect((await step('cancelled')).status).toBe('cancelled'); // closed → cancelled
    await step('archived');
    await expect(step('published')).rejects.toBeInstanceOf(InvalidTransitionError); // archived → published
  });

  it('allows the reversible transitions and still rejects archived to published', async () => {
    const p = await draftEventWithDetailsAndArea(db);
    const step = (to: 'draft' | 'published' | 'cancelled' | 'closed' | 'archived') => transitionStatus(db, { projectId: p.id, to, actorUserId: 'u1' });
    await step('published');
    await step('cancelled');
    expect((await step('draft')).status).toBe('draft');
    await step('published');
    await step('closed');
    expect((await step('published')).status).toBe('published');
    await step('closed');
    await step('archived');
    await expect(step('published')).rejects.toBeInstanceOf(InvalidTransitionError);
    expect((await step('draft')).status).toBe('draft');
  });

  it('keeps the first publishedAt across close and reopen', async () => {
    const p = await draftEventWithDetailsAndArea(db);
    const first = await transitionStatus(db, { projectId: p.id, to: 'published', actorUserId: 'u1' });
    await transitionStatus(db, { projectId: p.id, to: 'closed', actorUserId: 'u1' });
    const again = await transitionStatus(db, { projectId: p.id, to: 'published', actorUserId: 'u1' });
    expect(again.publishedAt).toEqual(first.publishedAt);
  });
});

describe('duplicateEvent', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
  });

  it('copies meta and organisers, not areas or signups, and starts in draft', async () => {
    const source = await draftEventWithDetailsAndArea(db);
    const dup = await duplicateEvent(db, { sourceProjectId: source.id, actorUserId: 'u1' });
    expect(dup.status).toBe('draft');
    expect(dup.title).toBe(source.title);
    expect(dup.slug).not.toBe(source.slug);
    const members = await db.select().from(schema.projectMember).where(eq(schema.projectMember.projectId, dup.id));
    expect(members.map((m) => m.userId)).toEqual(['u1']);
    expect(await db.select().from(schema.eventArea).where(eq(schema.eventArea.eventProjectId, dup.id))).toEqual([]);
  });

  it('rejects for a user whose canCreateEvents is false', async () => {
    const source = await createEvent(db, { title: 'X', summary: '', ownerUserId: 'u1' });
    await db.update(schema.user).set({ canCreateEvents: false }).where(eq(schema.user.id, 'u1'));
    await expect(duplicateEvent(db, { sourceProjectId: source.id, actorUserId: 'u1' })).rejects.toBeInstanceOf(EventCreationBlockedError);
  });
});

describe('setProjectGroup', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
  });

  it('sets and clears a project\'s group', async () => {
    const event = await createEvent(db, { title: 'X', summary: '', ownerUserId: 'u1' });
    const group = await createProjectGroup(db, { name: 'Infrastructure', costCentreCode: null, parentId: null });
    const updated = await setProjectGroup(db, { projectId: event.id, projectGroupId: group.id });
    expect(updated.projectGroupId).toBe(group.id);
    const cleared = await setProjectGroup(db, { projectId: event.id, projectGroupId: null });
    expect(cleared.projectGroupId).toBeNull();
  });
});

describe('listDraftEventsForUser', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values([
      { id: 'u1', email: 'u1@example.org' },
      { id: 'u2', email: 'u2@example.org' },
      { id: 'admin', email: 'admin@example.org' },
    ]);
    await db.insert(schema.userRole).values({ userId: 'admin', role: 'member-admin' });
  });

  it('returns a draft the user organises, with details null when none exist yet', async () => {
    const p = await createEvent(db, { title: 'No details yet', summary: '', ownerUserId: 'u1' });
    const rows = await listDraftEventsForUser(db, 'u1');
    expect(rows).toHaveLength(1);
    expect(rows[0].project).toMatchObject({ id: p.id, status: 'draft' });
    expect(rows[0].details).toBeNull();
  });

  it('includes event_details when present', async () => {
    const p = await draftEventWithDetailsAndArea(db);
    const [row] = await listDraftEventsForUser(db, 'u1');
    expect(row.details).toMatchObject({ projectId: p.id });
  });

  it("does not return another organiser's draft", async () => {
    await createEvent(db, { title: 'u1 only', summary: '', ownerUserId: 'u1' });
    expect(await listDraftEventsForUser(db, 'u2')).toEqual([]);
  });

  it('does not return a draft to a member-admin who is not an organiser on it', async () => {
    await createEvent(db, { title: 'u1 only', summary: '', ownerUserId: 'u1' });
    expect(await listDraftEventsForUser(db, 'admin')).toEqual([]);
  });

  it('excludes a published event', async () => {
    const p = await draftEventWithDetailsAndArea(db);
    await transitionStatus(db, { projectId: p.id, to: 'published', actorUserId: 'u1' });
    expect(await listDraftEventsForUser(db, 'u1')).toEqual([]);
  });
});

describe('listHiddenEventsForManager', () => {
  let db: Db;
  const lead = { id: 'u1', email: 'u1@example.org', roles: [] };
  const cocreator = { id: 'u2', email: 'u2@example.org', roles: [] };
  const admin = { id: 'admin', email: 'admin@example.org', roles: ['member-admin' as const] };
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values([
      { id: 'u1', email: 'u1@example.org' },
      { id: 'u2', email: 'u2@example.org' },
      { id: 'u3', email: 'u3@example.org' },
      { id: 'admin', email: 'admin@example.org' },
    ]);
    await db.insert(schema.userRole).values({ userId: 'admin', role: 'member-admin' });
  });

  async function archived(title: string, ownerUserId: string, updatedAt: Date) {
    const p = await createEvent(db, { title, summary: '', ownerUserId });
    await transitionStatus(db, { projectId: p.id, to: 'archived', actorUserId: ownerUserId });
    await db.update(schema.project).set({ updatedAt }).where(eq(schema.project.id, p.id));
    return p;
  }

  it("returns the lead's archived and cancelled events, newest first, with details", async () => {
    const old = await archived('Old one', 'u1', new Date('2026-01-01T00:00:00Z'));
    const p = await draftEventWithDetailsAndArea(db);
    await transitionStatus(db, { projectId: p.id, to: 'published', actorUserId: 'u1' });
    await transitionStatus(db, { projectId: p.id, to: 'cancelled', actorUserId: 'u1' });
    await createEvent(db, { title: 'Still a draft', summary: '', ownerUserId: 'u1' });
    const rows = await listHiddenEventsForManager(db, lead);
    expect(rows.map((r) => r.project.id)).toEqual([p.id, old.id]);
    expect(rows[0].details).toMatchObject({ projectId: p.id });
    expect(rows[1].details).toBeNull();
  });

  it("does not return an event to a cocreator, nor another lead's event", async () => {
    const p = await archived('Shared', 'u1', new Date());
    await db.insert(schema.projectMember).values({ projectId: p.id, userId: 'u2', role: 'cocreator' });
    await archived('Someone else', 'u3', new Date());
    expect(await listHiddenEventsForManager(db, cocreator)).toEqual([]);
    expect((await listHiddenEventsForManager(db, lead)).map((r) => r.project.id)).toEqual([p.id]);
  });

  it('returns every hidden event to an admin, once each', async () => {
    const a = await archived('First', 'u1', new Date('2026-01-01T00:00:00Z'));
    const b = await archived('Second', 'u3', new Date('2026-02-01T00:00:00Z'));
    await db.insert(schema.projectMember).values({ projectId: b.id, userId: 'u2', role: 'cocreator' });
    expect((await listHiddenEventsForManager(db, admin)).map((r) => r.project.id)).toEqual([b.id, a.id]);
  });
});
