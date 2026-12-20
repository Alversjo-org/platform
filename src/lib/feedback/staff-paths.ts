/**
 * Pages where the feedback widget must not take screenshots or pins, because they show
 * other members' data. `/feedback` itself is included (board screens show others' reports);
 * `/feedback/mine` is not.
 */
export const STAFF_ONLY_PREFIXES: readonly string[] = [
  '/boxes',
  '/expenses/review',
  '/expenses/payments',
  '/expenses/settings',
  '/members',
  '/roles',
  '/budget',
  '/fortnox',
  '/project-groups',
  '/ledger',
  '/areas',
  '/map/features',
  '/feedback',
];

export function isStaffOnlyPath(path: string): boolean {
  let p = path.split(/[?#]/)[0];
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  if (p === '/feedback/mine' || p.startsWith('/feedback/mine/')) return false;
  return STAFF_ONLY_PREFIXES.some((prefix) => p === prefix || p.startsWith(prefix + '/'));
}
