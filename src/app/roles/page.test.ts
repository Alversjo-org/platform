import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { requireRoleAdmin, rolesFor } from '@/lib/session';
import { listRoleDirectory, getRoleDirectoryMember } from '@/lib/roles/directory';
import { listPendingRoleRequests } from '@/lib/roles/request-service';
import RolesPage from './page';

vi.mock('@/components/app-shell', () => ({ AppShell: ({ children }: { children: ReactNode }) => children }));
vi.mock('next/link', () => ({ default: ({ children, href }: { children: ReactNode; href: string }) => createElement('a', { href }, children) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({}), redirect: vi.fn() }));
vi.mock('@/db', () => ({ getDb: () => ({}) }));
vi.mock('@/lib/roles/directory', () => ({ listRoleDirectory: vi.fn(), getRoleDirectoryMember: vi.fn() }));
vi.mock('@/lib/session', () => ({ requireRoleAdmin: vi.fn(), rolesFor: vi.fn(), hasAnyRole: (actor: { roles: string[] }, roles: string[]) => roles.some(r => actor.roles.includes(r)) }));
vi.mock('@/lib/roles/request-service', () => ({ listPendingRoleRequests: vi.fn() }));
vi.mock('./actions', () => ({ setUserRoleAction: vi.fn(), decideRoleRequestAction: vi.fn() }));

const actor = { id: 'manager', email: 'manager@example.org', roles: ['role-admin'] as ['role-admin'] };
const member = { id: 'u26', name: 'Test Member', nickname: null, email: 'member@example.org' };
const view = async (params: Record<string, string>) => renderToStaticMarkup(await RolesPage({ searchParams: Promise.resolve(params) }));
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRoleAdmin).mockResolvedValue(actor);
  vi.mocked(listPendingRoleRequests).mockResolvedValue([]);
  vi.mocked(listRoleDirectory).mockResolvedValue({ members: [member], hasNext: false });
  vi.mocked(getRoleDirectoryMember).mockResolvedValue(member);
  vi.mocked(rolesFor).mockResolvedValue(['mapper']);
});
it('authorizes before reading the directory', async () => {
  vi.mocked(requireRoleAdmin).mockRejectedValueOnce(new Error('redirect'));
  await expect(view({ q: 'a' })).rejects.toThrow('redirect');
  expect(listRoleDirectory).not.toHaveBeenCalled();
  expect(listPendingRoleRequests).not.toHaveBeenCalled();
});
it('renders an empty finder without directory reads or switches', async () => {
  for (const params of [{}, { q: '   ' }, { mode: 'role' }]) {
    expect(await view(params as Record<string, string>)).not.toContain('role="switch"');
  }
  expect(listRoleDirectory).not.toHaveBeenCalled();
  expect(getRoleDirectoryMember).not.toHaveBeenCalled();
  expect(listPendingRoleRequests).toHaveBeenCalledTimes(3);
});
it('renders only the requested results with member links', async () => {
  expect(await view({ q: 'Test' })).toContain('/roles?q=Test&amp;member=u26');
  expect(listRoleDirectory).toHaveBeenCalledWith({}, { q: 'Test' }, 1);
  expect(getRoleDirectoryMember).not.toHaveBeenCalled();
});
it('reads only the selected person on a detail link', async () => {
  expect(await view({ mode: 'role', role: 'mapper', page: '2', member: 'u26' })).toContain('member@example.org');
  expect(getRoleDirectoryMember).toHaveBeenCalledWith({}, 'u26');
  expect(listRoleDirectory).not.toHaveBeenCalled();
  expect(listPendingRoleRequests).not.toHaveBeenCalled();
});
it('shows persisted switches, locks protected roles, and preserves the exact return path', async () => {
  const html = await view({ mode: 'role', role: 'mapper', page: '2', member: 'u26' });
  const switches = html.match(/<button[^>]+role="switch"[^>]*>/g) ?? [];
  expect(switches).toHaveLength(7);
  expect(switches.filter(b => b.includes(' disabled=""'))).toHaveLength(2);
  expect(switches.find(b => b.includes('aria-label="Superadmin"'))).toContain(' disabled=""');
  expect(switches.find(b => b.includes('aria-label="Role-Manager"'))).toContain(' disabled=""');
  expect(switches.find(b => b.includes('aria-label="Mapper"'))).toContain('aria-checked="true"');
  expect(html).toContain('value="/roles?mode=role&amp;role=mapper&amp;page=2&amp;member=u26"');
  expect(html).toContain('href="/roles?mode=role&amp;role=mapper&amp;page=2"');
  vi.mocked(rolesFor).mockResolvedValueOnce([]);
  vi.mocked(requireRoleAdmin).mockResolvedValueOnce({ ...actor, roles: ['admin'] });
  const admin = await view({ member: 'u26' });
  expect(admin.match(/aria-checked="false"/g)).toHaveLength(7);
  expect(admin).not.toContain('disabled=""');
});
it('shows a missing member and a way back', async () => {
  vi.mocked(getRoleDirectoryMember).mockResolvedValueOnce(undefined);
  const html = await view({ member: 'absent', q: 'sample' });
  expect(html).toContain('Member could not be found');
  expect(html).toContain('href="/roles?q=sample"');
  expect(html).not.toContain('role="switch"');
});
it('keeps Previous when a revocation empties page two', async () => {
  vi.mocked(listRoleDirectory).mockResolvedValueOnce({ members: [], hasNext: false });
  const html = await view({ mode: 'role', role: 'mapper', page: '2' });
  expect(html).toContain('No members on this page');
  expect(html).toContain('href="/roles?mode=role&amp;role=mapper"');
});
