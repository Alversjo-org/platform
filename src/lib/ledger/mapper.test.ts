import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import { listVouchers, parseExplorerFilters } from './explorer';
import { listToMap, parseToMapFilters, type ToMapFilters } from './mapper';
import { addCategory, assign, seedLedger } from './test-fixtures';

const base: ToMapFilters = parseToMapFilters({}, 1);

describe('mapper to-map list', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await seedLedger(db);
    await db.insert(schema.fxVoucher).values([
      { id: 'C1', year: 1, series: 'C', number: 1, date: '2026-11-03', description: 'Vattenfall nov' },
      { id: 'C2', year: 1, series: 'C', number: 2, date: '2026-11-20', description: ' VATTENFALL  NOV' },
      { id: 'C3', year: 1, series: 'C', number: 3, date: '2026-10-03', description: 'Vattenfall okt' },
    ]);
    await db.insert(schema.fxVoucherRow).values(['C1', 'C2', 'C3'].flatMap((id, i) => [
      { id: `${id}-0`, voucherId: id, rowIndex: 0, account: 5020, debitSek: 1000 * (i + 1) },
      { id: `${id}-1`, voucherId: id, rowIndex: 1, account: 1930, creditSek: 1000 * (i + 1) },
    ]));
    await addCategory(db, 'cA', 'A');
  });

  it('groups vouchers by normalised description, newest first', async () => {
    const res = await listToMap(db, base);
    expect(res.groups.map((g) => [g.label, g.vouchers.map((x) => x.id)])).toEqual([
      [' VATTENFALL  NOV', ['C2', 'C1']], ['Vattenfall okt', ['C3']], ['Biltema 50% rabatt', ['B1']], ['Vattenfall feb', ['A2']], ['Medlemsavgift Kök', ['A1']],
    ]);
    expect(res.groups[0].unmappedOre).toBe(3000);
    expect(res).toMatchObject({ voucherCount: 6, truncated: false });
  });

  it('listToMap excludes balance-only vouchers and fully mapped ones', async () => {
    await assign(db, 'A2-0', 'cA');
    const ids = (await listToMap(db, base)).groups.flatMap((g) => g.vouchers.map((x) => x.id));
    expect(ids).not.toContain('A3');
    expect(ids).not.toContain('A2');
  });

  it('shows only the unmapped amount of a partly mapped voucher', async () => {
    await assign(db, 'B1-0', 'cA');
    const b1 = (await listToMap(db, base)).groups.flatMap((g) => g.vouchers).find((x) => x.id === 'B1')!;
    expect(b1).toMatchObject({ unmappedOre: 1000, kind: 'cost' });
  });

  it('filters by kind, account and text', async () => {
    const ids = async (f: Partial<ToMapFilters>) => (await listToMap(db, { ...base, ...f })).groups.flatMap((g) => g.vouchers.map((x) => x.id)).sort();
    expect(await ids({ kind: 'income' })).toEqual(['A1']);
    expect(await ids({ account: 5460 })).toEqual(['B1']);
    expect(await ids({ q: 'okt' })).toEqual(['C3']);
  });

  it('flags a voucher whose mapped row was removed in Fortnox', async () => {
    await assign(db, 'B1-0', 'cA');
    await db.update(schema.fxVoucherRow).set({ removed: true }).where(eq(schema.fxVoucherRow.id, 'B1-0'));
    const b1 = (await listToMap(db, base)).groups.flatMap((g) => g.vouchers).find((x) => x.id === 'B1')!;
    expect(b1.changedInFortnox).toBe(true);
  });

  it('counts the year’s unmapped totals the same as the explorer', async () => {
    await assign(db, 'B1-0', 'cA');
    const res = await listToMap(db, { ...base, kind: 'income' });
    const explorer = await listVouchers(db, { ...parseExplorerFilters({}, 1), category: 'unmapped' });
    expect([res.unmappedCostOre, res.unmappedIncomeOre]).toEqual([explorer.costOre, explorer.incomeOre]);
  });

  it('parses its filters', () => {
    expect(parseToMapFilters({ year: '2', kind: 'income', account: '5020', q: ' el ' }, 1)).toEqual({ year: 2, kind: 'income', account: 5020, q: 'el' });
    expect(parseToMapFilters({ kind: 'nope' }, 1)).toEqual({ year: 1, kind: null, account: null, q: '' });
  });
});
