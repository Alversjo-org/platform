import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { getDb, schema, type Db } from '@/db';
import { outlaysOpenToAll } from '@/lib/features';
import { consentUrl, type ConsentReason } from '@/lib/members/consent';
import type { Role } from '@/db/schema';
import { getAuth } from '@/lib/auth';
import { isActiveNow } from '@/lib/members/status';

export type SessionUser = { id: string; email: string; roles: Role[] };

export async function rolesFor(db: Db, userId: string): Promise<Role[]> {
  const rows = await db.select({ role: schema.userRole.role }).from(schema.userRole).where(eq(schema.userRole.userId, userId));
  return rows.map((r) => r.role);
}

export function hasAnyRole(user: { roles: Role[] }, roles: Role[]): boolean {
  return roles.some((r) => user.roles.includes(r));
}

export const ADMIN_ROLES: Role[] = ['admin'];
export const MEMBER_ADMIN_ROLES: Role[] = ['admin', 'member-admin'];
export const MAPPER_ROLES: Role[] = ['admin', 'mapper'];
export const ROLE_ADMIN_ROLES: Role[] = ['admin', 'role-admin'];
export const TREASURER_ROLES: Role[] = ['admin', 'treasurer'];
export const PLATFORM_CONTRIBUTOR_ROLES: Role[] = ['admin', 'platform-contributor'];

export function isMemberAdmin(user: { roles: Role[] }): boolean {
  return hasAnyRole(user, MEMBER_ADMIN_ROLES);
}

export function isTreasurer(user: { roles: Role[] }): boolean {
  return hasAnyRole(user, TREASURER_ROLES);
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const auth = await getAuth();
  // disableRefresh: a server component can't write cookies, so a refresh here would push the
  // session's end out in the database but leave the browser's cookie on its old expiry (and stop
  // the client from refreshing it, since the row then looks fresh). <SessionRefresh /> does it
  // through the API route instead, which updates both.
  const s = await auth.api.getSession({ headers: await headers(), query: { disableRefresh: true } });
  if (!s) return null;
  const roles = await rolesFor(await getDb(), s.user.id);
  return { id: s.user.id, email: s.user.email, roles };
}

export async function requireUser(): Promise<SessionUser> {
  const u = await getSessionUser();
  if (!u) redirect('/login');
  return u;
}

export async function requireAnyRole(roles: Role[]): Promise<SessionUser> {
  const u = await requireUser();
  // A member who reaches a gated page is not an error to report, just someone in the
  // wrong place: send them to their own homepage.
  if (!hasAnyRole(u, roles)) redirect('/');
  return u;
}

export const requireAdmin = () => requireAnyRole(ADMIN_ROLES);
export const requireMemberAdmin = () => requireAnyRole(MEMBER_ADMIN_ROLES);
export const requireMapper = () => requireAnyRole(MAPPER_ROLES);
export const requireRoleAdmin = () => requireAnyRole(ROLE_ADMIN_ROLES);
export const requirePlatformContributor = () => requireAnyRole(PLATFORM_CONTRIBUTOR_ROLES);
export const requireTreasurer = () => requireAnyRole(TREASURER_ROLES);

export const WIKI_EDITOR_ROLES: Role[] = ['admin', 'wiki-editor'];

export async function isPublicMember(userId: string): Promise<boolean> {
  const db = await getDb();
  const [row] = await db.select({ p: schema.user.isPublicMember }).from(schema.user).where(eq(schema.user.id, userId));
  return row?.p === true;
}

/**
 * Acting visibly (editing the Manual, taking a task, submitting an outlay, adding a wishlist item,
 * publishing an event) puts your name on the result. Private members are asked first, on the
 * consent page; once they say yes they are public members and carry on. `next` is where to
 * go afterwards.
 */
export async function requirePublicMember(user: { id: string }, reason: ConsentReason, next: string): Promise<void> {
  if (!(await isPublicMember(user.id))) redirect(consentUrl(reason, next));
}

/**
 * Editing the Manual puts your name on the page history, so it needs the wiki-editor (or admin)
 * role AND being a public member. A private member can't edit, whatever their role.
 */
export async function canEditWiki(user: SessionUser): Promise<boolean> {
  return hasAnyRole(user, WIKI_EDITOR_ROLES) && (await isPublicMember(user.id));
}

/** For Manual edit pages and actions: no role goes home, a private editor is asked for consent first. */
export async function requireWikiEditor(next = '/wiki'): Promise<SessionUser> {
  const u = await requireAnyRole(WIKI_EDITOR_ROLES);
  await requirePublicMember(u, 'wiki', next);
  return u;
}

/**
 * The finance pages (budget, project groups, Fortnox) are still being built: treasurers and admins
 * get the real page, other paying members an under-construction notice, unpaid members the pay prompt.
 */
export async function requireFinanceViewer(): Promise<{ user: SessionUser; ready: boolean }> {
  const user = await requireUser();
  const ready = hasAnyRole(user, TREASURER_ROLES);
  if (!ready) await assertPaidMember(user);
  return { user, ready };
}

/** Outlays are behind a flag while they are built: admins and treasurers always, everyone else once it is on. */
export function canUseOutlays(user: { roles: Role[] }): boolean {
  return outlaysOpenToAll() || hasAnyRole(user, TREASURER_ROLES);
}

/** For the outlay pages and actions a plain member uses; sends everyone else to the work-in-progress notice. */
export async function requireOutlaysAccess(): Promise<SessionUser> {
  const u = await requirePaidMember();
  if (!canUseOutlays(u)) redirect('/expenses');
  return u;
}

/**
 * The first threshold: everything on the platform except the Manual, the profile and the home
 * page is for paying members. Admins pass whatever their own membership says.
 */
export async function isPaidMember(user: SessionUser): Promise<boolean> {
  if (hasAnyRole(user, ADMIN_ROLES)) return true;
  const db = await getDb();
  const [member] = await db
    .select({ isActiveMember: schema.user.isActiveMember, membershipExpiresAt: schema.user.membershipExpiresAt })
    .from(schema.user)
    .where(eq(schema.user.id, user.id));
  return member !== undefined && isActiveNow(member);
}

/** Events share the paid-member rule. */
export const canSeeEvents = isPaidMember;

const NOT_PAID = 'That part of Alversjö is for paying members. Pay your membership below to open it up.';

/** For pages and actions that need a paid membership: everyone else goes home, where they can pay. */
export async function assertPaidMember(user: SessionUser): Promise<void> {
  if (!(await isPaidMember(user))) redirect(`/?error=${encodeURIComponent(NOT_PAID)}`);
}

export async function requirePaidMember(): Promise<SessionUser> {
  const u = await requireUser();
  await assertPaidMember(u);
  return u;
}

/**
 * Every write on the task board needs a paid membership AND being a public member (the change
 * carries your name). A private member is sent to the consent page and returns to `next`; the
 * attempted action is not replayed. Admins are not exempt. Reading the board never asks.
 */
export async function requireBoardWriter(next: string): Promise<SessionUser> {
  const user = await requirePaidMember();
  await requirePublicMember(user, 'board', next);
  return user;
}

/** For every events page and action except the list, which explains the rule to non-members. */
export async function requireEventAccess(): Promise<SessionUser> {
  const u = await requireUser();
  if (!(await canSeeEvents(u))) redirect('/events');
  return u;
}
