import { and, eq, inArray } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import { logDecision } from '@/lib/decision-log';
import { isPnlRow } from './amounts';

/** Manual category assignment of voucher rows. Every change writes one decision_log entry per row. */
export class NotPnlRowError extends Error {
  constructor() { super('Only income and cost rows can get a category.'); this.name = 'NotPnlRowError'; }
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Change = { voucherRowId: string; from: string | null; to: string | null };

/** Writes the changes (skipping rows already in their target) and logs each. Returns how many changed. */
export async function applyChanges(tx: Tx | Db, changes: Change[], actorUserId: string): Promise<number> {
  // Each write only happens if the row still holds `from`, so a stale read (a double submit, or a
  // row someone mapped meanwhile) changes and logs nothing.
  const a = schema.ledgerAssignment;
  let changed = 0;
  for (const c of changes) {
    if (c.from === c.to) continue;
    let written: unknown[];
    if (c.to === null) {
      written = await tx.delete(a).where(and(eq(a.voucherRowId, c.voucherRowId), eq(a.categoryId, c.from!))).returning({ id: a.voucherRowId });
    } else {
      const values = { categoryId: c.to, source: 'manual' as const, assignedByUserId: actorUserId, assignedAt: new Date() };
      const insert = tx.insert(a).values({ voucherRowId: c.voucherRowId, ...values });
      written = c.from === null
        ? await insert.onConflictDoNothing().returning({ id: a.voucherRowId })
        : await insert.onConflictDoUpdate({ target: a.voucherRowId, set: values, setWhere: eq(a.categoryId, c.from) }).returning({ id: a.voucherRowId });
    }
    if (written.length === 0) continue;
    await logDecision(tx as Db, { entity: 'ledger_assignment', entityId: c.voucherRowId, actorUserId, action: c.to === null ? 'clear' : 'assign', diff: { from: c.from, to: c.to } });
    changed++;
  }
  return changed;
}

/** The P&L rows of these vouchers with their current category. */
async function pnlRowsOf(tx: Tx, voucherIds: string[]) {
  if (voucherIds.length === 0) return [];
  const rows = await tx.select({
    id: schema.fxVoucherRow.id, account: schema.fxVoucherRow.account, removed: schema.fxVoucherRow.removed,
    categoryId: schema.ledgerAssignment.categoryId,
  }).from(schema.fxVoucherRow)
    .leftJoin(schema.ledgerAssignment, eq(schema.ledgerAssignment.voucherRowId, schema.fxVoucherRow.id))
    .where(inArray(schema.fxVoucherRow.voucherId, voucherIds))
    .orderBy(schema.fxVoucherRow.voucherId, schema.fxVoucherRow.rowIndex);
  return rows.filter(isPnlRow);
}

export async function assignRow(db: Db, input: { voucherRowId: string; categoryId: string | null; actorUserId: string }): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ account: schema.fxVoucherRow.account, removed: schema.fxVoucherRow.removed, categoryId: schema.ledgerAssignment.categoryId })
      .from(schema.fxVoucherRow)
      .leftJoin(schema.ledgerAssignment, eq(schema.ledgerAssignment.voucherRowId, schema.fxVoucherRow.id))
      .where(eq(schema.fxVoucherRow.id, input.voucherRowId));
    if (!row || !isPnlRow(row)) throw new NotPnlRowError();
    return (await applyChanges(tx, [{ voucherRowId: input.voucherRowId, from: row.categoryId, to: input.categoryId }], input.actorUserId)) > 0;
  });
}

export async function assignVoucher(db: Db, input: { voucherId: string; categoryId: string; actorUserId: string; onlyUnmapped: boolean }): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = (await pnlRowsOf(tx, [input.voucherId])).filter((r) => !input.onlyUnmapped || r.categoryId === null);
    return applyChanges(tx, rows.map((r) => ({ voucherRowId: r.id, from: r.categoryId, to: input.categoryId })), input.actorUserId);
  });
}

/** Fills only the unmapped P&L rows of these vouchers; rows already in a category keep it. */
export async function bulkAssign(db: Db, input: { voucherIds: string[]; categoryId: string; actorUserId: string }): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = (await pnlRowsOf(tx, input.voucherIds)).filter((r) => r.categoryId === null);
    return applyChanges(tx, rows.map((r) => ({ voucherRowId: r.id, from: null, to: input.categoryId })), input.actorUserId);
  });
}

