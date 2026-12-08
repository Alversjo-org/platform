import { and, count, eq, inArray, isNull } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Project } from '@/db/schema';
import { logDecision } from '@/lib/decision-log';
import { actorById, hasPermissionOnAll, SeriesCancelNotAllowedError } from '@/lib/projects/authorization';
import { getProject, InvalidTransitionError, listLiveSeriesDatesFrom, NotInSeriesError, transitionStatus } from '@/lib/projects/service';
import { formatSeriesDate } from './format';

export type Member = { userId: string; email: string };

/** How many people cancelling would clear and e-mail: the event's going and waitlist sign-ups. */
export async function countActiveSignups(db: Db, projectId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(schema.eventSignup)
    .where(and(eq(schema.eventSignup.eventProjectId, projectId), inArray(schema.eventSignup.status, ['going', 'waitlist'])));
  return Number(row?.n ?? 0);
}

/**
 * Cancels an event and clears its going/waitlist sign-ups in one transaction.
 * Throws InvalidTransitionError if the event is not cancellable (so a second press clears and mails nobody).
 */
export async function cancelEvent(db: Db, input: { projectId: string; actorUserId: string }): Promise<{ project: Project; cleared: Member[] }> {
  return db.transaction((tx) => cancelInTransaction(tx as unknown as Db, input));
}

/** `cancelEvent`'s work inside the caller's transaction: status → cancelled, then going/waitlist sign-ups → event_cancelled (logged). */
async function cancelInTransaction(txDb: Db, input: { projectId: string; actorUserId: string }): Promise<{ project: Project; cleared: Member[] }> {
  const project = await transitionStatus(txDb, { projectId: input.projectId, to: 'cancelled', actorUserId: input.actorUserId });
  const cleared = await txDb.update(schema.eventSignup)
    .set({ status: 'event_cancelled', reinvitedAt: null })
    .where(and(eq(schema.eventSignup.eventProjectId, input.projectId), inArray(schema.eventSignup.status, ['going', 'waitlist'])))
    .returning({ userId: schema.eventSignup.userId });
  const users = cleared.length > 0
    ? await txDb.select({ id: schema.user.id, email: schema.user.email }).from(schema.user).where(inArray(schema.user.id, cleared.map((c) => c.userId)))
    : [];
  const emails = new Map(users.map((u) => [u.id, u.email]));
  await logDecision(txDb, {
    entity: 'project', entityId: input.projectId, actorUserId: input.actorUserId, action: 'signups_cleared', diff: { count: cleared.length },
  });
  return { project, cleared: cleared.map((c) => ({ userId: c.userId, email: emails.get(c.userId)! })) };
}

/** A member cleared by `cancelRestOfSeries`, with each of their cancelled dates (`formatSeriesDate`, in series order). */
export type ClearedMember = Member & { dates: string[] };

/**
 * "Cancel the rest of this series": from this date on (`seriesIndex` >= this one's), published and
 * closed dates are cancelled with their going/waitlist sign-ups cleared (as `cancelEvent`), draft dates
 * are archived, and dates already cancelled or archived are skipped; earlier dates are untouched. All
 * in one transaction. The actor needs the manage permission on every date it changes, checked here
 * (SeriesCancelNotAllowedError, nothing changed). `cleared` lists each member once with all of their
 * cancelled dates, formatted before any state change, so the caller can send one mail per member.
 * A one-off event throws NotInSeriesError. When nothing from this date on is left to change (e.g. a
 * second press) it throws InvalidTransitionError, like a second `cancelEvent`, so nobody is mailed twice.
 */
export async function cancelRestOfSeries(
  db: Db,
  input: { projectId: string; actorUserId: string },
): Promise<{ cancelled: Project[]; archived: Project[]; cleared: ClearedMember[] }> {
  return db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    const current = await getProject(txDb, input.projectId);
    if (!current.seriesId) throw new NotInSeriesError();
    const rest = await listLiveSeriesDatesFrom(txDb, current, { includeThis: true });
    if (rest.length === 0) throw new InvalidTransitionError(current.status, 'cancelled');
    if (!(await hasPermissionOnAll(txDb, rest.map((d) => d.project.id), await actorById(txDb, input.actorUserId), 'manage'))) {
      throw new SeriesCancelNotAllowedError();
    }
    // Every date string is made before the first status changes (R10: notices are built before any state change).
    const whenOf = new Map(rest.map(({ project, details }) => [project.id, details ? formatSeriesDate(details.startsAt, details.endsAt) : 'the planned date']));
    const cancelled: Project[] = [];
    const archived: Project[] = [];
    const byMember = new Map<string, ClearedMember>();
    for (const { project } of rest) {
      if (project.status === 'draft') {
        archived.push(await transitionStatus(txDb, { projectId: project.id, to: 'archived', actorUserId: input.actorUserId }));
        continue;
      }
      const res = await cancelInTransaction(txDb, { projectId: project.id, actorUserId: input.actorUserId });
      cancelled.push(res.project);
      for (const m of res.cleared) {
        const entry = byMember.get(m.userId) ?? { ...m, dates: [] };
        entry.dates.push(whenOf.get(project.id)!);
        byMember.set(m.userId, entry);
      }
    }
    return { cancelled, archived, cleared: [...byMember.values()] };
  });
}

/** Members cleared by a cancellation who have not been told the event is back on. Only while the event is published. */
export async function listReinvitable(db: Db, projectId: string): Promise<Member[]> {
  return db.select({ userId: schema.eventSignup.userId, email: schema.user.email }).from(schema.eventSignup)
    .innerJoin(schema.project, eq(schema.project.id, schema.eventSignup.eventProjectId))
    .innerJoin(schema.user, eq(schema.user.id, schema.eventSignup.userId))
    .where(and(
      eq(schema.eventSignup.eventProjectId, projectId),
      eq(schema.eventSignup.status, 'event_cancelled'),
      isNull(schema.eventSignup.reinvitedAt),
      eq(schema.project.status, 'published'),
    ));
}

/** Marks members as invited; returns only the rows this call changed, so a repeat call mails nobody. */
export async function markReinvited(db: Db, input: { projectId: string; userIds: string[] }): Promise<Member[]> {
  if (input.userIds.length === 0) return [];
  const changed = await db.update(schema.eventSignup).set({ reinvitedAt: new Date() })
    .where(and(
      eq(schema.eventSignup.eventProjectId, input.projectId),
      inArray(schema.eventSignup.userId, input.userIds),
      eq(schema.eventSignup.status, 'event_cancelled'),
      isNull(schema.eventSignup.reinvitedAt),
    ))
    .returning({ userId: schema.eventSignup.userId });
  if (changed.length === 0) return [];
  const users = await db.select({ id: schema.user.id, email: schema.user.email }).from(schema.user).where(inArray(schema.user.id, changed.map((c) => c.userId)));
  const emails = new Map(users.map((u) => [u.id, u.email]));
  return changed.map((c) => ({ userId: c.userId, email: emails.get(c.userId)! }));
}
