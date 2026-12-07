import { and, count, eq, inArray, isNull } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { Project } from '@/db/schema';
import { logDecision } from '@/lib/decision-log';
import { transitionStatus } from '@/lib/projects/service';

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
  return db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    const project = await transitionStatus(txDb, { projectId: input.projectId, to: 'cancelled', actorUserId: input.actorUserId });
    const cleared = await tx.update(schema.eventSignup)
      .set({ status: 'event_cancelled', reinvitedAt: null })
      .where(and(eq(schema.eventSignup.eventProjectId, input.projectId), inArray(schema.eventSignup.status, ['going', 'waitlist'])))
      .returning({ userId: schema.eventSignup.userId });
    const users = cleared.length > 0
      ? await tx.select({ id: schema.user.id, email: schema.user.email }).from(schema.user).where(inArray(schema.user.id, cleared.map((c) => c.userId)))
      : [];
    const emails = new Map(users.map((u) => [u.id, u.email]));
    await logDecision(txDb, {
      entity: 'project', entityId: input.projectId, actorUserId: input.actorUserId, action: 'signups_cleared', diff: { count: cleared.length },
    });
    return { project, cleared: cleared.map((c) => ({ userId: c.userId, email: emails.get(c.userId)! })) };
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
