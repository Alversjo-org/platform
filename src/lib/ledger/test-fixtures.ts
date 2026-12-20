import { schema, type Db } from '@/db';

/**
 * Test data shared by the ledger tests. Year 1 (2026) has:
 * A1 income 3010 500 kr; A2 Vattenfall: 5020 184 kr + VAT 46 kr; A3 a bank transfer (no P&L rows);
 * B1 Biltema: 5460 60 kr + 5020 10 kr. Year 2 (2025) has one 5020 voucher.
 */
export const USER_ID = 'u-treasurer';

export async function seedLedger(db: Db): Promise<void> {
  await db.insert(schema.user).values({ id: USER_ID, email: 'treasurer@example.org', name: 'Tess' });
  await db.insert(schema.fxFinancialYear).values([
    { id: 'fy1', fortnoxId: 1, fromDate: '2026-01-01', toDate: '2026-12-31' },
    { id: 'fy2', fortnoxId: 2, fromDate: '2025-01-01', toDate: '2025-12-31' },
  ]);
  const accounts: [number, string][] = [[1930, 'Företagskonto'], [1940, 'Sparkonto'], [2640, 'Ingående moms'], [3010, 'Medlemsavgifter'], [5020, 'El'], [5460, 'Förbrukningsmaterial'], [8999, 'Årets resultat']];
  await db.insert(schema.fxAccount).values(accounts.map(([number, name]) => ({ id: `acc-${number}`, year: 1, number, name, active: true })));
  await db.insert(schema.fxCostCentre).values({ id: 'cc-kok', code: 'KOK', name: 'Kök', active: true });
  await db.insert(schema.fxVoucher).values([
    { id: 'A1', year: 1, series: 'A', number: 1, date: '2026-01-10', description: 'Medlemsavgift Kök' },
    { id: 'A2', year: 1, series: 'A', number: 2, date: '2026-02-03', description: 'Vattenfall feb' },
    { id: 'A3', year: 1, series: 'A', number: 3, date: '2026-02-15', description: 'Överföring' },
    { id: 'B1', year: 1, series: 'B', number: 1, date: '2026-03-01', description: 'Biltema 50% rabatt' },
    { id: 'Y2', year: 2, series: 'A', number: 1, date: '2025-05-01', description: 'Old' },
  ]);
  const row = (voucherId: string, rowIndex: number, account: number, debitSek: number, creditSek: number, extra: Partial<typeof schema.fxVoucherRow.$inferInsert> = {}) =>
    ({ id: `${voucherId}-${rowIndex}`, voucherId, rowIndex, account, debitSek, creditSek, ...extra });
  await db.insert(schema.fxVoucherRow).values([
    row('A1', 0, 3010, 0, 50000), row('A1', 1, 1930, 50000, 0),
    row('A2', 0, 5020, 18400, 0, { costCentreCode: 'KOK' }), row('A2', 1, 2640, 4600, 0), row('A2', 2, 1930, 0, 23000),
    row('A3', 0, 1940, 10000, 0), row('A3', 1, 1930, 0, 10000),
    row('B1', 0, 5460, 6000, 0, { transactionInfo: 'Biltema Kungsbacka' }), row('B1', 1, 5020, 1000, 0), row('B1', 2, 1930, 0, 7000),
    row('Y2', 0, 5020, 999, 0), row('Y2', 1, 1930, 0, 999),
  ]);
}

export async function addCategory(db: Db, id: string, name: string, parentId: string | null = null): Promise<void> {
  await db.insert(schema.ledgerCategory).values({ id, name, parentId });
}

export async function assign(db: Db, voucherRowId: string, categoryId: string): Promise<void> {
  await db.insert(schema.ledgerAssignment).values({ voucherRowId, categoryId });
}
