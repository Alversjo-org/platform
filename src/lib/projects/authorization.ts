import { and, eq, inArray } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { EventDetails, Project, ProjectMemberRole, ProjectStatus } from '@/db/schema';
import { assertSeriesDraft, InvalidTransitionError, listSeriesDates, NotInSeriesError, VISIBLE_EVENT_STATUSES } from './service';
import { isMemberAdmin, type SessionUser } from '@/lib/session';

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
  const role = await getEventRole(db, projectId, user);
  const allowed = role === 'override' || role === 'lead' || (role === 'cocreator' && permission === 'editDetails');
  if (!allowed) throw new NotAuthorizedError(permission);
}

/** A published or closed event is visible to anyone; any other status only to an organiser (or member-admin/admin). */
export function canViewEvent(status: ProjectStatus, role: 'lead' | 'cocreator' | 'override' | null): boolean {
  return VISIBLE_EVENT_STATUSES.includes(status) || role !== null;
}

type EventRole = 'lead' | 'cocreator' | 'override' | null;

/** The user's role on each of `projectIds` in one query (absent = no role; a member-admin is 'override' on all). */
async function eventRoles(db: Db, projectIds: string[], user: SessionUser): Promise<Map<string, EventRole>> {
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
  const ok = drafts.every((id) => { const role = roles.get(id) ?? null; return role === 'lead' || role === 'override'; });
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
 * `assertSeriesPublishable` would pass. Otherwise the plain single-date Publish, and no count is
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
  return all.ok ? { canPublishAll: true, draftCount: all.draftCount } : no;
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
