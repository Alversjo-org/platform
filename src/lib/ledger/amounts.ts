/**
 * The ledger's amount rules (spec §6). A P&L row is an income (3000–3999) or cost (4000–8998)
 * row that Fortnox hasn't struck out. 8999 "Årets resultat" is the year-end closing transfer, so it
 * is left out. Amounts are signed so that both income and costs come out positive. sql.ts holds
 * the same rules for queries; keep the two in step.
 */
export type RowKind = 'income' | 'cost';
export type VoucherMappingState = 'mapped' | 'partly' | 'unmapped' | 'none';

export const INCOME_FROM = 3000;
export const INCOME_TO = 3999;
export const COST_FROM = 4000;
export const COST_TO = 8998;

export function rowKind(account: number): RowKind | null {
  if (account >= INCOME_FROM && account <= INCOME_TO) return 'income';
  if (account >= COST_FROM && account <= COST_TO) return 'cost';
  return null;
}

export function isPnlRow(row: { account: number; removed: boolean }): boolean {
  return !row.removed && rowKind(row.account) !== null;
}

export function signedAmount(row: { account: number; debitSek: number; creditSek: number }): number {
  const kind = rowKind(row.account);
  if (kind === 'income') return row.creditSek - row.debitSek;
  if (kind === 'cost') return row.debitSek - row.creditSek;
  return 0;
}

export function voucherMappingState(rows: { account: number; removed: boolean; assigned: boolean }[]): VoucherMappingState {
  const pnl = rows.filter(isPnlRow);
  if (pnl.length === 0) return 'none';
  const assigned = pnl.filter((r) => r.assigned).length;
  if (assigned === pnl.length) return 'mapped';
  return assigned === 0 ? 'unmapped' : 'partly';
}

export function normaliseText(s: string | null | undefined): string {
  return (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}
