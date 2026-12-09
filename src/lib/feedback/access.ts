import { notFound } from 'next/navigation';
import { hasAnyRole, isPaidMember, PLATFORM_CONTRIBUTOR_ROLES, requireUser, type SessionUser } from '@/lib/session';

/** The board shows other members' reports: paid members with a platform role only. */
export async function canUseFeedbackBoard(user: SessionUser): Promise<boolean> {
  return hasAnyRole(user, PLATFORM_CONTRIBUTOR_ROLES) && (await isPaidMember(user));
}

export async function requireFeedbackBoard(): Promise<SessionUser> {
  const user = await requireUser();
  if (!(await canUseFeedbackBoard(user))) notFound();
  return user;
}

// The staff-page list is pure, so the dialog (a client component) can use it too.
export { isStaffOnlyPath, STAFF_ONLY_PREFIXES } from './staff-paths';
