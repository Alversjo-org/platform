import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, schema } from '@/db';
import { isPnlRow, normaliseText, rowKind, signedAmount, voucherMappingState } from './amounts';
import { pnlRow, signedAmountSql } from './sql';

describe('rowKind', () => {
  it.each([[3000, 'income'], [3999, 'income'], [4000, 'cost'], [8998, 'cost'], [8999, null], [2640, null], [1930, null]])('%i → %s', (account, kind) => {
    expect(rowKind(account)).toBe(kind);
  });
});

describe('signedAmount', () => {
  it('makes income and costs positive', () => {
    expect(signedAmount({ account: 3010, debitSek: 0, creditSek: 50000 })).toBe(50000);
    expect(signedAmount({ account: 5020, debitSek: 18400, creditSek: 0 })).toBe(18400);
  });
  it('makes a cost credit negative', () => {
    expect(signedAmount({ account: 5020, debitSek: 0, creditSek: 2000 })).toBe(-2000);
  });
  it('is 0 for balance rows', () => {
    expect(signedAmount({ account: 1930, debitSek: 100, creditSek: 0 })).toBe(0);
  });
});

describe('isPnlRow', () => {
  it('excludes removed rows', () => {
    expect(isPnlRow({ account: 5020, removed: true })).toBe(false);
    expect(isPnlRow({ account: 5020, removed: false })).toBe(true);
  });
});

describe('voucherMappingState', () => {
  const row = (account: number, assigned: boolean, removed = false) => ({ account, assigned, removed });
  it('is mapped when every P&L row is assigned', () => expect(voucherMappingState([row(5020, true), row(1930, false)])).toBe('mapped'));
  it('is partly mapped when some are', () => expect(voucherMappingState([row(5020, true), row(5460, false)])).toBe('partly'));
  it('is unmapped when none are', () => expect(voucherMappingState([row(5020, false), row(2640, false)])).toBe('unmapped'));
  it('is none for a balance-only voucher', () => expect(voucherMappingState([row(1930, false), row(1940, false)])).toBe('none'));
  it('ignores removed rows', () => expect(voucherMappingState([row(5020, true), row(5460, false, true)])).toBe('mapped'));
});

describe('normaliseText', () => {
  it('trims, collapses and lowercases', () => expect(normaliseText('  Vattenfall   NOV ')).toBe('vattenfall nov'));
  it('gives empty text for null', () => expect(normaliseText(null)).toBe(''));
});

describe('SQL fragments', () => {
  it('sum the same as the JS rules', async () => {
    const db = await createDb('pglite://memory');
    await db.insert(schema.fxVoucher).values({ id: 'v1', year: 1, series: 'A', number: 1, date: '2026-01-05' });
    const rows = [
      { account: 3010, debitSek: 0, creditSek: 50000, removed: false }, { account: 5020, debitSek: 18400, creditSek: 0, removed: false },
      { account: 5020, debitSek: 0, creditSek: 2000, removed: false }, { account: 1930, debitSek: 30000, creditSek: 0, removed: false },
      { account: 8999, debitSek: 999, creditSek: 0, removed: false }, { account: 6250, debitSek: 700, creditSek: 0, removed: true },
    ];
    await db.insert(schema.fxVoucherRow).values(rows.map((r, i) => ({ id: `r${i}`, voucherId: 'v1', rowIndex: i, ...r })));
    const [res] = await db.select({ total: sql<number>`coalesce(sum(${signedAmountSql}), 0)::int` }).from(schema.fxVoucherRow).where(pnlRow);
    const expected = rows.filter(isPnlRow).reduce((s, r) => s + signedAmount(r), 0);
    expect(res.total).toBe(expected);
    expect(expected).toBe(50000 + 18400 - 2000);
  });
});
