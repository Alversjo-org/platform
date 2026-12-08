import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as schema from './src/db/schema';
import { writePristine } from './src/db/test-pool';

/**
 * Migrates one in-memory PGlite database for the whole test run and writes its data
 * directory to disk. `createDb('pglite://memory')` hands out a copy of that snapshot (see
 * src/db/test-pool.ts) instead of replaying every migration for every test (about 2.5 s).
 * Because this runs the real migrations, a broken migration still fails the whole run here.
 */
export default async function setup() {
  const client = new PGlite();
  await migrate(drizzle({ client, schema }), { migrationsFolder: path.join(process.cwd(), 'drizzle') });
  const dump = await client.dumpDataDir('none');
  await client.close();
  const dir = mkdtempSync(path.join(tmpdir(), 'alversjo-pglite-template-'));
  const file = path.join(dir, 'template.tar');
  writeFileSync(file, Buffer.from(await dump.arrayBuffer()));
  // What a loaded copy looks like, so the test pool (src/db/test-pool.ts) can reset to it.
  await writePristine(file);
  process.env.ALVERSJO_PGLITE_TEMPLATE = file;
  return () => {
    delete process.env.ALVERSJO_PGLITE_TEMPLATE;
    rmSync(dir, { recursive: true, force: true });
  };
}
