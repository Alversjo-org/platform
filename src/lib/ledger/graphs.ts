import { and, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { schema, type Db } from '@/db';
import { normaliseText, type RowKind } from './amounts';
import { pnlRow, rowKindSql, signedAmountSql } from './sql';

/** Aggregates for the Graphs tab (spec §7.4). Same amount rules as the Explorer, so the numbers match. */
const v = schema.fxVoucher;
const r = schema.fxVoucherRow;
const a = schema.ledgerAssignment;
const c = schema.ledgerCategory;

const sumKind = (kind: RowKind) => sql<number>`coalesce(sum(case when ${rowKindSql} = ${kind} then ${signedAmountSql} end), 0)::int`;
const monthOf = sql<string>`substr(${v.date}, 1, 7)`;

/** 'YYYY-MM' for every month of the financial year, or [] when the year is unknown. */
async function yearMonths(db: Db, year: number): Promise<string[]> {
  const [fy] = await db.select().from(schema.fxFinancialYear).where(eq(schema.fxFinancialYear.fortnoxId, year));
  if (!fy) return [];
  const months: string[] = [];
  let [y, m] = fy.fromDate.split('-').map(Number);
  const end = fy.toDate.slice(0, 7);
  for (let guard = 0; guard < 24; guard++) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    months.push(key);
    if (key >= end) break;
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return months;
}

export type MonthPoint = { month: string; incomeOre: number; costOre: number; cumulativeResultOre: number };

export async function monthlyTotals(db: Db, year: number): Promise<MonthPoint[]> {
  const rows = await db.select({ month: monthOf, incomeOre: sumKind('income'), costOre: sumKind('cost') })
    .from(r).innerJoin(v, eq(v.id, r.voucherId)).where(and(eq(v.year, year), pnlRow)).groupBy(monthOf);
  const byMonth = new Map(rows.map((x) => [x.month, x]));
  let cumulative = 0;
  return (await yearMonths(db, year)).map((month) => {
    const x = byMonth.get(month);
    const incomeOre = x?.incomeOre ?? 0;
    const costOre = x?.costOre ?? 0;
    cumulative += incomeOre - costOre;
    return { month, incomeOre, costOre, cumulativeResultOre: cumulative };
  });
}

export type Ranked = { key: string; label: string; amountOre: number };

function rank(rows: Ranked[], limit: number): Ranked[] {
  const sorted = rows.filter((x) => x.amountOre !== 0).sort((p, q) => q.amountOre - p.amountOre);
  if (sorted.length <= limit) return sorted;
  const rest = sorted.slice(limit).reduce((s, x) => s + x.amountOre, 0);
  return [...sorted.slice(0, limit), { key: 'other', label: 'Other', amountOre: rest }];
}

export async function topAccounts(db: Db, year: number, kind: RowKind, limit = 12): Promise<Ranked[]> {
  const rows = await db.select({ account: r.account, name: sql<string>`coalesce(max(${schema.fxAccount.name}), '')`, amountOre: sumKind(kind) })
    .from(r).innerJoin(v, eq(v.id, r.voucherId))
    .leftJoin(schema.fxAccount, and(eq(schema.fxAccount.year, v.year), eq(schema.fxAccount.number, r.account)))
    .where(and(eq(v.year, year), pnlRow, sql`${rowKindSql} = ${kind}`)).groupBy(r.account);
  return rank(rows.map((x) => ({ key: String(x.account), label: `${x.account} ${x.name}`.trim(), amountOre: x.amountOre })), limit);
}

export async function topSources(db: Db, year: number, kind: RowKind, limit = 12): Promise<Ranked[]> {
  const rows = await db.select({ description: v.description, date: v.date, amountOre: sumKind(kind) })
    .from(r).innerJoin(v, eq(v.id, r.voucherId))
    .where(and(eq(v.year, year), pnlRow, sql`${rowKindSql} = ${kind}`)).groupBy(v.id, v.description, v.date);
  const bySource = new Map<string, Ranked & { date: string }>();
  for (const x of rows) {
    const key = normaliseText(x.description) || '(no description)';
    const s = bySource.get(key) ?? { key, label: x.description.trim() || '(no description)', amountOre: 0, date: x.date };
    s.amountOre += x.amountOre;
    if (x.date > s.date) { s.date = x.date; s.label = x.description.trim() || s.label; }
    bySource.set(key, s);
  }
  return rank([...bySource.values()].map(({ key, label, amountOre }) => ({ key, label, amountOre })), limit);
}

export type CategoryTotal = { categoryId: string | null; name: string; parentId: string | null; parentName: string | null; costOre: number; incomeOre: number };

export async function totalsByCategory(db: Db, year: number): Promise<CategoryTotal[]> {
  const parent = alias(c, 'parent_category');
  const rows = await db.select({ categoryId: c.id, name: c.name, parentId: c.parentId, parentName: parent.name, costOre: sumKind('cost'), incomeOre: sumKind('income') })
    .from(r).innerJoin(v, eq(v.id, r.voucherId)).leftJoin(a, eq(a.voucherRowId, r.id)).leftJoin(c, eq(c.id, a.categoryId)).leftJoin(parent, eq(parent.id, c.parentId))
    .where(and(eq(v.year, year), pnlRow)).groupBy(c.id, c.name, c.parentId, parent.name);
  return rows.map((x) => (x.categoryId
    ? { ...x, name: x.name!, parentId: x.parentName ? x.parentId : null, parentName: x.parentName }
    : { categoryId: null, name: 'Unmapped', parentId: null, parentName: null, costOre: x.costOre, incomeOre: x.incomeOre }));
}

/** Folds children into their parent; Unmapped and top-level categories stay. Biggest cost first, Unmapped last. */
export function rollUpToTopLevel(rows: CategoryTotal[]): CategoryTotal[] {
  const tops = new Map<string | null, CategoryTotal>();
  for (const x of rows.filter((y) => !y.parentId)) tops.set(x.categoryId, { ...x });
  for (const x of rows.filter((y) => y.parentId)) {
    const parentId = x.parentId!;
    const top = tops.get(parentId) ?? { categoryId: parentId, name: x.parentName ?? x.name, parentId: null, parentName: null, costOre: 0, incomeOre: 0 };
    top.costOre += x.costOre;
    top.incomeOre += x.incomeOre;
    tops.set(parentId, top);
  }
  const all = [...tops.values()];
  return [...all.filter((x) => x.categoryId).sort((p, q) => q.costOre - p.costOre || p.name.localeCompare(q.name, 'sv')), ...all.filter((x) => !x.categoryId)];
}

export type MonthCategoryPoint = { month: string } & Record<string, number | string>;

export async function monthlyCostByTopCategory(db: Db, year: number): Promise<{ points: MonthCategoryPoint[]; series: string[] }> {
  const parent = sql<string | null>`coalesce(${c.parentId}, ${c.id})`;
  const rows = await db.select({ month: monthOf, topId: parent, costOre: sumKind('cost') })
    .from(r).innerJoin(v, eq(v.id, r.voucherId)).leftJoin(a, eq(a.voucherRowId, r.id)).leftJoin(c, eq(c.id, a.categoryId))
    .where(and(eq(v.year, year), pnlRow, sql`${rowKindSql} = 'cost'`)).groupBy(monthOf, parent);
  const names = new Map((await db.select({ id: c.id, name: c.name }).from(c)).map((x) => [x.id, x.name]));
  const nameOf = (id: string | null) => (id ? names.get(id) ?? 'Unmapped' : 'Unmapped');
  const totals = new Map<string, number>();
  for (const x of rows) totals.set(nameOf(x.topId), (totals.get(nameOf(x.topId)) ?? 0) + x.costOre);
  const series = [...totals.keys()].filter((n) => n !== 'Unmapped').sort((p, q) => totals.get(q)! - totals.get(p)! || p.localeCompare(q, 'sv'));
  if (totals.has('Unmapped')) series.push('Unmapped');
  const points = (await yearMonths(db, year)).map((month) => {
    const point: MonthCategoryPoint = { month };
    for (const s of series) point[s] = 0;
    for (const x of rows.filter((y) => y.month === month)) point[nameOf(x.topId)] = (point[nameOf(x.topId)] as number) + x.costOre;
    return point;
  });
  return { points, series };
}

export type Progress = { costOre: number; mappedCostOre: number; incomeOre: number; mappedIncomeOre: number };

export async function mappingProgress(db: Db, year: number): Promise<Progress> {
  const mapped = (kind: RowKind) => sql<number>`coalesce(sum(case when ${rowKindSql} = ${kind} and ${a.voucherRowId} is not null then ${signedAmountSql} end), 0)::int`;
  const [x] = await db.select({ costOre: sumKind('cost'), mappedCostOre: mapped('cost'), incomeOre: sumKind('income'), mappedIncomeOre: mapped('income') })
    .from(r).innerJoin(v, eq(v.id, r.voucherId)).leftJoin(a, eq(a.voucherRowId, r.id)).where(and(eq(v.year, year), pnlRow));
  return x ?? { costOre: 0, mappedCostOre: 0, incomeOre: 0, mappedIncomeOre: 0 };
}
