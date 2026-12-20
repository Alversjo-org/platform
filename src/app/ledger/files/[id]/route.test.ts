import { beforeEach, describe, expect, it, vi } from 'vitest';

const getSessionUser = vi.fn();
const getVoucherFile = vi.fn();
const storageGet = vi.fn();
vi.mock('@/lib/session', () => ({
  getSessionUser: () => getSessionUser(),
  isTreasurer: (u: { roles: string[] }) => u.roles.includes('treasurer') || u.roles.includes('admin'),
}));
vi.mock('@/db', () => ({ getDb: async () => ({}) }));
vi.mock('@/lib/ledger/voucher-files', () => ({ getVoucherFile: (_db: unknown, id: string) => getVoucherFile(id) }));
vi.mock('@/lib/images/storage', () => ({ getImageStorage: () => ({ get: (key: string) => storageGet(key) }) }));

import { GET } from './route';

const call = (id: string) => GET(new Request('http://x'), { params: Promise.resolve({ id }) });

describe('GET /ledger/files/[id]', () => {
  beforeEach(() => {
    getVoucherFile.mockImplementation(async (id: string) => (id === 'x1' ? { id: 'x1', fileName: 'kvitto 1.pdf', contentType: 'application/pdf', storageKey: 'fortnox-files/A2/f1' } : null));
    storageGet.mockResolvedValue({ buffer: Buffer.from('%PDF'), contentType: 'image/webp' });
  });

  it('serves a treasurer the file with its stored content type', async () => {
    getSessionUser.mockResolvedValue({ id: 'u', email: 'e', roles: ['treasurer'] });
    const res = await call('x1');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/pdf');
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Disposition')).toBe('inline; filename="kvitto_1.pdf"');
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('%PDF');
  });

  it('sandboxes every file and forces a download for anything but a receipt type', async () => {
    getSessionUser.mockResolvedValue({ id: 'u', email: 'e', roles: ['treasurer'] });
    getVoucherFile.mockResolvedValue({ id: 'x2', fileName: 'x.svg', contentType: 'image/svg+xml', storageKey: 'k' });
    const res = await call('x2');
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="x.svg"');
    expect(res.headers.get('Content-Security-Policy')).toBe("sandbox; default-src 'none'");
  });

  it('hides files from members without the role', async () => {
    getSessionUser.mockResolvedValue({ id: 'u', email: 'e', roles: [] });
    expect((await call('x1')).status).toBe(404);
  });

  it('asks for a sign-in when signed out', async () => {
    getSessionUser.mockResolvedValue(null);
    expect((await call('x1')).status).toBe(401);
  });

  it('gives 404 for an unknown file', async () => {
    getSessionUser.mockResolvedValue({ id: 'u', email: 'e', roles: ['admin'] });
    expect((await call('nope')).status).toBe(404);
  });
});
