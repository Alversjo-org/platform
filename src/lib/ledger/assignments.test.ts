import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import { applyChanges, assignRow, assignVoucher, bulkAssign, NotPnlRowError } from './assignments';
import { addCategory, seedLedger, USER_ID } from './test-fixtures';

describe('ledger assignments', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await seedLedger(db);
    await addCategory(db, 'cA', 'A');
    await addCategory(db, 'cB', 'B');
  });
  const assignments = async () => Object.fromEntries((await db.select().from(schema.ledgerAssignment)).map((a) => [a.voucherRowId, a.categoryId]));
  const logs = () => db.select().from(schema.decisionLog).where(eq(schema.decisionLog.entity, 'ledger_assignment'));

  it('assigns a whole voucher to its P&L rows only', async () => {
    expect(await assignVoucher(db, { voucherId: 'A2', categoryId: 'cA', actorUserId: USER_ID, onlyUnmapped: false })).toBe(1);
    expect(await assignments()).toEqual({ 'A2-0': 'cA' });
    const [saved] = await db.select().from(schema.ledgerAssignment);
    expect(saved).toMatchObject({ source: 'manual', assignedByUserId: USER_ID });
  });

  it('overwrites rows in another category unless only unmapped rows are asked for', async () => {
    await assignRow(db, { voucherRowId: 'B1-0', categoryId: 'cB', actorUserId: USER_ID });
    expect(await assignVoucher(db, { voucherId: 'B1', categoryId: 'cA', actorUserId: USER_ID, onlyUnmapped: true })).toBe(1);
    expect(await assignments()).toEqual({ 'B1-0': 'cB', 'B1-1': 'cA' });
    expect(await assignVoucher(db, { voucherId: 'B1', categoryId: 'cA', actorUserId: USER_ID, onlyUnmapped: false })).toBe(1);
    expect(await assignments()).toEqual({ 'B1-0': 'cA', 'B1-1': 'cA' });
  });

  it('refuses a balance-sheet row', async () => {
    await expect(assignRow(db, { voucherRowId: 'A2-2', categoryId: 'cA', actorUserId: USER_ID })).rejects.toBeInstanceOf(NotPnlRowError);
  });

  it('clears a row and logs it', async () => {
    await assignRow(db, { voucherRowId: 'A2-0', categoryId: 'cA', actorUserId: USER_ID });
    expect(await assignRow(db, { voucherRowId: 'A2-0', categoryId: null, actorUserId: USER_ID })).toBe(true);
    expect(await assignments()).toEqual({});
    const entries = await logs();
    expect(entries.map((l) => [l.action, JSON.parse(l.diff)])).toEqual([['assign', { from: null, to: 'cA' }], ['clear', { from: 'cA', to: null }]]);
  });

  it('assigning the same category again logs nothing', async () => {
    await assignVoucher(db, { voucherId: 'B1', categoryId: 'cA', actorUserId: USER_ID, onlyUnmapped: false });
    expect(await assignVoucher(db, { voucherId: 'B1', categoryId: 'cA', actorUserId: USER_ID, onlyUnmapped: false })).toBe(0);
    expect(await assignRow(db, { voucherRowId: 'B1-0', categoryId: 'cA', actorUserId: USER_ID })).toBe(false);
    expect(await assignRow(db, { voucherRowId: 'A2-0', categoryId: null, actorUserId: USER_ID })).toBe(false);
    expect(await logs()).toHaveLength(2);
  });

  it('does not overwrite a row mapped since it was read, nor log twice', async () => {
    await assignRow(db, { voucherRowId: 'A2-0', categoryId: 'cB', actorUserId: USER_ID });
    expect(await applyChanges(db, [{ voucherRowId: 'A2-0', from: null, to: 'cA' }], USER_ID)).toBe(0);
    await assignRow(db, { voucherRowId: 'B1-0', categoryId: 'cA', actorUserId: USER_ID });
    expect(await applyChanges(db, [{ voucherRowId: 'B1-0', from: 'cB', to: 'cA' }], USER_ID)).toBe(0);
    expect(await applyChanges(db, [{ voucherRowId: 'B1-1', from: 'cA', to: null }], USER_ID)).toBe(0);
    expect(await assignments()).toEqual({ 'A2-0': 'cB', 'B1-0': 'cA' });
    expect(await logs()).toHaveLength(2);
  });

  it('bulkAssign leaves hand-mapped rows', async () => {
    await assignRow(db, { voucherRowId: 'B1-0', categoryId: 'cB', actorUserId: USER_ID });
    expect(await bulkAssign(db, { voucherIds: ['A2', 'B1', 'A3'], categoryId: 'cA', actorUserId: USER_ID })).toBe(2);
    expect(await assignments()).toEqual({ 'A2-0': 'cA', 'B1-0': 'cB', 'B1-1': 'cA' });
    expect(await logs()).toHaveLength(3);
  });
});
