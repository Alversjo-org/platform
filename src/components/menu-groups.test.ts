import { describe, expect, it } from 'vitest';
import type { Role } from '@/db/schema';
import { menuGroups } from './menu-groups';

const as = (...roles: Role[]) => ({ id: 'u1', email: 'u@example.org', roles });
const group = (groups: ReturnType<typeof menuGroups>, title: string) => groups.find((g) => g.title === title);
const hrefs = (groups: ReturnType<typeof menuGroups>) => groups.flatMap((g) => g.rows.map((r) => r.href));

describe('menuGroups', () => {
  it('starts with Home and leaves out the pages that are tabs now', () => {
    const groups = menuGroups(as(), true, 0);
    expect(groups[0]).toEqual({ title: null, rows: [{ href: '/', label: 'Home', hint: 'Start page' }] });
    expect(hrefs(groups)).not.toContain('/wiki');
    expect(hrefs(groups)).not.toContain('/tasks');
  });

  it('puts Wishlist and Budget under You for a paying member', () => {
    expect(group(menuGroups(as(), true, 0), 'You')?.rows.map((r) => r.label)).toEqual(['Edit profile', 'Outlays', 'Wishlist', 'Budget']);
    expect(group(menuGroups(as(), true, 0), 'You')?.rows.at(-1)?.hint).toBe('Under construction');
  });

  it('gives an unpaid member only their profile and no money pages', () => {
    const groups = menuGroups(as(), false, 0);
    expect(group(groups, 'You')?.rows.map((r) => r.href)).toEqual(['/profile']);
    expect(group(groups, 'Money')).toBeUndefined();
    expect(hrefs(groups)).not.toContain('/wishlist');
  });

  it('shows a treasurer Budget once, under Money with the other finance pages', () => {
    const groups = menuGroups(as('treasurer'), true, 0);
    expect(group(groups, 'You')?.rows.map((r) => r.href)).not.toContain('/budget');
    expect(group(groups, 'Money')?.rows.map((r) => r.label)).toEqual(['Budget', 'Project groups', 'Fortnox', 'Explorer', 'Mapper', 'Graphs']);
  });

  it('gives contributors Boxes and the feedback board with its count', () => {
    const groups = menuGroups(as('platform-contributor'), true, 3);
    expect(group(groups, 'You')?.rows.map((r) => r.href)).toContain('/boxes');
    expect(group(groups, 'The app')).toMatchObject({ app: true });
    expect(group(groups, 'The app')?.rows).toContainEqual({ href: '/feedback', label: 'Feedback board', hint: '3 to look at' });
  });

  it('keeps Run the land to the roles that use it', () => {
    expect(group(menuGroups(as(), true, 0), 'Run the land')).toBeUndefined();
    expect(group(menuGroups(as('admin'), true, 0), 'Run the land')?.rows.map((r) => r.label)).toEqual(['Members', 'Edit map', 'Roles']);
  });
});
