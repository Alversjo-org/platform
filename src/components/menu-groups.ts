import { PLATFORM_CONTRIBUTOR_ROLES, hasAnyRole, isMemberAdmin, isTreasurer, type SessionUser } from '@/lib/session';

export type MenuRow = { href: string; label: string; hint: string };
/** `title: null` is the untitled Home group; `app` is where the page adds the feedback rows. */
export type MenuGroup = { title: string | null; rows: MenuRow[]; app?: true };

/**
 * The phone's Menu page (`/more`): everything that isn't a tab. Events, Tasks, Manual and Map are
 * tabs, so they aren't here. Each row shows only to those who can use the page.
 */
export function menuGroups(user: SessionUser, paid: boolean, feedbackCount: number): MenuGroup[] {
  const contributor = paid && hasAnyRole(user, PLATFORM_CONTRIBUTOR_ROLES);
  const treasurer = isTreasurer(user);
  const groups: MenuGroup[] = [
    { title: null, rows: [{ href: '/', label: 'Home', hint: 'Start page' }] },
    { title: 'You', rows: [
      { href: '/profile', label: 'Edit profile', hint: 'Name, photo, phone' },
      ...(paid ? [
        { href: '/expenses', label: 'Outlays', hint: 'Get paid back' },
        { href: '/wishlist', label: 'Wishlist', hint: 'Stuff we want to buy' },
      ] : []),
      // Treasurers find Budget under Money with the other finance pages.
      ...(paid && !treasurer ? [{ href: '/budget', label: 'Budget', hint: 'Under construction' }] : []),
      ...(contributor ? [{ href: '/boxes', label: 'Boxes', hint: 'Your cloud dev boxes' }] : []),
    ] },
    { title: 'Run the land', rows: [
      ...(isMemberAdmin(user) ? [{ href: '/members', label: 'Members', hint: 'Who is a member' }] : []),
      ...(hasAnyRole(user, ['admin', 'mapper']) ? [{ href: '/map/features', label: 'Edit map', hint: 'Areas, places, borders, paths' }] : []),
      ...(hasAnyRole(user, ['admin', 'role-admin']) ? [{ href: '/roles', label: 'Roles', hint: 'Who can do what' }] : []),
    ] },
    { title: 'Money', rows: treasurer ? [
      { href: '/budget', label: 'Budget', hint: 'The year’s plan' },
      { href: '/project-groups', label: 'Project groups', hint: 'Cost centres' },
      { href: '/fortnox', label: 'Fortnox', hint: 'Bookkeeping link' },
      { href: '/ledger/explorer', label: 'Explorer', hint: 'Browse the books' },
      { href: '/ledger/mapper', label: 'Mapper', hint: 'Sort costs and income' },
      { href: '/ledger/graphs', label: 'Graphs', hint: 'Where the money goes' },
    ] : [] },
    { title: 'The app', app: true, rows: [
      { href: '/feedback/mine', label: 'My feedback', hint: 'What you sent' },
      ...(contributor ? [{ href: '/feedback', label: 'Feedback board', hint: feedbackCount > 0 ? `${feedbackCount} to look at` : 'What members sent' }] : []),
    ] },
  ];
  return groups.filter((g) => g.rows.length > 0 || g.app);
}
