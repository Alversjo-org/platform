import { afterAll, afterEach, beforeEach } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';

// Frees the in-memory databases `createDb` opened (see src/db/index.ts); unclosed ones keep
// their WASM heap and used to push whole test runs into the OOM killer.
//
// A database that already existed when a test started was opened in a `beforeAll` and is
// shared by the tests after it, so only databases opened during a test (or its
// `beforeEach`) are closed after it. Whatever is left is closed after the file.
const registry = () => (globalThis as { alversjoTestClients?: Set<PGlite> }).alversjoTestClients;
let sharedWithThisTest = new Set<PGlite>();

async function closeAll(clients: PGlite[]) {
  await Promise.all(
    clients.map(async (c) => {
      registry()?.delete(c);
      await c.close().catch(() => undefined);
    }),
  );
}

beforeEach(() => {
  sharedWithThisTest = new Set(registry());
});

afterEach(async () => {
  await closeAll([...(registry() ?? [])].filter((c) => !sharedWithThisTest.has(c)));
});

afterAll(async () => {
  await closeAll([...(registry() ?? [])]);
});
