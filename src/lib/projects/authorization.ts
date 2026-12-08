import { and, countDistinct, eq, inArray } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { EventDetails, Project, ProjectMemberRole, ProjectStatus } from '@/db/schema';
import { assertSeriesDraft, InvalidTransitionError, listLiveSeriesDatesFrom, listSeriesDates, NotInSeriesError, VISIBLE_EVENT_STATUSES } from './service';
import { isMemberAdmin, rolesFor, type SessionUser } from '@/lib/session';

export class NotAuthorizedError extends Error {
  constructor(action: string) { super(`Not authorized to ${action}`); this.name = 'NotAuthorizedError'; }
}

/** "Publish all dates" refused because the user does not manage every draft date of the series. */
export class SeriesPublishNotAllowedError extends NotAuthorizedError {
  constructor() {
    super('publish every date in this series');
    this.name = 'SeriesPublishNotAllowedError';
    this.message = 'You can only publish all dates if you lead every draft date in this series. Nothing was published; use "Only this date" to publish just this one.';
  }
}

/** "Also apply to the upcoming dates" refused because the user may not edit every later date it would change. */
export class UpcomingEditNotAllowedError extends NotAuthorizedError {
  constructor() {
    super('edit every upcoming date in this series');
    this.name = 'UpcomingEditNotAllowedError';
    this.message = 'You can only apply changes to the upcoming dates if you organise every one of them. Nothing was saved; untick "Also apply to the upcoming dates" to save just this date.';
  }
}

/** "Cancel the rest of this series" refused because the user does not manage every date it would change. */
export class SeriesCancelNotAllowedError extends NotAuthorizedError {
  constructor() {
    super('cancel the rest of this series');
    this.name = 'SeriesCancelNotAllowedError';
    this.message = 'You can only cancel the rest of this series if you lead every remaining date. Nothing was cancelled.';
  }
}

/** Who is acting: enough of a SessionUser for role checks. */
export type Actor = Pick<SessionUser, 'id' | 'roles'>;

/** The actor behind a plain user id (for library code that is only given `actorUserId`). */
export async function actorById(db: Db, userId: string): Promise<Actor> {
  return { id: userId, roles: await rolesFor(db, userId) };
}

function allows(role: EventRole, permission: 'editDetails' | 'manage'): boolean {
  return role === 'override' || role === 'lead' || (role === 'cocreator' && permission === 'editDetails');
}

export async function getEventRole(db: Db, projectId: string, user: SessionUser): Promise<'lead' | 'cocreator' | 'override' | null> {
  if (isMemberAdmin(user)) return 'override';
  const [row] = await db.select().from(schema.projectMember)
    .where(and(eq(schema.projectMember.projectId, projectId), eq(schema.projectMember.userId, user.id)));
  return row?.role ?? null;
}

export async function assertEventPermission(
  db: Db,
  projectId: string,
  user: SessionUser,
  permission: 'editDetails' | 'manage',
): Promise<void> {
  if (!allows(await getEventRole(db, projectId, user), permission)) throw new NotAuthorizedError(permission);
}

/** A published or closed event is visible to anyone; any other status only to an organiser (or member-admin/admin). */
export function canViewEvent(status: ProjectStatus, role: 'lead' | 'cocreator' | 'override' | null): boolean {
  return VISIBLE_EVENT_STATUSES.includes(status) || role !== null;
}

type EventRole = 'lead' | 'cocreator' | 'override' | null;

/** The user's role on each of `projectIds` in one query (absent = no role; a member-admin is 'override' on all). */
async function eventRoles(db: Db, projectIds: string[], user: Actor): Promise<Map<string, EventRole>> {
  if (isMemberAdmin(user)) return new Map(projectIds.map((id) => [id, 'override']));
  if (projectIds.length === 0) return new Map();
  const rows = await db.select({ projectId: schema.projectMember.projectId, role: schema.projectMember.role }).from(schema.projectMember)
    .where(and(inArray(schema.projectMember.projectId, projectIds), eq(schema.projectMember.userId, user.id)));
  return new Map(rows.map((r): [string, ProjectMemberRole] => [r.projectId, r.role]));
}

/**
 * "Publish all dates" changes the status of every draft date, so it needs the manage permission
 * on each of them (lead or member-admin); otherwise NotAuthorizedError and nothing should change.
 */
export async function assertCanPublishSeries(db: Db, seriesId: string, user: SessionUser): Promise<void> {
  if (!(await canManageEveryDraft(db, seriesId, user)).ok) throw new SeriesPublishNotAllowedError();
}

/** The series' draft dates (straight from project, so a draft without details counts) and whether `user` may manage all of them. */
async function canManageEveryDraft(db: Db, seriesId: string, user: SessionUser): Promise<{ ok: boolean; draftCount: number }> {
  const drafts = (await db.select({ id: schema.project.id }).from(schema.project)
    .where(and(eq(schema.project.seriesId, seriesId), eq(schema.project.status, 'draft')))).map((r) => r.id);
  const roles = await eventRoles(db, drafts, user);
  const ok = drafts.every((id) => allows(roles.get(id) ?? null, 'manage'));
  return { ok, draftCount: drafts.length };
}

/**
 * Every check "Publish all N dates" needs, in one place for the event page and the edit page:
 * a series date (NotInSeriesError) that is exactly a draft (InvalidTransitionError), manage on this
 * date and on every other draft date (NotAuthorizedError / SeriesPublishNotAllowedError).
 * Returns the seriesId. Consent (`requirePublicMember`) stays with the caller.
 */
export async function assertSeriesPublishable(db: Db, project: Project, user: SessionUser): Promise<string> {
  const seriesId = assertSeriesDraft(project);
  await assertEventPermission(db, project.id, user, 'manage');
  await assertCanPublishSeries(db, seriesId, user);
  return seriesId;
}

/**
 * Whether to offer "Publish all N dates" (and N) on a date's page, without throwing: only when
 * `assertSeriesPublishable` would pass and at least 2 dates are drafts. Otherwise the plain single-date Publish, and no count is
 * given, so the number of drafts the user cannot see never reaches the page.
 */
export async function seriesPublishChoice(db: Db, project: Project, user: SessionUser): Promise<{ canPublishAll: boolean; draftCount: number }> {
  const no = { canPublishAll: false, draftCount: 0 };
  try {
    assertSeriesDraft(project);
    await assertEventPermission(db, project.id, user, 'manage');
  } catch (e) {
    if (e instanceof NotInSeriesError || e instanceof InvalidTransitionError || e instanceof NotAuthorizedError) return no;
    throw e;
  }
  const all = await canManageEveryDraft(db, project.seriesId!, user);
  // A choice only with something to choose between: never "Publish all 1 dates".
  return all.ok && all.draftCount >= 2 ? { canPublishAll: true, draftCount: all.draftCount } : no;
}

/**
 * The other dates of `project`'s series that `user` may see, in series order: published and closed
 * dates for everyone, drafts for anyone who may see that draft (as `canViewEvent`), cancelled and
 * archived dates only for those who may manage that date. Empty for a one-off event.
 */
export async function listVisibleSeriesDates(db: Db, project: Project, user: SessionUser): Promise<{ project: Project; details: EventDetails }[]> {
  if (!project.seriesId) return [];
  const others = (await listSeriesDates(db, project.seriesId)).filter((d) => d.project.id !== project.id);
  const roles = await eventRoles(db, others.filter((d) => !VISIBLE_EVENT_STATUSES.includes(d.project.status)).map((d) => d.project.id), user);
  return others.filter(({ project: p }) => {
    const role = roles.get(p.id) ?? null;
    if (p.status === 'cancelled' || p.status === 'archived') return role === 'lead' || role === 'override';
    return canViewEvent(p.status, role);
  });
}

/** Whether `user` has `permission` on every one of `projectIds` (true for none), in one query. */
export async function hasPermissionOnAll(db: Db, projectIds: string[], user: Actor, permission: 'editDetails' | 'manage'): Promise<boolean> {
  const roles = await eventRoles(db, projectIds, user);
  return projectIds.every((id) => allows(roles.get(id) ?? null, permission));
}

/**
 * Whether to show "Also apply to the upcoming dates in this series" on a date's edit form, without
 * throwing: a series date with at least one later live date, and the edit permission on every one of
 * them (as `saveEvent` with `applyToUpcoming` checks). `count` is how many later dates it would change.
 */
export async function upcomingEditChoice(db: Db, project: Project, user: Actor): Promise<{ canApply: boolean; count: number }> {
  const later = await listLiveSeriesDatesFrom(db, project, { includeThis: false });
  const ok = later.length > 0 && await hasPermissionOnAll(db, later.map((d) => d.project.id), user, 'editDetails');
  return ok ? { canApply: true, count: later.length } : { canApply: false, count: 0 };
}

/**
 * Whether to show "Cancel the rest of this series" on a date's page, without throwing, and what it
 * would do: a series date where this date or a later one is still live, and the manage permission on
 * every one of those (as `cancelRestOfSeries` checks). Published/closed dates are cancelled, drafts
 * archived; `peopleCount` is the distinct members with a going/waitlist sign-up on a date to cancel.
 */
export async function cancelRestChoice(
  db: Db, project: Project, user: Actor,
): Promise<{ canCancel: boolean; cancelCount: number; archiveCount: number; peopleCount: number }> {
  const no = { canCancel: false, cancelCount: 0, archiveCount: 0, peopleCount: 0 };
  const rest = await listLiveSeriesDatesFrom(db, project, { includeThis: true });
  if (rest.length === 0 || !(await hasPermissionOnAll(db, rest.map((d) => d.project.id), user, 'manage'))) return no;
  const toCancel = rest.filter((d) => d.project.status !== 'draft').map((d) => d.project.id);
  const [row] = toCancel.length > 0
    ? await db.select({ n: countDistinct(schema.eventSignup.userId) }).from(schema.eventSignup)
      .where(and(inArray(schema.eventSignup.eventProjectId, toCancel), inArray(schema.eventSignup.status, ['going', 'waitlist'])))
    : [{ n: 0 }];
  return { canCancel: true, cancelCount: toCancel.length, archiveCount: rest.length - toCancel.length, peopleCount: Number(row?.n ?? 0) };
}
