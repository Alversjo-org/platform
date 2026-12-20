import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import {
  CategoryInUseError, CategoryNameTakenError, CategoryNotFoundError, CategoryTooDeepError,
  createCategory, deleteCategory, listCategoryTree, updateCategory,
} from './categories';
import { assign, seedLedger, USER_ID } from './test-fixtures';

describe('ledger categories', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await seedLedger(db);
  });
  const create = (name: string, parentId: string | null = null) => createCategory(db, { name, parentId, actorUserId: USER_ID });

  it('lists parents followed by their children, by name', async () => {
    const energy = await create('Energy');
    await create('Water', energy.id);
    await create('Electricity', energy.id);
    await create('Building');
    expect((await listCategoryTree(db)).map((c) => [c.name, c.depth])).toEqual([['Building', 0], ['Energy', 0], ['Electricity', 1], ['Water', 1]]);
  });

  it('refuses the same name under the same parent, ignoring case', async () => {
    await create('Kök');
    await expect(create('kök')).rejects.toBeInstanceOf(CategoryNameTakenError);
  });

  it('allows the same name under another parent', async () => {
    const a = await create('A');
    await create('Food', a.id);
    await expect(create('Food')).resolves.toMatchObject({ name: 'Food', parentId: null });
  });

  it('rejects an empty name', async () => {
    await expect(create('   ')).rejects.toThrow();
  });

  it('allows only one level of nesting', async () => {
    const a = await create('A');
    const b = await create('B', a.id);
    await expect(create('C', b.id)).rejects.toBeInstanceOf(CategoryTooDeepError);
    const top = await create('Top');
    await expect(updateCategory(db, { id: a.id, name: 'A', parentId: top.id })).rejects.toBeInstanceOf(CategoryTooDeepError);
  });

  it('cannot be its own parent', async () => {
    const a = await create('A');
    await expect(updateCategory(db, { id: a.id, name: 'A', parentId: a.id })).rejects.toBeInstanceOf(CategoryTooDeepError);
  });

  it('renames a category', async () => {
    const a = await create('A');
    expect(await updateCategory(db, { id: a.id, name: ' Alpha ', parentId: null })).toMatchObject({ name: 'Alpha' });
  });

  it('throws for an unknown id', async () => {
    await expect(updateCategory(db, { id: 'nope', name: 'X', parentId: null })).rejects.toBeInstanceOf(CategoryNotFoundError);
  });

  it('refuses to delete a category in use without somewhere to move its rows', async () => {
    const a = await create('A');
    for (const id of ['A2-0', 'B1-0', 'B1-1']) await assign(db, id, a.id);
    const err = await deleteCategory(db, { id: a.id, moveToCategoryId: null, actorUserId: USER_ID }).catch((e) => e);
    expect(err).toBeInstanceOf(CategoryInUseError);
    expect(err.rowCount).toBe(3);
  });

  it('moves rows to another category, logging each, then deletes', async () => {
    const a = await create('A');
    const b = await create('B');
    for (const id of ['A2-0', 'B1-0']) await assign(db, id, a.id);
    await deleteCategory(db, { id: a.id, moveToCategoryId: b.id, actorUserId: USER_ID });
    const rows = await db.select().from(schema.ledgerAssignment);
    expect(rows.map((r) => r.categoryId)).toEqual([b.id, b.id]);
    expect(await db.select().from(schema.ledgerCategory).where(eq(schema.ledgerCategory.id, a.id))).toEqual([]);
    const logs = await db.select().from(schema.decisionLog).where(eq(schema.decisionLog.entity, 'ledger_assignment'));
    expect(logs).toHaveLength(2);
    expect(JSON.parse(logs[0].diff)).toEqual({ from: a.id, to: b.id });
  });

  it('makes children top level when their parent is deleted', async () => {
    const a = await create('A');
    await create('Child', a.id);
    await deleteCategory(db, { id: a.id, moveToCategoryId: null, actorUserId: USER_ID });
    expect((await listCategoryTree(db)).map((c) => [c.name, c.depth])).toEqual([['Child', 0]]);
  });

  it('counts only the given year, without removed rows', async () => {
    const a = await create('A');
    await assign(db, 'A2-0', a.id);
    await assign(db, 'Y2-0', a.id);
    await db.update(schema.fxVoucherRow).set({ removed: true }).where(eq(schema.fxVoucherRow.id, 'B1-0'));
    await assign(db, 'B1-0', a.id);
    const [node] = await listCategoryTree(db, 1);
    expect(node).toMatchObject({ rowCount: 1, costOre: 18400, incomeOre: 0 });
    const [all] = await listCategoryTree(db);
    expect(all.rowCount).toBe(2);
  });
});
