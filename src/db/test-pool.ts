import { PGlite } from '@electric-sql/pglite';
import { readFileSync, writeFileSync } from 'node:fs';

/**
 * Test runs only (imported from `createDb` when vitest.global-setup.ts has saved a migrated
 * snapshot). Loading the snapshot into a new PGlite costs about 0.4-1 s of CPU, and most
 * tests want a database of their own, so released databases are reset to exactly the
 * snapshot's state and handed out again instead of being thrown away.
 *
 * Reset = DISCARD ALL (session settings, temp tables, locks, prepared statements); then,
 * with foreign-key and other triggers off (session_replication_role = replica), DELETE every
 * row of every table that differs from the snapshot and copy back the rows the migrations
 * seeded; then put every sequence back where it was. DELETE, not TRUNCATE: a TRUNCATE
 * CASCADE costs about as much CPU as loading a new snapshot.
 *
 * What the snapshot looks like (tables, seeded rows, sequences, a catalog fingerprint) is
 * read once per run by vitest.global-setup.ts from a newly loaded copy, so nothing is
 * hard-coded. DDL is not undone: when the fingerprint (tables, columns, constraints,
 * triggers and whether they are enabled, functions, types, schemas, roles, extensions,
 * settings, ...) differs from the snapshot's, the database is closed instead of pooled.
 *
 * Tests get a revocable proxy of the database, not the database itself, and releasing it
 * revokes the proxy: a late write through an old handle (an un-awaited promise, a timed-out
 * test) throws instead of landing in the next test's database.
 *
 * vitest.setup.ts releases databases opened during a test after it, and the ones opened in
 * a `beforeAll` after the file. All state lives on globalThis so a re-imported copy of this
 * module (vi.resetModules, vi.mock with importOriginal) shares one pool.
 *
 * Set ALVERSJO_TEST_POOL_DEBUG=1 to log why a database was closed instead of pooled.
 */

/** Idle databases kept per worker; extras are closed so memory stays bounded. */
export const TEST_POOL_CAP = 4;

export type Pristine = {
  fingerprint: string;
  /** Every user table, quoted and schema-qualified. */
  tables: string[];
  /** Row count per table in the migrated snapshot. */
  rowCounts: Record<string, number>;
  /** Tables the migrations put rows into: a checksum of those rows, and the rows (COPY text format). */
  seeded: { table: string; checksum: string; rows: string }[];
  /** Position of every sequence, read from the sequence itself. */
  sequences: Record<string, SequencePosition>;
};

/** pg_sequences.last_value alone is null whenever is_called is false, so both are kept. */
export type SequencePosition = { lastValue: string; isCalled: boolean };

type Lease = { client: PGlite; revoke: () => void; released?: true };

type PoolState = {
  template?: { file: string; blob: Blob };
  pristine?: { file: string; state: Pristine; blobs: Map<string, Blob> };
  idle: PGlite[];
  fresh: WeakSet<PGlite>;
  /** Handle handed to a test -> the database behind it (kept after release, for identity checks). */
  leases: WeakMap<PGlite, Lease>;
  release: (client: PGlite) => Promise<void>;
  drain: () => Promise<void>;
};
type Globals = { alversjoTestClients?: Set<PGlite>; alversjoTestPool?: PoolState };
const g = globalThis as Globals;

function state(): PoolState {
  return (g.alversjoTestPool ??= {
    idle: [],
    fresh: new WeakSet(),
    leases: new WeakMap(),
    release: releaseTestClient,
    drain: drainTestPool,
  });
}

/** Handles handed out and not yet released; vitest.setup.ts releases them. */
function held(): Set<PGlite> {
  return (g.alversjoTestClients ??= new Set());
}

function templateFile(): string {
  const file = process.env.ALVERSJO_PGLITE_TEMPLATE;
  if (!file) throw new Error('No migrated test snapshot (ALVERSJO_PGLITE_TEMPLATE is not set)');
  return file;
}

/** Where vitest.global-setup.ts writes the snapshot's `Pristine` state. */
export const pristineFile = (template: string) => `${template}.pristine.json`;

/** Loads a new copy of the migrated snapshot. */
export async function loadTemplate(file: string): Promise<PGlite> {
  const s = state();
  if (s.template?.file !== file) s.template = { file, blob: new Blob([readFileSync(file)]) };
  const client = new PGlite({ loadDataDir: s.template.blob });
  await client.waitReady;
  return client;
}

/** The migrated snapshot's state, as vitest.global-setup.ts read it. */
export async function pristineState(): Promise<Pristine> {
  return pristine().state;
}

function pristine(): NonNullable<PoolState['pristine']> {
  const s = state();
  const file = pristineFile(templateFile());
  if (s.pristine?.file !== file) {
    const p = JSON.parse(readFileSync(file, 'utf8')) as Pristine;
    s.pristine = { file, state: p, blobs: new Map(p.seeded.map((x) => [x.table, new Blob([x.rows])])) };
  }
  return s.pristine;
}

const SYSTEM_SCHEMAS = `('pg_catalog', 'information_schema', 'pg_toast')`;
const userSchema = (col: string) => `${col} not in ${SYSTEM_SCHEMAS} and ${col} not like 'pg_temp_%' and ${col} not like 'pg_toast_temp_%'`;

// [columns, from-clause] pairs; each becomes one md5 over its sorted rows.
const FINGERPRINT_PARTS: [string, string][] = [
  ['n.nspname, c.relname, c.relkind, c.relnatts, c.relhastriggers, c.relrowsecurity, c.relpersistence, c.relacl', `pg_class c join pg_namespace n on n.oid = c.relnamespace where ${userSchema('n.nspname')}`],
  ['c.relname, a.attname, a.atttypid, a.atttypmod, a.attnotnull, a.atthasdef, a.attisdropped, a.attidentity, a.attgenerated', `pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where ${userSchema('n.nspname')} and a.attnum > 0`],
  ['c.relname, pg_get_expr(d.adbin, d.adrelid)', 'pg_attrdef d join pg_class c on c.oid = d.adrelid'],
  ['c.conrelid::regclass::text, c.conname, c.contype, c.convalidated, pg_get_constraintdef(c.oid)', `pg_constraint c join pg_namespace n on n.oid = c.connamespace where ${userSchema('n.nspname')}`],
  // Sequence parameters: ALTER SEQUENCE and identity SET INCREMENT/... change only these.
  ['p.seqrelid::regclass::text, p.seqtypid, p.seqstart, p.seqincrement, p.seqmin, p.seqmax, p.seqcycle, p.seqcache', 'pg_sequence p'],
  // Internal (foreign-key) triggers too: `disable trigger all` turns those off.
  ['t.tgrelid::regclass::text, t.tgname, t.tgenabled', 'pg_trigger t'],
  ['n.nspname, p.proname, md5(p.prosrc), p.proacl', `pg_proc p join pg_namespace n on n.oid = p.pronamespace where ${userSchema('n.nspname')}`],
  ['n.nspname, t.typname', `pg_type t join pg_namespace n on n.oid = t.typnamespace where ${userSchema('n.nspname')}`],
  ['e.enumtypid, e.enumlabel, e.enumsortorder', 'pg_enum e'],
  // Temp schemas appear with the first temp table and outlive it; DISCARD ALL drops its tables.
  ['n.nspname', `pg_namespace n where ${userSchema('n.nspname')}`],
  ['r.rolname, r.rolsuper, r.rolcanlogin', 'pg_roles r'],
  ['m.roleid, m.member', 'pg_auth_members m'],
  ['s.setdatabase, s.setrole, s.setconfig', 'pg_db_role_setting s'],
  ['e.extname, e.extversion', 'pg_extension e'],
  ['p.polrelid, p.polname', 'pg_policy p'],
  ['r.ev_class::regclass::text, r.rulename', `pg_rewrite r join pg_class c on c.oid = r.ev_class join pg_namespace n on n.oid = c.relnamespace where ${userSchema('n.nspname')}`],
  ['e.evtname', 'pg_event_trigger e'],
  ['p.pubname', 'pg_publication p'],
  ['l.oid', 'pg_largeobject_metadata l'],
  ['d.datname, d.datallowconn', 'pg_database d'],
  ['s.name, s.setting', 'pg_settings s'],
  // ALTER SYSTEM: written to postgresql.auto.conf, not yet in pg_settings.
  ['f.name, f.setting', 'pg_file_settings f'],
  ['current_user, session_user', '(select 1) one'],
];
const FINGERPRINT_SQL =
  'select ' +
  FINGERPRINT_PARTS.map(
    ([cols, from], i) =>
      `(select md5(coalesce(string_agg(r, ',' order by r), '')) from (select row(${cols})::text r from ${from}) s) as p${i}`,
  ).join(', ');

async function fingerprint(c: PGlite): Promise<string> {
  const { rows } = await c.query<Record<string, string>>(FINGERPRINT_SQL);
  return Object.values(rows[0]).join(',');
}

const checksumOf = (table: string) =>
  `(select md5(coalesce(string_agg(t::text, E'\\n' order by t::text), '')) from ${table} t)`;

async function sequences(c: PGlite): Promise<Record<string, SequencePosition>> {
  const { rows: names } = await c.query<{ name: string }>(
    `select format('%I.%I', schemaname, sequencename) as name from pg_sequences where ${userSchema('schemaname')} order by 1`,
  );
  if (names.length === 0) return {};
  const { rows } = await c.query<{ name: string; last_value: string; is_called: boolean }>(
    names.map((n, i) => `select $${i + 1}::text as name, last_value::text, is_called from ${n.name}`).join(' union all '),
    names.map((n) => n.name),
  );
  return Object.fromEntries(rows.map((r) => [r.name, { lastValue: r.last_value, isCalled: r.is_called }]));
}

/** Reads what a newly loaded snapshot looks like (vitest.global-setup.ts, once per run). */
export async function capturePristine(c: PGlite): Promise<Pristine> {
  const { rows } = await c.query<{ name: string }>(
    `select format('%I.%I', n.nspname, c.relname) as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p') and ${userSchema('n.nspname')} order by 1`,
  );
  const tables = rows.map((r) => r.name);
  const rowCounts: Record<string, number> = {};
  const seeded: Pristine['seeded'] = [];
  for (const table of tables) {
    const { rows: [r] } = await c.query<{ n: number; h: string }>(`select (select count(*)::int from ${table}) n, ${checksumOf(table)} h`);
    rowCounts[table] = r.n;
    if (r.n === 0) continue;
    const out = await c.query(`copy ${table} to '/dev/blob'`);
    seeded.push({ table, checksum: r.h, rows: await out.blob!.text() });
  }
  return { fingerprint: await fingerprint(c), tables, rowCounts, seeded, sequences: await sequences(c) };
}

/** Run by vitest.global-setup.ts: records the snapshot's state for the workers' resets. */
export async function writePristine(template: string): Promise<void> {
  const client = await loadTemplate(template);
  try {
    writeFileSync(pristineFile(template), JSON.stringify(await capturePristine(client)));
  } finally {
    await client.close();
  }
}

/** A handle on `client` that stops working when the lease is released. */
function lease(client: PGlite): PGlite {
  const { proxy, revoke } = Proxy.revocable(client, {
    // Bound to the real client: PGlite's methods use private fields, which a proxy lacks.
    get: (target, key) => {
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  state().leases.set(proxy, { client, revoke });
  held().add(proxy);
  return proxy;
}

/** The PGlite behind a handle from `acquireTestClient` (pool tests compare identities). */
export function underlyingClient(handle: PGlite): PGlite {
  return state().leases.get(handle)?.client ?? handle;
}

/** Hands out a database in the snapshot's state: a reset idle one, or a newly loaded one. */
export async function acquireTestClient(): Promise<PGlite> {
  return lease(state().idle.pop() ?? (await loadTemplate(templateFile())));
}

/** A newly loaded snapshot that is never pooled, for tests that must not share an instance. */
export async function acquireFreshTestClient(): Promise<PGlite> {
  const client = await loadTemplate(templateFile());
  state().fresh.add(client);
  return lease(client);
}

/** Tables whose rows differ from the snapshot's: any rows in one the migrations left empty. */
async function differing(c: PGlite, p: Pristine): Promise<string[]> {
  const seeded = new Map(p.seeded.map((s) => [s.table, s.checksum]));
  const { rows } = await c.query<Record<string, boolean>>(
    'select ' +
      p.tables
        .map((t, i) => (seeded.has(t) ? `${checksumOf(t)} <> '${seeded.get(t)}'` : `exists(select 1 from ${t})`) + ` as t${i}`)
        .join(', '),
  );
  return p.tables.filter((_, i) => rows[0][`t${i}`]);
}

function debug(...args: unknown[]) {
  if (process.env.ALVERSJO_TEST_POOL_DEBUG) console.warn('test pool:', ...args);
}

/** Puts the database back into the snapshot's state; returns false if that is not possible. */
async function reset(c: PGlite): Promise<boolean> {
  const { state: p, blobs } = pristine();
  // Fails inside an open transaction, which is a reason to discard on its own.
  await c.exec('discard all');
  const fp = await fingerprint(c);
  if (fp !== p.fingerprint) {
    const was = p.fingerprint.split(',');
    debug('closing a database whose catalog changed:', fp.split(',').flatMap((part, i) => (part === was[i] ? [] : [FINGERPRINT_PARTS[i][1]])));
    return false;
  }

  const dirty = await differing(c, p);
  if (dirty.length > 0) {
    // Replica mode skips foreign-key checks and triggers, so tables empty in any order.
    await c.exec(`set session_replication_role = replica; ${dirty.map((t) => `delete from ${t};`).join(' ')}`);
    try {
      for (const t of dirty) {
        const blob = blobs.get(t);
        if (blob) await c.query(`copy ${t} from '/dev/blob'`, [], { blob });
      }
    } finally {
      await c.exec('reset session_replication_role');
    }
    const left = await differing(c, p);
    if (left.length > 0) {
      debug('closing a database whose rows could not be restored:', left);
      return false;
    }
  }

  const now = await sequences(c);
  for (const [name, was] of Object.entries(p.sequences)) {
    if (now[name]?.lastValue === was.lastValue && now[name]?.isCalled === was.isCalled) continue;
    await c.query(`select setval($1::regclass, $2::bigint, $3)`, [name, was.lastValue, was.isCalled]);
  }
  return true;
}

/** Releases a handle from `acquireTestClient`: revokes it, then resets and pools the database, or closes it. */
export async function releaseTestClient(handle: PGlite): Promise<void> {
  held().delete(handle);
  const s = state();
  const leased = s.leases.get(handle);
  if (leased?.released) return; // released twice: the database may already belong to another test
  if (leased) {
    leased.released = true;
    leased.revoke();
  }
  const client = leased?.client ?? handle;
  if (client.closed) return;
  let keep = false;
  if (!s.fresh.has(client) && s.idle.length < TEST_POOL_CAP) {
    try {
      keep = await reset(client);
    } catch (e) {
      debug('closing a database that could not be reset:', e);
    }
  }
  if (keep && s.idle.length < TEST_POOL_CAP) s.idle.push(client);
  else await client.close().catch(() => undefined);
}

/** Closes every idle database (after a test file). */
export async function drainTestPool(): Promise<void> {
  const idle = state().idle.splice(0);
  await Promise.all(idle.map((c) => c.close().catch(() => undefined)));
}
