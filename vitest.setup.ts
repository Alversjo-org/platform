import { afterAll, afterEach, beforeEach } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';

// Releases the in-memory databases `createDb` handed out (see src/db/test-pool.ts): each is
// reset and pooled for a later test, or closed. Unclosed databases keep their WASM heap
// and used to push whole test runs into the OOM killer.
//
// A database that already existed when a test started was opened in a `beforeAll` and is
// shared by the tests after it, so only databases opened during a test (or its
// `beforeEach`) are released after it. Whatever is left is released after the file.
//
// Reached through globalThis rather than imported, so test files that never open a
// database don't pay for loading PGlite.
type Globals = {
  alversjoTestClients?: Set<PGlite>;
  alversjoTestPool?: { release: (c: PGlite) => Promise<void>; drain: () => Promise<void> };
};
const g = globalThis as Globals;
let sharedWithThisTest = new Set<PGlite>();

async function releaseAll(clients: PGlite[]) {
  // One at a time: a reset is a few short queries, and parallel resets only contend.
  for (const c of clients) {
    if (g.alversjoTestPool) await g.alversjoTestPool.release(c);
    else {
      g.alversjoTestClients?.delete(c);
      await c.close().catch(() => undefined);
    }
  }
}

beforeEach(() => {
  sharedWithThisTest = new Set(g.alversjoTestClients);
});

afterEach(async () => {
  await releaseAll([...(g.alversjoTestClients ?? [])].filter((c) => !sharedWithThisTest.has(c)));
});

afterAll(async () => {
  await releaseAll([...(g.alversjoTestClients ?? [])]);
  await g.alversjoTestPool?.drain();
});
