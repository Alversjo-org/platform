import type { Role } from '@/db/schema';

/** What it takes to show a member's identity to someone else. */
export type Identifiable = { id: string; name: string; nickname?: string | null; email: string; image?: string | null; isPublicMember: boolean };

export const HIDDEN_MEMBER_NAME = 'A member';

/**
 * Members are private by default. A viewer sees who someone is only if that person is the
 * viewer, has opted in as a public member, or the viewer manages members (member-admin/admin).
 * `viewer` is null for a signed-out reader, who never sees private members.
 */
export function canSeeMember(viewer: { id: string; roles: Role[] } | null, subject: { id: string; isPublicMember: boolean }): boolean {
  if (subject.isPublicMember) return true;
  if (!viewer) return false;
  return viewer.id === subject.id || viewer.roles.includes('admin') || viewer.roles.includes('member-admin');
}

/** The name to show for `subject`, or a neutral label when the viewer isn't allowed to know. */
export function visibleName(viewer: { id: string; roles: Role[] } | null, subject: Identifiable | undefined): string {
  if (!subject || !canSeeMember(viewer, subject)) return HIDDEN_MEMBER_NAME;
  // Never the email: a public member who has not set a name is still just "A member".
  return subject.nickname || subject.name || HIDDEN_MEMBER_NAME;
}
