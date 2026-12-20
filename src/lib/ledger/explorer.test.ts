import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import { explorerHref, filterOptions, getVoucherDetail, listFinancialYears, listVouchers, parseExplorerFilters, type ExplorerFilters } from './explorer';
import { addCategory, assign, seedLedger } from './test-fixtures';

const base: ExplorerFilters = parseExplorerFilters({}, 1);
const f = (patch: Partial<ExplorerFilters>) => ({ ...base, ...patch });
const ids = (r: { rows: { id: string }[] }) => r.rows.map((x) => x.id).sort();

describe('explorer', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await seedLedger(db);
  });

  it('lists a year with totals over its P&L rows', async () => {
    const res = await listVouchers(db, base);
    expect(res).toMatchObject({ count: 4, incomeOre: 50000, costOre: 25400, page: 1, pageCount: 1 });
    expect(res.rows.map((r) => r.id)).toEqual(['B1', 'A3', 'A2', 'A1']);
    const a2 = res.rows.find((r) => r.id === 'A2')!;
    expect(a2).toMatchObject({ totalOre: 23000, state: 'unmapped', accounts: [5020], changedInFortnox: false });
    expect(res.rows.find((r) => r.id === 'A3')!.state).toBe('none');
  });

  it('limits totals to the rows matching an account', async () => {
    const res = await listVouchers(db, f({ account: 5020 }));
    expect(ids(res)).toEqual(['A2', 'B1']);
    expect(res).toMatchObject({ costOre: 19400, incomeOre: 0 });
    expect(res.rows.find((r) => r.id === 'A2')!.totalOre).toBe(23000);
  });

  it('finds vouchers by a balance account, with no P&L totals for it', async () => {
    const res = await listVouchers(db, f({ account: 1930 }));
    expect(ids(res)).toEqual(['A1', 'A2', 'A3', 'B1']);
    expect(res).toMatchObject({ incomeOre: 0, costOre: 0 });
  });

  it('filters by cost centre, month and series', async () => {
    expect(ids(await listVouchers(db, f({ costCentre: 'KOK' })))).toEqual(['A2']);
    expect((await listVouchers(db, f({ costCentre: 'KOK' }))).costOre).toBe(18400);
    expect(ids(await listVouchers(db, f({ month: 2 })))).toEqual(['A2', 'A3']);
    expect(ids(await listVouchers(db, f({ series: 'B' })))).toEqual(['B1']);
  });

  it('includes a category’s children and totals only their rows', async () => {
    await addCategory(db, 'cP', 'Energy');
    await addCategory(db, 'cC', 'Electricity', 'cP');
    await assign(db, 'A2-0', 'cC');
    await assign(db, 'B1-0', 'cP');
    const res = await listVouchers(db, f({ category: 'cP' }));
    expect(ids(res)).toEqual(['A2', 'B1']);
    expect(res.costOre).toBe(24400);
    expect(res.rows.find((r) => r.id === 'B1')!).toMatchObject({ state: 'partly', categories: [{ id: 'cP', name: 'Energy' }] });
  });

  it('totals only unassigned rows for the unmapped category, and finds partly mapped vouchers', async () => {
    await addCategory(db, 'cA', 'A');
    await assign(db, 'A2-0', 'cA');
    await assign(db, 'B1-0', 'cA');
    const unmapped = await listVouchers(db, f({ category: 'unmapped' }));
    expect(ids(unmapped)).toEqual(['A1', 'B1']);
    expect(unmapped).toMatchObject({ incomeOre: 50000, costOre: 1000 });
    expect(ids(await listVouchers(db, f({ category: 'partly' })))).toEqual(['B1']);
    expect(ids(await listVouchers(db, f({ unmappedOnly: true })))).toEqual(['A1', 'B1']);
  });

  it('marks a voucher whose mapped row was removed in Fortnox', async () => {
    await addCategory(db, 'cA', 'A');
    await assign(db, 'B1-0', 'cA');
    await db.update(schema.fxVoucherRow).set({ removed: true }).where(eq(schema.fxVoucherRow.id, 'B1-0'));
    const b1 = (await listVouchers(db, base)).rows.find((r) => r.id === 'B1')!;
    expect(b1.changedInFortnox).toBe(true);
    expect(b1.totalOre).toBe(1000);
  });

  it('search escapes LIKE wildcards and ignores case', async () => {
    expect(ids(await listVouchers(db, f({ q: '%' })))).toEqual(['B1']);
    expect(ids(await listVouchers(db, f({ q: 'KÖK' })))).toEqual(['A1']);
    expect(ids(await listVouchers(db, f({ q: 'kungsbacka' })))).toEqual(['B1']);
  });

  it('sorts by amount', async () => {
    expect((await listVouchers(db, f({ sort: 'amount', dir: 'desc' }))).rows.map((r) => r.id)).toEqual(['A1', 'A2', 'A3', 'B1']);
  });

  it('listVouchers on an empty year', async () => {
    expect(await listVouchers(db, f({ year: 99 }))).toEqual({ rows: [], count: 0, incomeOre: 0, costOre: 0, page: 1, pageCount: 1 });
  });

  it('clamps a page past the end to the last page', async () => {
    const res = await listVouchers(db, f({ page: 99 }));
    expect(res.page).toBe(1);
    expect(res.rows).toHaveLength(4);
  });

  it('parses garbage params to defaults', () => {
    expect(parseExplorerFilters({ year: 'abc', page: '-3', account: 'x', sort: 'evil', dir: 'sideways', month: '13' }, 7)).toEqual({
      year: 7, q: '', month: null, account: null, costCentre: null, category: null, series: null, unmappedOnly: false, sort: 'date', dir: 'desc', page: 1,
    });
  });

  it('round-trips filters through the URL', () => {
    const filters = f({ q: 'el & vatten', month: 3, account: 5020, category: 'unmapped', unmappedOnly: true, sort: 'amount', dir: 'asc', page: 2 });
    const href = explorerHref(filters, {});
    expect(href.startsWith('/ledger/explorer?')).toBe(true);
    const sp = Object.fromEntries(new URL(href, 'http://x').searchParams);
    expect(parseExplorerFilters(sp, 1)).toEqual({ ...filters, page: 1 });
    expect(parseExplorerFilters(Object.fromEntries(new URL(explorerHref(filters, { page: 2 }), 'http://x').searchParams), 1).page).toBe(2);
  });

  it('gives a voucher’s rows with names, and its neighbours', async () => {
    await addCategory(db, 'cA', 'A');
    await assign(db, 'A2-0', 'cA');
    const d = (await getVoucherDetail(db, 'A2'))!;
    expect(d.yearLabel).toBe('2026');
    expect(d.state).toBe('mapped');
    expect(d.rows.map((r) => [r.account, r.accountName, r.pnl, r.kind, r.categoryId, r.costCentreName])).toEqual([
      [5020, 'El', true, 'cost', 'cA', 'Kök'], [2640, 'Ingående moms', false, null, null, null], [1930, 'Företagskonto', false, null, null, null],
    ]);
    expect([d.prevId, d.nextId]).toEqual(['A1', 'A3']);
    expect((await getVoucherDetail(db, 'B1'))!.nextId).toBeNull();
    expect(await getVoucherDetail(db, 'nope')).toBeNull();
  });

  it('lists financial years newest first, and the filter options a year uses', async () => {
    expect(await listFinancialYears(db)).toEqual([
      { fortnoxId: 1, label: '2026', fromDate: '2026-01-01', toDate: '2026-12-31' },
      { fortnoxId: 2, label: '2025', fromDate: '2025-01-01', toDate: '2025-12-31' },
    ]);
    const opts = await filterOptions(db, 1);
    expect(opts.accounts.map((a) => a.number)).toEqual([1930, 1940, 2640, 3010, 5020, 5460]);
    expect(opts.costCentres).toEqual([{ code: 'KOK', name: 'Kök' }]);
    expect(opts.series).toEqual(['A', 'B']);
  });
});
