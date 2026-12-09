import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { schema, type Db } from '@/db';
import type { Role, User } from '@/db/schema';
import { UserNotFoundError } from './service';

/** The one Stripe call this module needs, so tests can pass a fake. */
export type StripeEmailClient = { customers: { update(id: string, params: { email: string }): Promise<unknown> } };

export class InvalidEmailError extends Error { constructor() { super('Not a valid email address.'); this.name = 'InvalidEmailError'; } }
export class SameEmailError extends Error { constructor() { super('That is already the current email.'); this.name = 'SameEmailError'; } }
export class EmailInUseError extends Error { constructor() { super('That email is already used by another account.'); this.name = 'EmailInUseError'; } }
export class RoleHolderEmailError extends Error {
  constructor() { super('Only a Superadmin can change the email of a Superadmin, Role-Manager, Treasurer or Member-Manager.'); this.name = 'RoleHolderEmailError'; }
}
/**
 * Whoever controls an email can sign in as its account. These roles would give a Member-Manager
 * more than they have (a Role-Manager can grant Superadmin; a Treasurer sees bank details and
 * Fortnox), or let them take over a peer, so only a Superadmin changes these members' emails.
 */
export const EMAIL_PROTECTED_ROLES: Role[] = ['admin', 'role-admin', 'treasurer', 'member-admin'];

export class StripeEmailUpdateError extends Error {
  constructor(cause: unknown) { super("Stripe couldn't be updated, so nothing was changed. Try again later.", { cause }); this.name = 'StripeEmailUpdateError'; }
}

/**
 * Trimmed and lower-case, and valid by the same check better-auth applies before sending a login
 * code (zod's email). better-auth finds users by the lower-cased address, so an email saved with
 * capitals, or one zod refuses, could never sign in with a code again.
 */
export function normalizeEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (!z.email().safeParse(email).success) throw new InvalidEmailError();
  return email;
}

async function findUser(db: Db, id: string): Promise<User> {
  const [row] = await db.select().from(schema.user).where(eq(schema.user.id, id));
  if (!row) throw new UserNotFoundError(id);
  return row;
}

/** Throws unless `email` (already normalized) is new for this user and no other account uses it in any casing. */
export async function assertEmailAvailable(db: Db, userId: string, email: string): Promise<void> {
  const user = await findUser(db, userId);
  if (user.email.toLowerCase() === email) throw new SameEmailError();
  const [other] = await db
    .select({ id: schema.user.id })
    .from(schema.user)
    .where(and(sql`lower(${schema.user.email}) = ${email}`, ne(schema.user.id, userId)));
  if (other) throw new EmailInUseError();
}

/**
 * Member-Manager change: no code needed. Stripe first, then the platform, so a Stripe failure
 * leaves everything as it was. `getStripe` is only called for a member linked to a Stripe customer.
 * Only a Superadmin may change the email of someone holding an EMAIL_PROTECTED_ROLES role.
 */
export async function changeMemberEmail(
  db: Db, getStripe: () => StripeEmailClient, input: { actor: { id: string; roles: Role[] }; id: string; email: string },
): Promise<User> {
  const email = normalizeEmail(input.email);
  if (!input.actor.roles.includes('admin')) {
    const [held] = await db.select({ role: schema.userRole.role }).from(schema.userRole).where(and(eq(schema.userRole.userId, input.id), inArray(schema.userRole.role, EMAIL_PROTECTED_ROLES))).limit(1);
    if (held) throw new RoleHolderEmailError();
  }
  await assertEmailAvailable(db, input.id, email);
  const user = await findUser(db, input.id);
  if (user.stripeCustomerId) {
    try {
      await getStripe().customers.update(user.stripeCustomerId, { email });
    } catch (e) {
      throw new StripeEmailUpdateError(e);
    }
  }
  const [row] = await db.update(schema.user).set({ email, emailVerified: true }).where(eq(schema.user.id, input.id)).returning();
  if (!row) throw new UserNotFoundError(input.id);
  return row;
}

/** After a member changed their own email (better-auth saved it): copy it to their Stripe customer. False if that failed. */
export async function pushEmailToStripe(db: Db, getStripe: () => StripeEmailClient, userId: string): Promise<boolean> {
  const user = await findUser(db, userId);
  if (!user.stripeCustomerId) return true;
  try {
    await getStripe().customers.update(user.stripeCustomerId, { email: user.email });
    return true;
  } catch (e) {
    console.error(`[email-change] Stripe customer ${user.stripeCustomerId} still has the old email`, e);
    return false;
  }
}
