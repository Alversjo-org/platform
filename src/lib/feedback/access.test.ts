import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const isPaidMember = vi.hoisted(() => vi.fn());
vi.mock('@/lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/session')>()),
  isPaidMember,
}));

import { canUseFeedbackBoard, isStaffOnlyPath } from './access';
import type { SessionUser } from '@/lib/session';

describe('isStaffOnlyPath', () => {
  it('matches staff prefixes, ignoring query, hash and trailing slash', () => {
    for (const p of ['/members/abc', '/expenses/review?x=1', '/budget/', '/feedback', '/boxes#top', '/ledger/explorer/x', '/ledger/files/f1']) {
      expect(isStaffOnlyPath(p), p).toBe(true);
    }
  });
  it('does not match other paths', () => {
    for (const p of ['/expenses', '/membersx', '/feedback/mine', '/events/x']) {
      expect(isStaffOnlyPath(p), p).toBe(false);
    }
  });
});

describe('guard coverage', () => {
  const guards = [
    'requireAnyRole(', 'requireAdmin(', 'requireMemberAdmin(', 'requireMapper(', 'requireRoleAdmin(',
    'requirePlatformContributor(', 'requireTreasurer(', 'requireFinanceViewer(', 'requireFeedbackBoard(',
  ];
  it('every role-gated page is listed as staff-only', () => {
    const appDir = path.join(process.cwd(), 'src/app');
    const pages = (readdirSync(appDir, { recursive: true }) as string[])
      .filter((f) => f.endsWith('page.tsx') && path.basename(f) === 'page.tsx');
    const missing: string[] = [];
    for (const rel of pages) {
      const src = readFileSync(path.join(appDir, rel), 'utf8');
      if (!guards.some((g) => src.includes(g))) continue;
      const segments = path.dirname(rel).split(path.sep).filter((s) => s !== '.' && !/^\(.*\)$/.test(s));
      const route = '/' + segments.map((s) => s.replace(/^\[(.*)\]$/, '$1')).join('/');
      if (!isStaffOnlyPath(route)) missing.push(route);
    }
    expect(missing, `role-gated routes missing from STAFF_ONLY_PREFIXES: ${missing.join(', ')}`).toEqual([]);
  });
});

describe('canUseFeedbackBoard', () => {
  beforeEach(() => isPaidMember.mockReset());
  const user = (roles: SessionUser['roles']): SessionUser => ({ id: 'u', email: 'u@example.org', roles });

  it('allows a paid contributor', async () => {
    isPaidMember.mockResolvedValue(true);
    expect(await canUseFeedbackBoard(user(['platform-contributor']))).toBe(true);
  });
  it('refuses an unpaid admin', async () => {
    isPaidMember.mockResolvedValue(false);
    expect(await canUseFeedbackBoard(user(['admin']))).toBe(false);
  });
  it('refuses a paid member without a role', async () => {
    isPaidMember.mockResolvedValue(true);
    expect(await canUseFeedbackBoard(user([]))).toBe(false);
  });
});
