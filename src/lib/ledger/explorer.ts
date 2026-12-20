import { and, asc, desc, eq, inArray, not, or, sql, type SQL } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { FxVoucher, FxVoucherRow } from '@/db/schema';
import { isPnlRow, rowKind, voucherMappingState, type RowKind, type VoucherMappingState } from './amounts';
import { pnlRow, rowKindSql, signedAmountSql } from './sql';

/**
 * The Explorer's queries (spec §7.1–7.2). Voucher-level filters (year, month, series, text,
 * mapping state) pick vouchers. Row-level filters (account, cost centre, category) pick vouchers
 * with a matching P&L row, and the summary totals count only those rows.
 */
export const PAGE_SIZE = 50;
export type ExplorerSort = 'date' | 'number' | 'amount';
export type ExplorerFilters = {
  year: number; q: string; month: number | null; account: number | null; costCentre: string | null;
  category: string | 'unmapped' | 'partly' | null; series: string | null; unmappedOnly: boolean;
  sort: ExplorerSort; dir: 'asc' | 'desc'; page: number;
};
type Params = Record<string, string | string[] | undefined>;

const v = schema.fxVoucher;
const r = schema.fxVoucherRow;
const a = schema.ledgerAssignment;
// Drizzle leaves table names off columns in single-table selects, so correlated subqueries name the outer column in full.
const V_ID = sql.raw('"fx_voucher"."id"');
const R_ID = sql.raw('"fx_voucher_row"."id"');
// Drizzle's exists() doesn't bracket a raw subquery.
const exists = (q: SQL) => sql`exists (${q})`;

export function param(sp: Params, key: string): string {
  const raw = sp[key];
  return (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? '';
}

export function intParam(sp: Params, key: string, min: number, max: number): number | null {
  const s = param(sp, key);
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
}

export function parseExplorerFilters(sp: Params, defaultYear: number): ExplorerFilters {
  const sort = param(sp, 'sort');
  return {
    year: intParam(sp, 'year', 1, 1_000_000) ?? defaultYear,
    q: param(sp, 'q').slice(0, 200),
    month: intParam(sp, 'month', 1, 12),
    account: intParam(sp, 'account', 1000, 9999),
    costCentre: param(sp, 'cc') || null,
    category: param(sp, 'category') || null,
    series: param(sp, 'series') || null,
    unmappedOnly: param(sp, 'unmapped') === '1',
    sort: sort === 'number' || sort === 'amount' ? sort : 'date',
    dir: param(sp, 'dir') === 'asc' ? 'asc' : 'desc',
    page: intParam(sp, 'page', 1, 1_000_000) ?? 1,
  };
}

export function explorerHref(f: ExplorerFilters, patch: Partial<ExplorerFilters>): string {
  const n = { ...f, ...('page' in patch ? {} : { page: 1 }), ...patch };
  const p = new URLSearchParams({ year: String(n.year) });
  if (n.q) p.set('q', n.q);
  if (n.month) p.set('month', String(n.month));
  if (n.account) p.set('account', String(n.account));
  if (n.costCentre) p.set('cc', n.costCentre);
  if (n.category) p.set('category', n.category);
  if (n.series) p.set('series', n.series);
  if (n.unmappedOnly) p.set('unmapped', '1');
  if (n.sort !== 'date') p.set('sort', n.sort);
  if (n.dir !== 'desc') p.set('dir', n.dir);
  if (n.page > 1) p.set('page', String(n.page));
  return `/ledger/explorer?${p}`;
}

export type FinancialYearOption = { fortnoxId: number; label: string; fromDate: string; toDate: string };

export function yearLabel(fromDate: string, toDate: string): string {
  const from = fromDate.slice(0, 4);
  const to = toDate.slice(0, 4);
  return from === to ? from : `${from}/${to.slice(2)}`;
}

export async function listFinancialYears(db: Db): Promise<FinancialYearOption[]> {
  const years = await db.select().from(schema.fxFinancialYear).orderBy(desc(schema.fxFinancialYear.fromDate));
  return years.map((y) => ({ fortnoxId: y.fortnoxId, label: yearLabel(y.fromDate, y.toDate), fromDate: y.fromDate, toDate: y.toDate }));
}

export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Text search over the voucher description and its rows' transaction info. Case-insensitive, also for å/ä/ö. */
export function textMatch(q: string): SQL | undefined {
  if (!q) return undefined;
  const pattern = `%${escapeLike(q.toLowerCase())}%`;
  return or(
    sql`lower(${v.description}) like ${pattern}`,
    exists(sql`select 1 from ${r} where ${r.voucherId} = ${V_ID} and lower(coalesce(${r.transactionInfo}, '')) like ${pattern}`),
  );
}

/** Category ids for a filter value: the category and its children. */
async function categoryIds(db: Db, id: string): Promise<string[]> {
  const children = await db.select({ id: schema.ledgerCategory.id }).from(schema.ledgerCategory).where(eq(schema.ledgerCategory.parentId, id));
  return [id, ...children.map((c) => c.id)];
}

const assigned = exists(sql`select 1 from ${a} where ${a.voucherRowId} = ${R_ID}`);
const pnlRowsOfVoucher = (extra: SQL) => sql`select 1 from ${r} where ${r.voucherId} = ${V_ID} and ${pnlRow} and ${extra}`;

async function conditions(db: Db, f: ExplorerFilters): Promise<{ voucher: SQL; rows: SQL | null }> {
  // Account and cost centre also find balance rows (e.g. 1930: what touched the bank); category
  // filters only make sense for P&L rows. Totals always count P&L rows only.
  const rowParts: SQL[] = [];
  const anyRowParts: SQL[] = [];
  if (f.account) anyRowParts.push(eq(r.account, f.account));
  if (f.costCentre) anyRowParts.push(eq(r.costCentreCode, f.costCentre));
  if (f.category === 'unmapped') rowParts.push(not(assigned));
  else if (f.category && f.category !== 'partly') {
    const ids = await categoryIds(db, f.category);
    rowParts.push(exists(sql`select 1 from ${a} where ${a.voucherRowId} = ${R_ID} and ${inArray(a.categoryId, ids)}`));
  }
  const all = [...anyRowParts, ...rowParts];
  const rows = all.length ? and(...all)! : null;
  const anyRow = anyRowParts.length && !rowParts.length
    ? exists(sql`select 1 from ${r} where ${r.voucherId} = ${V_ID} and not ${r.removed} and ${and(...anyRowParts)}`)
    : undefined;
  const voucherParts: (SQL | undefined)[] = [
    eq(v.year, f.year),
    f.month ? sql`substr(${v.date}, 6, 2) = ${String(f.month).padStart(2, '0')}` : undefined,
    f.series ? eq(v.series, f.series) : undefined,
    textMatch(f.q),
    anyRow ?? (rows ? exists(pnlRowsOfVoucher(rows)) : undefined),
    f.unmappedOnly || f.category === 'partly' ? exists(pnlRowsOfVoucher(not(assigned))) : undefined,
    f.category === 'partly' ? exists(pnlRowsOfVoucher(assigned)) : undefined,
  ];
  return { voucher: and(...voucherParts)!, rows };
}

export type ExplorerRow = {
  id: string; series: string; number: number; date: string; description: string;
  accounts: number[]; totalOre: number; state: VoucherMappingState;
  categories: { id: string; name: string }[]; changedInFortnox: boolean;
};

const voucherTotal = sql<number>`(select coalesce(sum(${r.debitSek}), 0) from ${r} where ${r.voucherId} = ${V_ID} and not ${r.removed})::int`;

export async function listVouchers(db: Db, f: ExplorerFilters): Promise<{ rows: ExplorerRow[]; count: number; incomeOre: number; costOre: number; page: number; pageCount: number }> {
  const where = await conditions(db, f);
  const [sums] = await db.select({
    incomeOre: sql<number>`coalesce(sum(case when ${rowKindSql} = 'income' then ${signedAmountSql} end), 0)::int`,
    costOre: sql<number>`coalesce(sum(case when ${rowKindSql} = 'cost' then ${signedAmountSql} end), 0)::int`,
  }).from(r).innerJoin(v, eq(v.id, r.voucherId)).where(and(where.voucher, pnlRow, where.rows ?? undefined));
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(v).where(where.voucher);
  const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const page = Math.min(f.page, pageCount);
  const dir = f.dir === 'asc' ? asc : desc;
  const order = f.sort === 'amount' ? [dir(voucherTotal), dir(v.date)] : f.sort === 'number' ? [dir(v.series), dir(v.number)] : [dir(v.date), dir(v.series), dir(v.number)];
  const vouchers = await db.select({ id: v.id, series: v.series, number: v.number, date: v.date, description: v.description, totalOre: voucherTotal })
    .from(v).where(where.voucher).orderBy(...order).limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE);
  const rows = await rowsWithCategories(db, vouchers.map((x) => x.id));
  return {
    rows: vouchers.map((x) => {
      const own = rows.filter((row) => row.voucherId === x.id);
      const pnl = own.filter(isPnlRow);
      const categories = new Map<string, string>();
      for (const row of pnl) if (row.categoryId && row.categoryName) categories.set(row.categoryId, row.categoryName);
      return {
        ...x,
        accounts: [...new Set((pnl.length ? pnl : own.filter((row) => !row.removed)).map((row) => row.account))],
        state: voucherMappingState(own.map((row) => ({ ...row, assigned: row.categoryId !== null }))),
        categories: [...categories].map(([id, name]) => ({ id, name })),
        changedInFortnox: own.some((row) => row.removed && row.categoryId !== null),
      };
    }),
    count, incomeOre: sums.incomeOre, costOre: sums.costOre, page, pageCount,
  };
}

async function rowsWithCategories(db: Db, voucherIds: string[]) {
  if (voucherIds.length === 0) return [];
  return db.select({
    voucherId: r.voucherId, account: r.account, removed: r.removed,
    categoryId: a.categoryId, categoryName: schema.ledgerCategory.name,
  }).from(r)
    .leftJoin(a, eq(a.voucherRowId, r.id))
    .leftJoin(schema.ledgerCategory, eq(schema.ledgerCategory.id, a.categoryId))
    .where(inArray(r.voucherId, voucherIds))
    .orderBy(r.voucherId, r.rowIndex);
}

export type VoucherDetailRow = FxVoucherRow & { accountName: string | null; costCentreName: string | null; fxProjectName: string | null; kind: RowKind | null; pnl: boolean; categoryId: string | null };
export type VoucherDetail = { voucher: FxVoucher; yearLabel: string; rows: VoucherDetailRow[]; state: VoucherMappingState; prevId: string | null; nextId: string | null };

export async function getVoucherDetail(db: Db, voucherId: string): Promise<VoucherDetail | null> {
  const [voucher] = await db.select().from(v).where(eq(v.id, voucherId));
  if (!voucher) return null;
  const [fy] = await db.select().from(schema.fxFinancialYear).where(eq(schema.fxFinancialYear.fortnoxId, voucher.year));
  const raw = await db.select({
    row: r, accountName: schema.fxAccount.name, costCentreName: schema.fxCostCentre.name, fxProjectName: schema.fxProject.name, categoryId: a.categoryId,
  }).from(r)
    .leftJoin(schema.fxAccount, and(eq(schema.fxAccount.year, voucher.year), eq(schema.fxAccount.number, r.account)))
    .leftJoin(schema.fxCostCentre, eq(schema.fxCostCentre.code, r.costCentreCode))
    .leftJoin(schema.fxProject, eq(schema.fxProject.code, r.fxProjectCode))
    .leftJoin(a, eq(a.voucherRowId, r.id))
    .where(eq(r.voucherId, voucherId)).orderBy(r.rowIndex);
  const rows = raw.map((x) => ({ ...x.row, accountName: x.accountName, costCentreName: x.costCentreName, fxProjectName: x.fxProjectName, categoryId: x.categoryId, kind: rowKind(x.row.account), pnl: isPnlRow(x.row) }));
  const neighbour = async (before: boolean) => {
    const cmp = before ? sql`(${v.series}, ${v.number}) < (${voucher.series}, ${voucher.number})` : sql`(${v.series}, ${v.number}) > (${voucher.series}, ${voucher.number})`;
    const [n] = await db.select({ id: v.id }).from(v).where(and(eq(v.year, voucher.year), cmp))
      .orderBy(...(before ? [desc(v.series), desc(v.number)] : [asc(v.series), asc(v.number)])).limit(1);
    return n?.id ?? null;
  };
  return {
    voucher,
    yearLabel: fy ? yearLabel(fy.fromDate, fy.toDate) : String(voucher.year),
    rows,
    state: voucherMappingState(rows.map((x) => ({ ...x, assigned: x.categoryId !== null }))),
    prevId: await neighbour(true),
    nextId: await neighbour(false),
  };
}

export async function filterOptions(db: Db, year: number): Promise<{ accounts: { number: number; name: string }[]; costCentres: { code: string; name: string }[]; series: string[] }> {
  const accounts = await db.selectDistinct({ number: r.account, name: sql<string>`coalesce(${schema.fxAccount.name}, '')` }).from(r)
    .innerJoin(v, eq(v.id, r.voucherId))
    .leftJoin(schema.fxAccount, and(eq(schema.fxAccount.year, v.year), eq(schema.fxAccount.number, r.account)))
    .where(eq(v.year, year)).orderBy(r.account);
  const costCentres = await db.selectDistinct({ code: schema.fxCostCentre.code, name: schema.fxCostCentre.name }).from(r)
    .innerJoin(v, eq(v.id, r.voucherId)).innerJoin(schema.fxCostCentre, eq(schema.fxCostCentre.code, r.costCentreCode))
    .where(eq(v.year, year)).orderBy(schema.fxCostCentre.code);
  const series = await db.selectDistinct({ series: v.series }).from(v).where(eq(v.year, year)).orderBy(v.series);
  return { accounts, costCentres, series: series.map((s) => s.series) };
}

