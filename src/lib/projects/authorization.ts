import { and, eq, inArray } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { EventDetails, Project, ProjectMemberRole, ProjectStatus } from '@/db/schema';
import { listSeriesDates, VISIBLE_EVENT_STATUSES } from './service';
import { isMemberAdmin, type SessionUser } from '@/lib/session';

export class NotAuthorizedError extends Error {
  constructor(action: string) { super(`Not authorized to ${action}`); this.name = 'NotAuthorizedError'; }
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
  // Straight from project (not listSeriesDates) so a draft without details is checked too.
  const drafts = (await db.select({ id: schema.project.id }).from(schema.project)
    .where(and(eq(schema.project.seriesId, seriesId), eq(schema.project.status, 'draft')))).map((r) => r.id);
  const roles = await eventRoles(db, drafts, user);
  for (const id of drafts) {
    const role = roles.get(id) ?? null;
    if (role !== 'lead' && role !== 'override') throw new NotAuthorizedError('publish every date in this series');
  }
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
