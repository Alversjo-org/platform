import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { schema, type Db } from '@/db';
import type { LedgerCategory } from '@/db/schema';
import { applyChanges } from './assignments';
import { pnlRow, rowKindSql, signedAmountSql } from './sql';

/** The treasurer's category list: one list for income and costs, at most one level of nesting. */
export class CategoryNotFoundError extends Error {
  constructor() { super('That category no longer exists.'); this.name = 'CategoryNotFoundError'; }
}
export class CategoryNameTakenError extends Error {
  constructor(name: string) { super(`There is already a category called “${name}” there.`); this.name = 'CategoryNameTakenError'; }
}
export class CategoryTooDeepError extends Error {
  constructor() { super('Categories can only be one level deep.'); this.name = 'CategoryTooDeepError'; }
}
export class CategoryInUseError extends Error {
  constructor(public readonly rowCount: number) { super(`${rowCount} rows use this category. Move them first.`); this.name = 'CategoryInUseError'; }
}

export type CategoryNode = LedgerCategory & { depth: 0 | 1; rowCount: number; costOre: number; incomeOre: number };

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

function cleanName(name: string): string {
  const n = name.trim().replace(/\s+/g, ' ');
  if (!n) throw new Error('A category needs a name.');
  return n;
}

async function checkPlacement(tx: Tx, input: { id?: string; name: string; parentId: string | null }): Promise<void> {
  if (input.parentId) {
    if (input.parentId === input.id) throw new CategoryTooDeepError();
    const [parent] = await tx.select().from(schema.ledgerCategory).where(eq(schema.ledgerCategory.id, input.parentId));
    if (!parent) throw new CategoryNotFoundError();
    if (parent.parentId) throw new CategoryTooDeepError();
    if (input.id) {
      const [child] = await tx.select({ id: schema.ledgerCategory.id }).from(schema.ledgerCategory).where(eq(schema.ledgerCategory.parentId, input.id)).limit(1);
      if (child) throw new CategoryTooDeepError();
    }
  }
  const sameParent = input.parentId ? eq(schema.ledgerCategory.parentId, input.parentId) : isNull(schema.ledgerCategory.parentId);
  const [taken] = await tx.select({ id: schema.ledgerCategory.id }).from(schema.ledgerCategory)
    .where(and(sameParent, sql`lower(${schema.ledgerCategory.name}) = lower(${input.name})`, input.id ? ne(schema.ledgerCategory.id, input.id) : undefined));
  if (taken) throw new CategoryNameTakenError(input.name);
}

export async function listCategoryTree(db: Db, year?: number): Promise<CategoryNode[]> {
  const categories = await db.select().from(schema.ledgerCategory);
  const totals = await db.select({
    categoryId: schema.ledgerAssignment.categoryId,
    rowCount: sql<number>`count(*)::int`,
    costOre: sql<number>`coalesce(sum(case when ${rowKindSql} = 'cost' then ${signedAmountSql} end), 0)::int`,
    incomeOre: sql<number>`coalesce(sum(case when ${rowKindSql} = 'income' then ${signedAmountSql} end), 0)::int`,
  }).from(schema.ledgerAssignment)
    .innerJoin(schema.fxVoucherRow, eq(schema.fxVoucherRow.id, schema.ledgerAssignment.voucherRowId))
    .innerJoin(schema.fxVoucher, eq(schema.fxVoucher.id, schema.fxVoucherRow.voucherId))
    .where(and(pnlRow, year === undefined ? undefined : eq(schema.fxVoucher.year, year)))
    .groupBy(schema.ledgerAssignment.categoryId);
  const byId = new Map(totals.map((t) => [t.categoryId, t]));
  const node = (c: LedgerCategory, depth: 0 | 1): CategoryNode => ({ ...c, depth, rowCount: byId.get(c.id)?.rowCount ?? 0, costOre: byId.get(c.id)?.costOre ?? 0, incomeOre: byId.get(c.id)?.incomeOre ?? 0 });
  const byName = (a: LedgerCategory, b: LedgerCategory) => a.name.localeCompare(b.name, 'sv');
  const ids = new Set(categories.map((c) => c.id));
  const tops = categories.filter((c) => !c.parentId || !ids.has(c.parentId)).sort(byName);
  return tops.flatMap((t) => [node(t, 0), ...categories.filter((c) => c.parentId === t.id).sort(byName).map((c) => node(c, 1))]);
}

export async function createCategory(db: Db, input: { name: string; parentId: string | null; actorUserId: string }): Promise<LedgerCategory> {
  const name = cleanName(input.name);
  return db.transaction(async (tx) => {
    await checkPlacement(tx, { name, parentId: input.parentId });
    const [created] = await tx.insert(schema.ledgerCategory).values({ id: randomUUID(), name, parentId: input.parentId, createdByUserId: input.actorUserId }).returning();
    return created;
  });
}

export async function updateCategory(db: Db, input: { id: string; name: string; parentId: string | null }): Promise<LedgerCategory> {
  const name = cleanName(input.name);
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(schema.ledgerCategory).where(eq(schema.ledgerCategory.id, input.id));
    if (!existing) throw new CategoryNotFoundError();
    await checkPlacement(tx, { id: input.id, name, parentId: input.parentId });
    const [updated] = await tx.update(schema.ledgerCategory).set({ name, parentId: input.parentId }).where(eq(schema.ledgerCategory.id, input.id)).returning();
    return updated;
  });
}

/** Deletes a category. Rows using it move to `moveToCategoryId` first; without one, a category in use is refused. */
export async function deleteCategory(db: Db, input: { id: string; moveToCategoryId: string | null; actorUserId: string }): Promise<void> {
  await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(schema.ledgerCategory).where(eq(schema.ledgerCategory.id, input.id));
    if (!existing) throw new CategoryNotFoundError();
    const used = await tx.select({ voucherRowId: schema.ledgerAssignment.voucherRowId }).from(schema.ledgerAssignment).where(eq(schema.ledgerAssignment.categoryId, input.id));
    if (used.length > 0) {
      if (!input.moveToCategoryId || input.moveToCategoryId === input.id) throw new CategoryInUseError(used.length);
      const [target] = await tx.select({ id: schema.ledgerCategory.id }).from(schema.ledgerCategory).where(eq(schema.ledgerCategory.id, input.moveToCategoryId));
      if (!target) throw new CategoryNotFoundError();
      await applyChanges(tx, used.map((u) => ({ voucherRowId: u.voucherRowId, from: input.id, to: input.moveToCategoryId })), input.actorUserId);
    }
    await tx.delete(schema.ledgerCategory).where(eq(schema.ledgerCategory.id, input.id));
  });
}
