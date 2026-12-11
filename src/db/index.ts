import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';
import * as schema from './schema';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export { schema };

const migrationsFolder = path.join(process.cwd(), 'drizzle');

/**
 * Opens a database for the given URL and applies pending migrations. `migrate: false` opens it
 * as-is (for tools that must not write, such as an import dry run; check `pendingMigrations`).
 */
export async function createDb(url: string | undefined = process.env.DATABASE_URL, opts: { migrate?: boolean } = {}): Promise<Db> {
  const runMigrations = opts.migrate ?? true;
  // PGlite is a dev-box convenience: silently falling back to a local file in
  // production would mean a fresh, empty database on every machine.
  if (process.env.NODE_ENV === 'production' && !url?.startsWith('postgres')) {
    throw new Error('DATABASE_URL must be a postgres:// URL in production');
  }
  if (url && url.startsWith('postgres')) {
    const pool = new Pool({ connectionString: url });
    // An idle client can fail on its own (server restart, network drop). Without a
    // listener node-postgres re-emits that as an uncaught exception on the process.
    pool.on('error', (e) => console.error('pg pool error', e));
    const db = drizzlePg({ client: pool, schema });
    if (runMigrations) await migratePg(db, { migrationsFolder });
    return db as unknown as Db;
  }
  const target = url && url.startsWith('pglite://') ? url.slice('pglite://'.length) : '.pglite';
  const template = target === 'memory' ? process.env.ALVERSJO_PGLITE_TEMPLATE : undefined;
  if (template) {
    // Test runs only: vitest.global-setup.ts migrated once and saved the result. Tests get
    // a pooled copy of it that is reset between tests (see test-pool.ts); vitest.setup.ts
    // releases them after each test, or after the file for ones opened in a beforeAll.
    // Inert in production builds: the bundler includes test-pool.ts, but nothing reaches it without the env var.
    const { acquireTestClient } = await import('./test-pool');
    return drizzlePglite({ client: await acquireTestClient(), schema }) as unknown as Db;
  }
  const client = target === 'memory' ? new PGlite() : new PGlite(path.resolve(process.cwd(), target));
  const db = drizzlePglite({ client, schema });
  if (runMigrations) await migratePglite(db, { migrationsFolder });
  return db as unknown as Db;
}

/**
 * Tags of migrations in the journal that the database hasn't applied yet. Mirrors drizzle's
 * migrator: a migration is applied when its timestamp is at most the latest `created_at`
 * in `drizzle.__drizzle_migrations`.
 */
export async function pendingMigrations(db: Db): Promise<string[]> {
  const journal = JSON.parse(await readFile(path.join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string; when: number }[] };
  type Rows = { rows?: Record<string, unknown>[] } | Record<string, unknown>[];
  const rowsOf = (res: unknown) => { const r = res as Rows; return Array.isArray(r) ? r : (r.rows ?? []); };
  let last = -Infinity;
  const [table] = rowsOf(await db.execute(sql`select to_regclass('drizzle.__drizzle_migrations') as t`));
  if (table?.t) {
    const [row] = rowsOf(await db.execute(sql`select created_at from drizzle.__drizzle_migrations order by created_at desc limit 1`));
    if (row) last = Number(row.created_at);
  }
  return journal.entries.filter((e) => e.when > last).map((e) => e.tag);
}

/**
 * Tests only: a newly loaded copy of the migrated snapshot that is never shared with another
 * test, for the rare test that must not run on a reset, pooled database.
 */
export async function createFreshDb(): Promise<Db> {
  const { acquireFreshTestClient } = await import('./test-pool');
  return drizzlePglite({ client: await acquireFreshTestClient(), schema }) as unknown as Db;
}

// Kept on globalThis, not in a module variable: `next dev` loads this module once per
// bundle (pages, API routes, server actions), and separate PGlite handles on one folder
// don't see each other's writes, so a session saved by the sign-in API was missing on pages.
const shared = globalThis as { alversjoDb?: Promise<Db> };
/** Process-wide database, opened on first use. */
export function getDb(): Promise<Db> {
  // A rejected promise must not stay memoised: the next caller would get the old
  // failure forever, even once the database is reachable again.
  shared.alversjoDb ??= createDb().catch((e) => {
    shared.alversjoDb = undefined;
    throw e;
  });
  return shared.alversjoDb;
}
