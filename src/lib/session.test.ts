import { describe, expect, it, vi } from 'vitest';
import { createDb, schema, type Db } from '@/db';

let currentDb: Db;
let sessionUserId: string | null = null;
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url); } }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/lib/auth', () => ({
  getAuth: async () => ({ api: { getSession: async () => (sessionUserId ? { user: { id: sessionUserId, email: `${sessionUserId}@example.org` } } : null) } }),
}));
vi.mock('@/db', async (orig) => ({ ...(await orig<typeof import('@/db')>()), getDb: async () => currentDb }));

import {
  ADMIN_ROLES, canEditWiki, canSeeEvents, isPaidMember, hasAnyRole, isMemberAdmin, isTreasurer, MAPPER_ROLES, MEMBER_ADMIN_ROLES, ROLE_ADMIN_ROLES, requireBoardWriter, rolesFor, TREASURER_ROLES,
} from './session';

describe('hasAnyRole', () => {
  it('is true when the user holds any of the listed roles', () => {
    expect(hasAnyRole({ roles: ['mapper'] }, ['admin', 'mapper'])).toBe(true);
  });
  it('is false when the user holds none of the listed roles', () => {
    expect(hasAnyRole({ roles: [] }, ['admin', 'mapper'])).toBe(false);
  });
  it('does not treat admin as implicitly satisfying an unlisted role', () => {
    expect(hasAnyRole({ roles: ['admin'] }, ['mapper'])).toBe(false);
  });
});

describe('isMemberAdmin', () => {
  it('is true for admin and member-admin, false for mapper or no roles', () => {
    expect(isMemberAdmin({ roles: ['admin'] })).toBe(true);
    expect(isMemberAdmin({ roles: ['member-admin'] })).toBe(true);
    expect(isMemberAdmin({ roles: ['mapper'] })).toBe(false);
    expect(isMemberAdmin({ roles: [] })).toBe(false);
  });
});

describe('isTreasurer', () => {
  it('is true for admin and treasurer, false for mapper or no roles', () => {
    expect(isTreasurer({ roles: ['admin'] })).toBe(true);
    expect(isTreasurer({ roles: ['treasurer'] })).toBe(true);
    expect(isTreasurer({ roles: ['mapper'] })).toBe(false);
    expect(isTreasurer({ roles: [] })).toBe(false);
  });
});

describe('named-wrapper role lists', () => {
  it('each wrapper admits exactly the roles it is supposed to, and nothing else', () => {
    expect(ADMIN_ROLES).toEqual(['admin']);
    expect(MEMBER_ADMIN_ROLES).toEqual(['admin', 'member-admin']);
    expect(MAPPER_ROLES).toEqual(['admin', 'mapper']);
    expect(ROLE_ADMIN_ROLES).toEqual(['admin', 'role-admin']);
    expect(TREASURER_ROLES).toEqual(['admin', 'treasurer']);
  });

  it('a member-admin-only user does not satisfy the mapper gate', () => {
    expect(hasAnyRole({ roles: ['member-admin'] }, MAPPER_ROLES)).toBe(false);
  });

  it('a mapper-only user does not satisfy the member-admin gate', () => {
    expect(hasAnyRole({ roles: ['mapper'] }, MEMBER_ADMIN_ROLES)).toBe(false);
  });

  it('a mapper-only user satisfies the mapper gate', () => {
    expect(hasAnyRole({ roles: ['mapper'] }, MAPPER_ROLES)).toBe(true);
  });

  it('admin alone satisfies every gate', () => {
    for (const roles of [ADMIN_ROLES, MEMBER_ADMIN_ROLES, MAPPER_ROLES, ROLE_ADMIN_ROLES]) {
      expect(hasAnyRole({ roles: ['admin'] }, roles)).toBe(true);
    }
  });
});

describe('rolesFor', () => {
  let db: Db;

  it('returns every role row for a user, and an empty array for a user with none', async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values([{ id: 'u1', email: 'a@example.org' }, { id: 'u2', email: 'b@example.org' }]);
    await db.insert(schema.userRole).values([
      { userId: 'u1', role: 'admin' },
      { userId: 'u1', role: 'mapper' },
    ]);
    expect((await rolesFor(db, 'u1')).sort()).toEqual(['admin', 'mapper']);
    expect(await rolesFor(db, 'u2')).toEqual([]);
  });
});

describe('canSeeEvents', () => {
  const day = 24 * 60 * 60 * 1000;
  it('admits paid members and admins, not lapsed or unpaid members', async () => {
    currentDb = await createDb('pglite://memory');
    await currentDb.insert(schema.user).values([
      { id: 'paid', email: 'paid@example.org', isActiveMember: true, membershipExpiresAt: new Date(Date.now() + 30 * day) },
      { id: 'lapsed', email: 'lapsed@example.org', isActiveMember: true, membershipExpiresAt: new Date(Date.now() - day) },
      { id: 'never', email: 'never@example.org' },
      { id: 'admin', email: 'admin@example.org' },
    ]);
    expect(await canSeeEvents({ id: 'paid', email: 'paid@example.org', roles: [] })).toBe(true);
    expect(await canSeeEvents({ id: 'lapsed', email: 'lapsed@example.org', roles: [] })).toBe(false);
    expect(await canSeeEvents({ id: 'never', email: 'never@example.org', roles: ['mapper'] })).toBe(false);
    expect(await canSeeEvents({ id: 'admin', email: 'admin@example.org', roles: ['admin'] })).toBe(true);
  });
});

describe('canEditWiki', () => {
  it('needs the wiki-editor or admin role AND being a public member', async () => {
    currentDb = await createDb('pglite://memory');
    await currentDb.insert(schema.user).values([
      { id: 'priv', email: 'priv@example.org', isPublicMember: false },
      { id: 'pub', email: 'pub@example.org', isPublicMember: true },
    ]);
    expect(await canEditWiki({ id: 'priv', email: 'priv@example.org', roles: ['wiki-editor'] })).toBe(false);
    expect(await canEditWiki({ id: 'priv', email: 'priv@example.org', roles: ['admin'] })).toBe(false);
    expect(await canEditWiki({ id: 'pub', email: 'pub@example.org', roles: [] })).toBe(false);
    expect(await canEditWiki({ id: 'pub', email: 'pub@example.org', roles: ['wiki-editor'] })).toBe(true);
    expect(await canEditWiki({ id: 'pub', email: 'pub@example.org', roles: ['admin'] })).toBe(true);
  });
});

describe('isPaidMember (the first threshold)', () => {
  it('is true for an active paid member and for an admin, false for unpaid or lapsed members; canSeeEvents is the same rule', async () => {
    currentDb = await createDb('pglite://memory');
    const day = 86_400_000;
    await currentDb.insert(schema.user).values([
      { id: 'paid', email: 'paid@example.org', isActiveMember: true, membershipExpiresAt: new Date(Date.now() + day) },
      { id: 'lapsed', email: 'lapsed@example.org', isActiveMember: true, membershipExpiresAt: new Date(Date.now() - day) },
      { id: 'never', email: 'never@example.org' },
      { id: 'boss', email: 'boss@example.org' },
    ]);
    const u = (id: string, roles: Parameters<typeof hasAnyRole>[0]['roles'] = []) => ({ id, email: `${id}@example.org`, roles });
    expect(await isPaidMember(u('paid'))).toBe(true);
    expect(await isPaidMember(u('lapsed'))).toBe(false);
    expect(await isPaidMember(u('never'))).toBe(false);
    expect(await isPaidMember(u('never', ['treasurer', 'wiki-editor']))).toBe(false);
    expect(await isPaidMember(u('boss', ['admin']))).toBe(true);
    expect(await canSeeEvents(u('never'))).toBe(false);
  });
});

describe('requireBoardWriter (every board write needs paid AND public)', () => {
  const day = 86_400_000;
  const paid = { isActiveMember: true, membershipExpiresAt: new Date(Date.now() + day) };
  async function setup() {
    currentDb = await createDb('pglite://memory');
    await currentDb.insert(schema.user).values([
      { id: 'priv', email: 'priv@example.org', isPublicMember: false, ...paid },
      { id: 'pub', email: 'pub@example.org', isPublicMember: true, ...paid },
      { id: 'unpaid', email: 'unpaid@example.org', isPublicMember: true },
      { id: 'boss', email: 'boss@example.org', isPublicMember: false },
    ]);
    await currentDb.insert(schema.userRole).values({ userId: 'boss', role: 'admin' });
  }
  it('sends a private paid member to consent, returning to next', async () => {
    await setup();
    sessionUserId = 'priv';
    await expect(requireBoardWriter('/tasks')).rejects.toThrow(new Error('/consent?for=board&next=%2Ftasks'));
  });
  it('passes a public paid member and returns the user', async () => {
    await setup();
    sessionUserId = 'pub';
    expect(await requireBoardWriter('/tasks')).toMatchObject({ id: 'pub', email: 'pub@example.org' });
  });
  it('sends an unpaid member home with the pay prompt, not to consent', async () => {
    await setup();
    sessionUserId = 'unpaid';
    const err = await requireBoardWriter('/tasks').catch((e: Error) => e);
    expect((err as Error).message).toMatch(/^\/\?error=/);
    expect((err as Error).message).not.toContain('consent');
  });
  it('does not exempt admins from consent', async () => {
    await setup();
    sessionUserId = 'boss';
    await expect(requireBoardWriter('/tasks')).rejects.toThrow(new Error('/consent?for=board&next=%2Ftasks'));
  });
});
