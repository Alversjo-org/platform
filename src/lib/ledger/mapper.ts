import { and, desc, eq, isNull } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import { normaliseText, rowKind, signedAmount, type RowKind } from './amounts';
import { intParam, param, textMatch } from './explorer';
import { pnlRow } from './sql';

/** The Mapper's list (spec §7.3): vouchers with unmapped P&L rows, grouped by description. */
export const TO_MAP_LIMIT = 300;
export type ToMapFilters = { year: number; q: string; kind: RowKind | null; account: number | null };
type Params = Record<string, string | string[] | undefined>;

export function parseToMapFilters(sp: Params, defaultYear: number): ToMapFilters {
  const kind = param(sp, 'kind');
  return {
    year: intParam(sp, 'year', 1, 1_000_000) ?? defaultYear,
    q: param(sp, 'q').slice(0, 200),
    kind: kind === 'income' || kind === 'cost' ? kind : null,
    account: intParam(sp, 'account', 1000, 9999),
  };
}

export type ToMapVoucher = { id: string; series: string; number: number; date: string; description: string; unmappedOre: number; kind: RowKind | 'mixed'; changedInFortnox: boolean };
export type ToMapGroup = { key: string; label: string; vouchers: ToMapVoucher[]; unmappedOre: number };

const v = schema.fxVoucher;
const r = schema.fxVoucherRow;
const a = schema.ledgerAssignment;

/** Every unmapped P&L row of the year, with its voucher. */
function unmappedRows(db: Db, year: number, q = '') {
  return db.select({
    voucherId: v.id, series: v.series, number: v.number, date: v.date, description: v.description,
    account: r.account, debitSek: r.debitSek, creditSek: r.creditSek,
  }).from(r).innerJoin(v, eq(v.id, r.voucherId)).leftJoin(a, eq(a.voucherRowId, r.id))
    .where(and(eq(v.year, year), pnlRow, isNull(a.voucherRowId), textMatch(q)))
    .orderBy(desc(v.date), desc(v.series), desc(v.number));
}

export async function listToMap(db: Db, f: ToMapFilters): Promise<{ groups: ToMapGroup[]; voucherCount: number; truncated: boolean; unmappedCostOre: number; unmappedIncomeOre: number }> {
  const yearRows = await unmappedRows(db, f.year);
  let unmappedCostOre = 0;
  let unmappedIncomeOre = 0;
  for (const row of yearRows) {
    if (rowKind(row.account) === 'cost') unmappedCostOre += signedAmount(row);
    else unmappedIncomeOre += signedAmount(row);
  }

  const rows = f.q ? await unmappedRows(db, f.year, f.q) : yearRows;
  const vouchers = new Map<string, ToMapVoucher & { accounts: Set<number>; kinds: Set<RowKind> }>();
  for (const row of rows) {
    const kind = rowKind(row.account)!;
    const entry = vouchers.get(row.voucherId) ?? { id: row.voucherId, series: row.series, number: row.number, date: row.date, description: row.description, unmappedOre: 0, kind, changedInFortnox: false, accounts: new Set(), kinds: new Set() };
    entry.unmappedOre += Math.abs(signedAmount(row));
    entry.accounts.add(row.account);
    entry.kinds.add(kind);
    vouchers.set(row.voucherId, entry);
  }
  const matching = [...vouchers.values()].filter((x) => (!f.kind || x.kinds.has(f.kind)) && (!f.account || x.accounts.has(f.account)));
  const shown = matching.slice(0, TO_MAP_LIMIT);

  const changed = new Set((await db.selectDistinct({ id: r.voucherId }).from(r).innerJoin(a, eq(a.voucherRowId, r.id)).innerJoin(v, eq(v.id, r.voucherId))
    .where(and(eq(v.year, f.year), eq(r.removed, true)))).map((x) => x.id));

  const groups = new Map<string, ToMapGroup>();
  for (const x of shown) {
    const key = normaliseText(x.description);
    const group = groups.get(key) ?? { key, label: x.description, vouchers: [], unmappedOre: 0 };
    group.vouchers.push({
      id: x.id, series: x.series, number: x.number, date: x.date, description: x.description, unmappedOre: x.unmappedOre,
      kind: x.kinds.size > 1 ? 'mixed' : [...x.kinds][0], changedInFortnox: changed.has(x.id),
    });
    group.unmappedOre += x.unmappedOre;
    groups.set(key, group);
  }
  return { groups: [...groups.values()], voucherCount: matching.length, truncated: matching.length > shown.length, unmappedCostOre, unmappedIncomeOre };
}

