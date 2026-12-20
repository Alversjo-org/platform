import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';

describe('ledger tables', () => {
  let db: Db;

  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.fxVoucher).values({ id: 'v1', year: 1, series: 'A', number: 1, date: '2026-01-05' });
    await db.insert(schema.fxVoucherRow).values({ id: 'r1', voucherId: 'v1', rowIndex: 0, account: 5020, debitSek: 100 });
    await db.insert(schema.ledgerCategory).values([{ id: 'c1', name: 'Energy' }, { id: 'c2', name: 'Electricity', parentId: 'c1' }]);
  });

  it('removes assignments with their voucher', async () => {
    await db.insert(schema.ledgerAssignment).values({ voucherRowId: 'r1', categoryId: 'c2' });
    await db.delete(schema.fxVoucher).where(eq(schema.fxVoucher.id, 'v1'));
    expect(await db.select().from(schema.ledgerAssignment)).toEqual([]);
  });

  it('refuses to delete a category that is in use', async () => {
    await db.insert(schema.ledgerAssignment).values({ voucherRowId: 'r1', categoryId: 'c2' });
    await expect(db.delete(schema.ledgerCategory).where(eq(schema.ledgerCategory.id, 'c2'))).rejects.toThrow();
  });

  it('makes children top level when their parent is deleted', async () => {
    await db.delete(schema.ledgerCategory).where(eq(schema.ledgerCategory.id, 'c1'));
    const [child] = await db.select().from(schema.ledgerCategory);
    expect(child.parentId).toBeNull();
  });

  it('stores a Fortnox file once per voucher', async () => {
    const file = { voucherId: 'v1', fortnoxFileId: 'f1', fileName: 'a.pdf', contentType: 'application/pdf', sizeBytes: 3, storageKey: 'k', origin: 'voucher' as const };
    await db.insert(schema.fxVoucherFile).values({ id: 'x1', ...file });
    await expect(db.insert(schema.fxVoucherFile).values({ id: 'x2', ...file })).rejects.toThrow();
  });

  it('has not checked a new voucher for files yet', async () => {
    const [v] = await db.select().from(schema.fxVoucher);
    expect(v.filesCheckedAt).toBeNull();
  });
});
