import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, gte, inArray } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { EventDetails, Project, ProjectStatus } from '@/db/schema';
import { bookEventAreas } from '@/lib/areas/booking-service';
import { logDecision } from '@/lib/decision-log';
import { upsertEventDetails } from '@/lib/events/details-service';
import type { EventFormValues } from '@/lib/events/event-form';
import { buildSeriesDates, type SeriesRule } from '@/lib/events/series-dates';
import { isMemberAdmin, type SessionUser } from '@/lib/session';
import { slugCandidates, slugify } from '@/lib/slug';
import { splitStockholmDateAndTime } from '@/lib/timezone';

export class ProjectNotFoundError extends Error {
  constructor(id: string) { super(`No project ${id}`); this.name = 'ProjectNotFoundError'; }
}
export class EventCreationBlockedError extends Error {
  constructor(userId: string) { super(`${userId} is not allowed to create events`); this.name = 'EventCreationBlockedError'; }
}
export class InvalidTransitionError extends Error {
  constructor(from: ProjectStatus, to: ProjectStatus) { super(`Cannot transition from ${from} to ${to}`); this.name = 'InvalidTransitionError'; }
}
export class IncompleteEventError extends Error {
  constructor(reason: string) { super(`Cannot publish: ${reason}`); this.name = 'IncompleteEventError'; }
}

export class NotInSeriesError extends Error {
  constructor() { super('This event is not part of a series.'); this.name = 'NotInSeriesError'; }
}

/**
 * The non-permission half of "publish all dates": the event must be a series date that is exactly a
 * draft (not closed/cancelled/archived). Returns its seriesId. See also `assertSeriesPublishable`.
 */
export function assertSeriesDraft(project: Project): string {
  if (!project.seriesId) throw new NotInSeriesError();
  if (project.status !== 'draft') throw new InvalidTransitionError(project.status, 'published');
  return project.seriesId;
}

export async function getProject(db: Db, projectId: string): Promise<Project> {
  const [row] = await db.select().from(schema.project).where(eq(schema.project.id, projectId));
  if (!row) throw new ProjectNotFoundError(projectId);
  return row;
}

export async function getProjectBySlug(db: Db, slug: string): Promise<Project | null> {
  for (const candidate of slugCandidates(slug)) {
    const [row] = await db.select().from(schema.project).where(eq(schema.project.slug, candidate));
    if (row) return row;
  }
  return null;
}

export async function listDraftEventsForUser(db: Db, userId: string): Promise<{ project: Project; details: EventDetails | null }[]> {
  return db.select({ project: schema.project, details: schema.eventDetails })
    .from(schema.project)
    .innerJoin(schema.projectMember, eq(schema.projectMember.projectId, schema.project.id))
    .leftJoin(schema.eventDetails, eq(schema.eventDetails.projectId, schema.project.id))
    .where(and(
      eq(schema.project.kind, 'event'),
      eq(schema.project.status, 'draft'),
      eq(schema.projectMember.userId, userId),
    ))
    .orderBy(desc(schema.project.updatedAt));
}

/** Cancelled and archived events the user may restore: those they lead, or all of them for an admin. Newest change first. */
export async function listHiddenEventsForManager(db: Db, user: SessionUser): Promise<{ project: Project; details: EventDetails | null }[]> {
  const hidden = and(eq(schema.project.kind, 'event'), inArray(schema.project.status, ['cancelled', 'archived']));
  if (isMemberAdmin(user)) {
    return db.select({ project: schema.project, details: schema.eventDetails })
      .from(schema.project)
      .leftJoin(schema.eventDetails, eq(schema.eventDetails.projectId, schema.project.id))
      .where(hidden)
      .orderBy(desc(schema.project.updatedAt));
  }
  return db.select({ project: schema.project, details: schema.eventDetails })
    .from(schema.project)
    .innerJoin(schema.projectMember, eq(schema.projectMember.projectId, schema.project.id))
    .leftJoin(schema.eventDetails, eq(schema.eventDetails.projectId, schema.project.id))
    .where(and(hidden, eq(schema.projectMember.userId, user.id), eq(schema.projectMember.role, 'lead')))
    .orderBy(desc(schema.project.updatedAt));
}

export async function uniqueSlug(db: Db, base: string): Promise<string> {
  let candidate = base;
  let n = 2;
  while (await getProjectBySlug(db, candidate)) {
    candidate = `${base}-${n}`;
    n += 1;
  }
  return candidate;
}

export async function createEvent(db: Db, input: { title: string; summary: string; body?: string; ownerUserId: string }): Promise<Project> {
  const [owner] = await db.select().from(schema.user).where(eq(schema.user.id, input.ownerUserId));
  if (!owner?.canCreateEvents) throw new EventCreationBlockedError(input.ownerUserId);
  const slug = await uniqueSlug(db, slugify(input.title));
  return db.transaction(async (tx) => {
    const id = randomUUID();
    const [row] = await tx.insert(schema.project).values({
      id, slug, title: input.title, summary: input.summary, body: input.body ?? '', kind: 'event', status: 'draft', visibility: 'members',
      ownerUserId: input.ownerUserId,
    }).returning();
    await tx.insert(schema.projectMember).values({ projectId: id, userId: input.ownerUserId, role: 'lead' });
    return row;
  });
}

/**
 * Writes one draft event (project, lead membership, details, area bookings) inside an existing
 * transaction. Callers own the transaction and the permission check; any failure here must
 * propagate so the whole transaction rolls back. Reusable for creating several events in one go.
 */
export async function insertEventWithDetails(
  tx: Db,
  input: { ownerUserId: string; values: EventFormValues; slugBase?: string; series?: { id: string; index: number } },
): Promise<Project> {
  const { values } = input;
  const id = randomUUID();
  const slug = await uniqueSlug(tx, input.slugBase ?? slugify(values.title));
  const [row] = await tx.insert(schema.project).values({
    id, slug, title: values.title, summary: values.summary, body: values.body, kind: 'event', status: 'draft', visibility: 'members',
    ownerUserId: input.ownerUserId, projectGroupId: values.projectGroupId,
    seriesId: input.series?.id ?? null, seriesIndex: input.series?.index ?? null,
  }).returning();
  await tx.insert(schema.projectMember).values({ projectId: id, userId: input.ownerUserId, role: 'lead' });
  await upsertEventDetails(tx, { projectId: id, ...values.details });
  if (values.areaIds.length > 0) {
    await bookEventAreas(tx, { eventProjectId: id, areaIds: values.areaIds, from: values.details.startsAt, to: values.details.endsAt });
  }
  return row;
}

/** Creates a draft event with its details and area bookings all or nothing. */
export async function createEventWithDetails(db: Db, input: { ownerUserId: string; values: EventFormValues }): Promise<Project> {
  const [owner] = await db.select().from(schema.user).where(eq(schema.user.id, input.ownerUserId));
  if (!owner?.canCreateEvents) throw new EventCreationBlockedError(input.ownerUserId);
  return db.transaction((tx) => insertEventWithDetails(tx, input));
}

function shiftBy(date: Date | null, ms: number): Date | null {
  return date ? new Date(date.getTime() + ms) : null;
}

/**
 * Creates a repeating event all or nothing: one `event_series` row and one draft event per date from
 * buildSeriesDates (an invalid rule throws InvalidSeriesError before anything is written). Every date
 * gets the same texts, capacity, price, notes, online link, group and areas; its own start/end and area
 * bookings for its own span; a sign-up window moved along by the same amount as its start; and the slug
 * `<title-slug>-<yyyy-mm-dd>` (Stockholm date of its start), made unique. Returned in date order.
 */
export async function createEventSeries(db: Db, input: { ownerUserId: string; values: EventFormValues; rule: SeriesRule }): Promise<Project[]> {
  const { values, rule } = input;
  const dates = buildSeriesDates(values.details, rule);
  const [owner] = await db.select().from(schema.user).where(eq(schema.user.id, input.ownerUserId));
  if (!owner?.canCreateEvents) throw new EventCreationBlockedError(input.ownerUserId);
  const titleSlug = slugify(values.title);
  const firstStart = values.details.startsAt.getTime();
  return db.transaction(async (tx) => {
    const seriesId = randomUUID();
    await tx.insert(schema.eventSeries).values({ id: seriesId, rule, createdByUserId: input.ownerUserId });
    const created: Project[] = [];
    for (const [i, date] of dates.entries()) {
      const shift = date.startsAt.getTime() - firstStart;
      const dated: EventFormValues = {
        ...values,
        details: {
          ...values.details,
          startsAt: date.startsAt,
          endsAt: date.endsAt,
          signupOpensAt: shiftBy(values.details.signupOpensAt, shift),
          signupClosesAt: shiftBy(values.details.signupClosesAt, shift),
        },
      };
      created.push(await insertEventWithDetails(tx, {
        ownerUserId: input.ownerUserId,
        values: dated,
        slugBase: `${titleSlug}-${splitStockholmDateAndTime(date.startsAt).date}`,
        series: { id: seriesId, index: i + 1 },
      }));
    }
    return created;
  });
}

export async function updateProjectMeta(db: Db, input: { projectId: string; title: string; summary: string; body: string }): Promise<Project> {
  const [row] = await db.update(schema.project)
    .set({ title: input.title, summary: input.summary, body: input.body, updatedAt: new Date() })
    .where(eq(schema.project.id, input.projectId))
    .returning();
  if (!row) throw new ProjectNotFoundError(input.projectId);
  return row;
}

export async function setProjectGroup(db: Db, input: { projectId: string; projectGroupId: string | null }): Promise<Project> {
  const [row] = await db.update(schema.project)
    .set({ projectGroupId: input.projectGroupId, updatedAt: new Date() })
    .where(eq(schema.project.id, input.projectId))
    .returning();
  if (!row) throw new ProjectNotFoundError(input.projectId);
  return row;
}

export async function duplicateEvent(db: Db, input: { sourceProjectId: string; actorUserId: string }): Promise<Project> {
  const [owner] = await db.select().from(schema.user).where(eq(schema.user.id, input.actorUserId));
  if (!owner?.canCreateEvents) throw new EventCreationBlockedError(input.actorUserId);
  const source = await getProject(db, input.sourceProjectId);
  const members = await db.select().from(schema.projectMember).where(eq(schema.projectMember.projectId, input.sourceProjectId));
  const slug = await uniqueSlug(db, slugify(source.title));
  return db.transaction(async (tx) => {
    const id = randomUUID();
    const [row] = await tx.insert(schema.project).values({
      id, slug, title: source.title, summary: source.summary, body: source.body,
      kind: 'event', status: 'draft', visibility: 'members', ownerUserId: input.actorUserId,
    }).returning();
    if (members.length > 0) {
      await tx.insert(schema.projectMember).values(members.map((m) => ({ projectId: id, userId: m.userId, role: m.role })));
    }
    return row;
  });
}

export const ALLOWED_TRANSITIONS: Record<ProjectStatus, ProjectStatus[]> = {
  draft: ['published', 'archived'],
  published: ['cancelled', 'closed'],
  cancelled: ['draft', 'archived'],
  // closed → cancelled: "Cancel the rest of this series" cancels closed dates too (sign-ups cleared and told).
  closed: ['published', 'cancelled', 'archived'],
  archived: ['draft'],
};

/** Statuses an event is publicly listed and viewable in; closed events stay visible with sign-ups shut. */
export const VISIBLE_EVENT_STATUSES: ProjectStatus[] = ['published', 'closed'];

export async function transitionStatus(db: Db, input: { projectId: string; to: ProjectStatus; actorUserId: string }): Promise<Project> {
  const current = await getProject(db, input.projectId);
  if (!ALLOWED_TRANSITIONS[current.status].includes(input.to)) throw new InvalidTransitionError(current.status, input.to);
  if (input.to === 'published' && current.kind === 'event') {
    const [details] = await db.select().from(schema.eventDetails).where(eq(schema.eventDetails.projectId, input.projectId));
    if (!details) throw new IncompleteEventError('missing event details');
  }
  const [row] = await db.update(schema.project)
    .set({ status: input.to, publishedAt: input.to === 'published' ? (current.publishedAt ?? new Date()) : current.publishedAt, updatedAt: new Date() })
    .where(eq(schema.project.id, input.projectId))
    .returning();
  await logDecision(db, { entity: 'project', entityId: input.projectId, actorUserId: input.actorUserId, action: 'status_change', diff: { from: current.status, to: input.to } });
  return row;
}


/** Every date of a series with its details, in series order (by `seriesIndex`). Empty for an unknown series. */
export async function listSeriesDates(db: Db, seriesId: string): Promise<{ project: Project; details: EventDetails }[]> {
  return db.select({ project: schema.project, details: schema.eventDetails })
    .from(schema.project)
    .innerJoin(schema.eventDetails, eq(schema.eventDetails.projectId, schema.project.id))
    .where(eq(schema.project.seriesId, seriesId))
    .orderBy(asc(schema.project.seriesIndex), asc(schema.eventDetails.startsAt));
}

/**
 * "Publish all dates": publishes every `draft` date of a series in one transaction, each through
 * `transitionStatus` (same rules, publishedAt and decision-log entry as a single publish). Other
 * statuses are left as they are. If any draft date cannot be published the whole thing rolls back
 * and the typed error (IncompleteEventError / InvalidTransitionError) propagates. Callers own the
 * permission and consent checks (see `assertCanPublishSeries`). Returns the published dates in order.
 */
export async function publishSeries(db: Db, input: { seriesId: string; actorUserId: string }): Promise<Project[]> {
  return db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    const drafts = await txDb.select().from(schema.project)
      .where(and(eq(schema.project.seriesId, input.seriesId), eq(schema.project.status, 'draft')))
      .orderBy(asc(schema.project.seriesIndex));
    const published: Project[] = [];
    for (const draft of drafts) {
      try {
        published.push(await transitionStatus(txDb, { projectId: draft.id, to: 'published', actorUserId: input.actorUserId }));
      } catch (e) {
        if (e instanceof IncompleteEventError) throw new IncompleteEventError(`the date ${draft.slug} is missing event details, so no date was published`);
        throw e;
      }
    }
    return published;
  });
}

/** Statuses in which a series date is still changed by "apply to upcoming dates" and "cancel the rest" (not cancelled, not archived). */
export const LIVE_SERIES_STATUSES: ProjectStatus[] = ['draft', 'published', 'closed'];

/**
 * The live dates (`LIVE_SERIES_STATUSES`) of `project`'s series that come after it (`seriesIndex`
 * greater), or from it on when `includeThis` (this date only if it is live itself), in series
 * order, each with its details (null if missing). Empty for a one-off event.
 */
export async function listLiveSeriesDatesFrom(
  db: Db,
  project: Pick<Project, 'seriesId' | 'seriesIndex'>,
  opts: { includeThis: boolean },
): Promise<{ project: Project; details: EventDetails | null }[]> {
  if (!project.seriesId || project.seriesIndex === null) return [];
  return db.select({ project: schema.project, details: schema.eventDetails })
    .from(schema.project)
    .leftJoin(schema.eventDetails, eq(schema.eventDetails.projectId, schema.project.id))
    .where(and(
      eq(schema.project.seriesId, project.seriesId),
      (opts.includeThis ? gte : gt)(schema.project.seriesIndex, project.seriesIndex),
      inArray(schema.project.status, LIVE_SERIES_STATUSES),
    ))
    .orderBy(asc(schema.project.seriesIndex));
}
