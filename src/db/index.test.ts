import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createDb, getDb, pendingMigrations, schema } from './index';

describe('createDb', () => {
  // These tests are the ones that exercise the real migrations, so they opt out of the
  // migrated snapshot the rest of the suite loads (vitest.global-setup.ts).
  beforeAll(() => { vi.stubEnv('ALVERSJO_PGLITE_TEMPLATE', ''); });
  afterAll(() => { vi.unstubAllEnvs(); });

  it('opens an in-memory PGlite database with migrations applied', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'a@example.org' });
    const rows = await db.select().from(schema.user);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      nickname: null, discordHandle: null, stripeCustomerId: null, stripeSubscriptionId: null,
      lastContactedAt: null, contactNotes: null,
    });
  });

  it('accepts a renewal message setting row', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'admin1', email: 'admin@example.org' });
    await db.insert(schema.renewalMessageSetting).values({ id: 'default', subject: 'Renew', body: 'Hi {name}', updatedByUserId: 'admin1' });
    const [row] = await db.select().from(schema.renewalMessageSetting);
    expect(row).toMatchObject({ subject: 'Renew', body: 'Hi {name}' });
  });

  it('enforces the box_access primary key', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'a@example.org' });
    await db.insert(schema.boxes).values({ id: 'b1', name: 'b', profile: 'contributor', jwtSecret: 's', ownerUserId: 'u1' });
    await db.insert(schema.boxAccess).values({ boxId: 'b1', userId: 'u1', grantedByUserId: 'u1' });
    await expect(
      db.insert(schema.boxAccess).values({ boxId: 'b1', userId: 'u1', grantedByUserId: 'u1' }),
    ).rejects.toThrow();
  });

  it('refuses a non-postgres DATABASE_URL in production', async () => {
    // Next types NODE_ENV as read-only; this test is exactly the case where it isn't.
    const env = process.env as Record<string, string | undefined>;
    const prev = env.NODE_ENV;
    try {
      env.NODE_ENV = 'production';
      await expect(createDb('pglite://memory')).rejects.toThrow('DATABASE_URL must be a postgres:// URL in production');
    } finally {
      env.NODE_ENV = prev;
    }
  });
});

describe('getDb', () => {
  it('does not keep a failed open cached', async () => {
    const prev = process.env.DATABASE_URL;
    try {
      // Nothing listens on port 1, so the first open fails while connecting.
      process.env.DATABASE_URL = 'postgres://127.0.0.1:1/x';
      await expect(getDb()).rejects.toThrow();

      process.env.DATABASE_URL = 'pglite://memory';
      const db = await getDb();
      await db.insert(schema.user).values({ id: 'u1', email: 'a@example.org' });
      expect(await db.select().from(schema.user)).toHaveLength(1);
    } finally {
      if (prev === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prev;
    }
  });
});

describe('pendingMigrations', () => {
  it('is empty for a migrated database', async () => {
    expect(await pendingMigrations(await createDb('pglite://memory'))).toEqual([]);
  });

  it('lists every migration for a database opened without migrating', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pending-migrations-'));
    try {
      const db = await createDb(`pglite://${dir}`, { migrate: false });
      const pending = await pendingMigrations(db);
      expect(pending[0]).toBe('0000_lumpy_aaron_stack');
      expect(pending.length).toBeGreaterThan(10);
      expect(await db.execute(`select to_regclass('public.user') as t`)).toMatchObject({ rows: [{ t: null }] });
      await (db as unknown as { $client: { close(): Promise<void> } }).$client.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
