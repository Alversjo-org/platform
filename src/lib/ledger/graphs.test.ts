import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import { listVouchers, parseExplorerFilters } from './explorer';
import { mappingProgress, monthlyCostByTopCategory, monthlyTotals, rollUpToTopLevel, topAccounts, topSources, totalsByCategory } from './graphs';
import { addCategory, assign, seedLedger } from './test-fixtures';

describe('ledger graphs', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await seedLedger(db);
    await db.insert(schema.fxVoucher).values({ id: 'CL', year: 1, series: 'Z', number: 1, date: '2026-12-31', description: 'Bokslut' });
    await db.insert(schema.fxVoucherRow).values([
      { id: 'CL-0', voucherId: 'CL', rowIndex: 0, account: 8999, debitSek: 24600 }, { id: 'CL-1', voucherId: 'CL', rowIndex: 1, account: 2099, creditSek: 24600 },
    ]);
    await addCategory(db, 'cP', 'Energy');
    await addCategory(db, 'cC', 'Electricity', 'cP');
    await assign(db, 'A2-0', 'cC');
    await assign(db, 'B1-0', 'cP');
  });

  it('gives every month of the year, summing to the explorer’s totals, without the closing entry', async () => {
    const points = await monthlyTotals(db, 1);
    expect(points.map((p) => p.month)).toEqual(Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`));
    const explorer = await listVouchers(db, parseExplorerFilters({}, 1));
    expect(points.reduce((s, p) => s + p.costOre, 0)).toBe(explorer.costOre);
    expect(points.reduce((s, p) => s + p.incomeOre, 0)).toBe(explorer.incomeOre);
    expect(points[1]).toMatchObject({ costOre: 18400, incomeOre: 0 });
    expect(points.at(-1)!.cumulativeResultOre).toBe(50000 - 25400);
  });

  it('ranks accounts with the rest as Other', async () => {
    expect(await topAccounts(db, 1, 'cost', 1)).toEqual([
      { key: '5020', label: '5020 El', amountOre: 19400 }, { key: 'other', label: 'Other', amountOre: 6000 },
    ]);
    expect(await topAccounts(db, 1, 'income')).toEqual([{ key: '3010', label: '3010 Medlemsavgifter', amountOre: 50000 }]);
  });

  it('ranks sources by description', async () => {
    expect(await topSources(db, 1, 'cost')).toEqual([
      { key: 'vattenfall feb', label: 'Vattenfall feb', amountOre: 18400 }, { key: 'biltema 50% rabatt', label: 'Biltema 50% rabatt', amountOre: 7000 },
    ]);
  });

  it('totals by category with an Unmapped line, and rolls children up', async () => {
    const rows = await totalsByCategory(db, 1);
    expect(rows).toEqual(expect.arrayContaining([
      { categoryId: 'cC', name: 'Electricity', parentId: 'cP', parentName: 'Energy', costOre: 18400, incomeOre: 0 },
      { categoryId: 'cP', name: 'Energy', parentId: null, parentName: null, costOre: 6000, incomeOre: 0 },
      { categoryId: null, name: 'Unmapped', parentId: null, parentName: null, costOre: 1000, incomeOre: 50000 },
    ]));
    expect(rollUpToTopLevel(rows)).toEqual([
      { categoryId: 'cP', name: 'Energy', parentId: null, parentName: null, costOre: 24400, incomeOre: 0 },
      { categoryId: null, name: 'Unmapped', parentId: null, parentName: null, costOre: 1000, incomeOre: 50000 },
    ]);
  });

  it('rolls children up into a parent that has no rows of its own', async () => {
    await db.delete(schema.ledgerAssignment).where(eq(schema.ledgerAssignment.voucherRowId, 'B1-0'));
    const top = rollUpToTopLevel(await totalsByCategory(db, 1));
    expect(top[0]).toMatchObject({ categoryId: 'cP', name: 'Energy', costOre: 18400 });
  });

  it('stacks monthly costs by top-level category', async () => {
    const { points, series } = await monthlyCostByTopCategory(db, 1);
    expect(series).toEqual(['Energy', 'Unmapped']);
    expect(points).toHaveLength(12);
    expect(points[1]).toEqual({ month: '2026-02', Energy: 18400, Unmapped: 0 });
    expect(points[2]).toEqual({ month: '2026-03', Energy: 6000, Unmapped: 1000 });
  });

  it('reports mapping progress', async () => {
    expect(await mappingProgress(db, 1)).toEqual({ costOre: 25400, mappedCostOre: 24400, incomeOre: 50000, mappedIncomeOre: 0 });
  });

  it('mappingProgress with no rows gives zeros', async () => {
    expect(await mappingProgress(db, 99)).toEqual({ costOre: 0, mappedCostOre: 0, incomeOre: 0, mappedIncomeOre: 0 });
    expect(await monthlyTotals(db, 99)).toEqual([]);
  });
});
