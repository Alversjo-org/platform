import type { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, createFreshDb, schema, type Db } from './index';
import { pristineState, releaseTestClient, TEST_POOL_CAP, underlyingClient } from './test-pool';

// These tests drive the pool by hand: they release databases themselves instead of waiting
// for vitest.setup.ts to do it after the test.
// `clientOf` is the handle a test gets (revoked when released); `realOf` the PGlite behind it.
const clientOf = (db: Db) => (db as unknown as { $client: PGlite }).$client;
const realOf = (db: Db) => underlyingClient(clientOf(db));
const SEQ = 'drizzle.__drizzle_migrations_id_seq';
const userCount = async (db: Db) => (await db.select().from(schema.user)).length;

/** Row count and a checksum of every row of every user table, plus every sequence's position. */
async function dataState(c: PGlite) {
  const { rows: tables } = await c.query<{ name: string }>(
    `select format('%I.%I', n.nspname, c.relname) as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%'
       and n.nspname not like 'pg_temp%' order by 1`,
  );
  const state: Record<string, string> = {};
  for (const { name } of tables) {
    const { rows } = await c.query<{ n: number; h: string }>(
      `select count(*)::int n, md5(coalesce(string_agg(t::text, E'\\n' order by t::text), '')) h from ${name} t`,
    );
    state[name] = `${rows[0].n} rows, ${rows[0].h}`;
  }
  const { rows: seqs } = await c.query<{ name: string }>(
    `select format('%I.%I', schemaname, sequencename) as name from pg_sequences order by 1`,
  );
  for (const { name } of seqs) {
    // From the sequence itself: pg_sequences.last_value is null whenever is_called is false.
    const { rows } = await c.query<{ v: string; called: boolean }>(`select last_value::text v, is_called called from ${name}`);
    state[`sequence ${name}`] = `${rows[0].v}, called ${rows[0].called}`;
  }
  return state;
}

/** Writes into ordinary tables (linked by foreign keys), a seeded table, and the migrations bookkeeping. */
async function dirty(db: Db) {
  const client = clientOf(db);
  await db.insert(schema.user).values([{ id: 'u1', email: 'a@example.org' }, { id: 'u2', email: 'b@example.org' }]);
  await db.insert(schema.project).values({ id: 'p1', slug: 'p', title: 'P', kind: 'event', ownerUserId: 'u1' });
  await db.insert(schema.projectMember).values({ projectId: 'p1', userId: 'u2', role: 'cocreator' });
  await db.insert(schema.task).values({ id: 't1', description: 'T', createdByUserId: 'u1', projectId: 'p1' });
  await db.update(schema.mapFeature).set({ name: 'renamed' });
  await db.delete(schema.mapFeature).where(sql`id = (select min(id) from map_feature)`);
  await client.exec(`select nextval('drizzle.__drizzle_migrations_id_seq')`);
  await client.exec(`delete from drizzle.__drizzle_migrations where id = (select max(id) from drizzle.__drizzle_migrations)`);
}

describe('test database pool', () => {
  it('hands out a distinct database for every createDb in a test', async () => {
    const a = await createDb('pglite://memory');
    const b = await createDb('pglite://memory');
    expect(clientOf(a) === clientOf(b)).toBe(false);
    await a.insert(schema.user).values({ id: 'u1', email: 'a@example.org' });
    expect(await userCount(b)).toBe(0);
  });

  it('puts every table and sequence of a reused database back to a newly loaded snapshot', async () => {
    const fresh = await dataState(clientOf(await createFreshDb()));
    // The migrations seed rows, so this also checks that seeded rows come back.
    expect(Object.values(fresh).some((s) => !s.startsWith('0 rows'))).toBe(true);
    const db = await createDb('pglite://memory');
    await dirty(db);
    expect(await dataState(clientOf(db))).not.toEqual(fresh);
    await releaseTestClient(clientOf(db));

    const again = await createDb('pglite://memory');
    expect(realOf(again)).toBe(realOf(db));
    expect(await dataState(clientOf(again))).toEqual(fresh);
    // Twice: a reset database must reset as well as a newly loaded one.
    await dirty(again);
    await releaseTestClient(clientOf(again));
    const third = await createDb('pglite://memory');
    expect(realOf(third)).toBe(realOf(db));
    expect(await dataState(clientOf(third))).toEqual(fresh);
  });

  it.each([
    ['setval(..., false)', `select setval('${SEQ}', 100, false)`],
    ['restart', `alter sequence ${SEQ} restart with 77`],
  ])('puts a sequence moved by %s back to its exact position', async (_what, move) => {
    const fresh = await dataState(clientOf(await createFreshDb()));
    const db = await createDb('pglite://memory');
    await clientOf(db).exec(move);
    expect(await dataState(clientOf(db))).not.toEqual(fresh);
    await releaseTestClient(clientOf(db));
    const again = await createDb('pglite://memory');
    expect(realOf(again)).toBe(realOf(db));
    expect(await dataState(clientOf(again))).toEqual(fresh);
  });

  it('revokes a released handle: later use throws and writes nothing into the next lease', async () => {
    const db = await createDb('pglite://memory');
    const handle = clientOf(db);
    await releaseTestClient(handle);
    const next = await createDb('pglite://memory');
    expect(realOf(next)).toBe(underlyingClient(handle));
    await expect(db.insert(schema.user).values({ id: 'ghost', email: 'ghost@example.org' })).rejects.toThrow();
    expect(() => handle.query('select 1')).toThrow();
    expect(await userCount(next)).toBe(0);
  });

  it('ignores a second release of a handle whose database already went to another test', async () => {
    const db = await createDb('pglite://memory');
    await releaseTestClient(clientOf(db));
    const next = await createDb('pglite://memory');
    expect(realOf(next)).toBe(realOf(db));
    await next.insert(schema.user).values({ id: 'u1', email: 'a@example.org' });
    await releaseTestClient(clientOf(db));
    expect(await userCount(next)).toBe(1);
  });

  it('agrees with the pristine state captured once for the run', async () => {
    const p = await pristineState();
    const fresh = await dataState(clientOf(await createFreshDb()));
    for (const [table, n] of Object.entries(p.rowCounts)) expect(fresh[table]).toMatch(new RegExp(`^${n} rows`));
    expect(Object.keys(p.rowCounts).sort()).toEqual(Object.keys(fresh).filter((k) => !k.startsWith('sequence ')).sort());
    for (const [name, pos] of Object.entries(p.sequences)) {
      expect(fresh[`sequence ${name}`]).toBe(`${pos.lastValue}, called ${pos.isCalled}`);
    }
    expect(Object.keys(p.sequences)).toContain(SEQ);
  });

  it('resets session state: settings, temp tables, prepared statements', async () => {
    const db = await createDb('pglite://memory');
    await clientOf(db).exec(`set statement_timeout = '5s'`);
    await clientOf(db).exec(`create temp table scratch (x int)`);
    await clientOf(db).exec(`prepare leaked as select 1`);
    await releaseTestClient(clientOf(db));

    const again = await createDb('pglite://memory');
    expect(realOf(again)).toBe(realOf(db));
    const client = clientOf(again);
    expect((await client.query<{ s: string }>(`select current_setting('statement_timeout') s`)).rows[0].s).toBe('0');
    expect(await again.execute(sql`select to_regclass('pg_temp.scratch') r`)).toMatchObject({ rows: [{ r: null }] });
    expect((await client.query<{ n: number }>(`select count(*)::int n from pg_prepared_statements`)).rows[0].n).toBe(0);
  });

  // The safety valve: anything the reset does not undo must not reach the next test.
  const leaks: [string, string, string][] = [
    ['a table', `create table leaked (id int)`, `select to_regclass('public.leaked') is not null as leaked`],
    ['a column', `alter table "user" add column leaked int`, `select exists(select 1 from information_schema.columns where table_name = 'user' and column_name = 'leaked') as leaked`],
    ['a function', `create function leaked() returns int language sql as 'select 1'`, `select exists(select 1 from pg_proc where proname = 'leaked') as leaked`],
    [
      'a trigger',
      `create function leaked_fail() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$;
       create trigger leaked before insert on "user" for each row execute function leaked_fail()`,
      `select exists(select 1 from pg_trigger where tgname = 'leaked') as leaked`,
    ],
    ['a disabled trigger', `alter table "user" disable trigger all`, `select exists(select 1 from pg_trigger where tgrelid = '"user"'::regclass and tgenabled = 'D') as leaked`],
    ['a schema', `create schema leaked`, `select exists(select 1 from pg_namespace where nspname = 'leaked') as leaked`],
    ['a role', `create role leaked`, `select exists(select 1 from pg_roles where rolname = 'leaked') as leaked`],
    ['an index', `create index leaked on "user" (email)`, `select to_regclass('public.leaked') is not null as leaked`],
    ['a type', `create type leaked as enum ('a')`, `select to_regtype('public.leaked') is not null as leaked`],
    ['a view', `create view leaked as select 1 as x`, `select to_regclass('public.leaked') is not null as leaked`],
    ['a sequence', `create sequence leaked`, `select to_regclass('public.leaked') is not null as leaked`],
    ['a sequence increment', `alter sequence ${SEQ} increment by 10`, `select seqincrement <> 1 as leaked from pg_sequence where seqrelid = '${SEQ}'::regclass`],
    ['a sequence limit', `alter sequence ${SEQ} maxvalue 1000000 cycle`, `select seqcycle as leaked from pg_sequence where seqrelid = '${SEQ}'::regclass`],
    ['a sequence type', `alter sequence ${SEQ} as bigint`, `select seqtypid <> 'integer'::regtype as leaked from pg_sequence where seqrelid = '${SEQ}'::regclass`],
    ['a role setting', `alter role current_user set work_mem = '7MB'`, `select exists(select 1 from pg_db_role_setting) as leaked`],
    ['a system setting', `alter system set work_mem = '7MB'`, `select exists(select 1 from pg_file_settings where name = 'work_mem') as leaked`],
  ];
  it.each(leaks)('discards a database that gained %s', async (_what, ddl, probe) => {
    const db = await createDb('pglite://memory');
    const client = clientOf(db);
    await client.exec(ddl);
    expect((await client.query<{ leaked: boolean }>(probe)).rows[0].leaked).toBe(true);
    await releaseTestClient(client);
    expect(realOf(db).closed).toBe(true);
    const next = await createDb('pglite://memory');
    expect(realOf(next)).not.toBe(realOf(db));
    expect((await clientOf(next).query<{ leaked: boolean }>(probe)).rows[0].leaked).toBe(false);
  });

  it('discards a database left inside an open transaction', async () => {
    const db = await createDb('pglite://memory');
    await clientOf(db).exec('begin');
    await releaseTestClient(clientOf(db));
    expect(realOf(db).closed).toBe(true);
  });

  it('does not pool a database the test closed itself', async () => {
    const db = await createDb('pglite://memory');
    await clientOf(db).close();
    await releaseTestClient(clientOf(db));
    expect(realOf(await createDb('pglite://memory'))).not.toBe(realOf(db));
  });

  it('keeps at most TEST_POOL_CAP idle databases', async () => {
    const dbs = await Promise.all(Array.from({ length: TEST_POOL_CAP + 2 }, () => createDb('pglite://memory')));
    for (const db of dbs) await releaseTestClient(clientOf(db));
    expect(dbs.filter((db) => realOf(db).closed)).toHaveLength(2);
  });

  it('never pools a database from createFreshDb', async () => {
    const db = await createFreshDb();
    await releaseTestClient(clientOf(db));
    expect(realOf(db).closed).toBe(true);
  });
});
