import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import type { BudgetAmount } from '@/db/schema';
import { createProjectGroup, getProjectGroup, listProjectGroups } from '@/lib/project-groups/service';
import {
  approveBudget, BudgetVersionNotEditableError, computeBudgetTotals, deleteBudgetAmount, DraftNotEmptyError,
  getOrCreateDraft, importBudgetCsv, listBudgetAmounts, listVersions, parseFiscalYear, upsertBudgetAmount,
} from './service';

// The local test database's clock has millisecond steps, and reused databases fill freed heap
// slots, so two rows written in the same millisecond can come back in either order. Step the clock.
const nextMs = () => new Promise((r) => setTimeout(r, 2));

async function seedGroup(db: Db, name = 'Infrastructure') {
  return createProjectGroup(db, { name, costCentreCode: null, parentId: null });
}

const SAMPLE = `YEAR,2026
required principal repayments,185600
COSTS,
Financial Costs,
Interest,228000
Operating Costs,
Electricity,50000
Water and Sewage,0
Land activation fund,
2 x microgrant events (October & November),200000
Total Costs,1515126
REVENUE,
Events,
Borderland,2172800
Total Revenue,2686516
RESULT,1171390
tax 20.6%,241306.34
proposed extra bank loan repayment,750000`;

describe('budgets service', () => {
  let db: Db;

  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await db.insert(schema.user).values({ id: 'u1', email: 'u1@example.org' });
  });

  it('creates version 1 as draft when no budget exists for the year', async () => {
    const draft = await getOrCreateDraft(db, 2027);
    expect(draft).toMatchObject({ fiscalYear: 2027, version: 1, status: 'draft' });
  });

  it('returns the existing draft on a second call instead of creating another', async () => {
    const first = await getOrCreateDraft(db, 2027);
    const second = await getOrCreateDraft(db, 2027);
    expect(second.id).toBe(first.id);
  });

  it('upsertBudgetAmount adds a line to the draft, with or without a group', async () => {
    const draft = await getOrCreateDraft(db, 2027);
    const group = await seedGroup(db);
    const grouped = await upsertBudgetAmount(db, { annualBudgetId: draft.id, description: 'Electricity', projectGroupId: group.id, projectId: null, kind: 'cost', month: null, amountSek: 12_000_00, accountFrom: null, accountTo: null });
    const ungrouped = await upsertBudgetAmount(db, { annualBudgetId: draft.id, description: 'Rainy Day Fund', projectGroupId: null, projectId: null, kind: 'allocation', month: null, amountSek: 9_300_84, accountFrom: null, accountTo: null });
    const lines = await listBudgetAmounts(db, draft.id);
    expect(lines).toMatchObject([{ id: grouped.id, description: 'Electricity' }, { id: ungrouped.id, description: 'Rainy Day Fund', projectGroupId: null }]);
  });

  it('upsertBudgetAmount updates an existing line when given an id', async () => {
    const draft = await getOrCreateDraft(db, 2027);
    const group = await seedGroup(db);
    const line = await upsertBudgetAmount(db, { annualBudgetId: draft.id, description: 'Electricity', projectGroupId: group.id, projectId: null, kind: 'cost', month: null, amountSek: 12_000_00, accountFrom: null, accountTo: null });
    const updated = await upsertBudgetAmount(db, { id: line.id, annualBudgetId: draft.id, description: 'Electricity', projectGroupId: group.id, projectId: null, kind: 'cost', month: null, amountSek: 15_000_00, accountFrom: null, accountTo: null });
    expect(updated.id).toBe(line.id);
    expect(await listBudgetAmounts(db, draft.id)).toMatchObject([{ id: line.id, amountSek: 15_000_00 }]);
  });

  it('keeps a stable list order when an earlier line is edited, instead of letting it jump to the end', async () => {
    const draft = await getOrCreateDraft(db, 2027);
    const first = await upsertBudgetAmount(db, { annualBudgetId: draft.id, description: 'First', projectGroupId: null, projectId: null, kind: 'cost', month: null, amountSek: 1, accountFrom: null, accountTo: null });
    await nextMs();
    const second = await upsertBudgetAmount(db, { annualBudgetId: draft.id, description: 'Second', projectGroupId: null, projectId: null, kind: 'cost', month: null, amountSek: 2, accountFrom: null, accountTo: null });
    await upsertBudgetAmount(db, { id: first.id, annualBudgetId: draft.id, description: 'First (edited)', projectGroupId: null, projectId: null, kind: 'cost', month: null, amountSek: 99, accountFrom: null, accountTo: null });
    const lines = await listBudgetAmounts(db, draft.id);
    expect(lines.map((l) => l.id)).toEqual([first.id, second.id]);
  });

  it('rejects updating a line by passing a different annualBudgetId, instead of reassigning it out from under its real version', async () => {
    const group = await seedGroup(db);
    const v1 = await getOrCreateDraft(db, 2027);
    const line = await upsertBudgetAmount(db, { annualBudgetId: v1.id, description: 'Electricity', projectGroupId: group.id, projectId: null, kind: 'cost', month: null, amountSek: 10_000_00, accountFrom: null, accountTo: null });
    await approveBudget(db, { annualBudgetId: v1.id, actorUserId: 'u1' });
    const v2 = await getOrCreateDraft(db, 2027);
    await expect(upsertBudgetAmount(db, { id: line.id, annualBudgetId: v2.id, description: 'Tampered', projectGroupId: group.id, projectId: null, kind: 'cost', month: null, amountSek: 1, accountFrom: null, accountTo: null }))
      .rejects.toThrow();
    // The approved v1's line must be untouched — "a version is immutable once approved".
    expect(await listBudgetAmounts(db, v1.id)).toMatchObject([{ id: line.id, description: 'Electricity', amountSek: 10_000_00 }]);
  });

  it('rejects updating a line id that does not exist', async () => {
    const draft = await getOrCreateDraft(db, 2027);
    await expect(upsertBudgetAmount(db, { id: 'nope', annualBudgetId: draft.id, description: 'X', projectGroupId: null, projectId: null, kind: 'cost', month: null, amountSek: 1, accountFrom: null, accountTo: null }))
      .rejects.toThrow();
  });

  it('deleteBudgetAmount removes a line from the draft', async () => {
    const draft = await getOrCreateDraft(db, 2027);
    const line = await upsertBudgetAmount(db, { annualBudgetId: draft.id, description: 'X', projectGroupId: null, projectId: null, kind: 'cost', month: null, amountSek: 1, accountFrom: null, accountTo: null });
    await deleteBudgetAmount(db, line.id);
    expect(await listBudgetAmounts(db, draft.id)).toEqual([]);
  });

  it('copying forward carries every group\'s line, not just the one being revised, through several revisions', async () => {
    const infra = await seedGroup(db, 'Infrastructure');
    const kitchen = await seedGroup(db, 'Kitchen');

    const v1 = await getOrCreateDraft(db, 2027);
    await upsertBudgetAmount(db, { annualBudgetId: v1.id, description: 'Electricity', projectGroupId: infra.id, projectId: null, kind: 'cost', month: null, amountSek: 10_000_00, accountFrom: null, accountTo: null });
    await upsertBudgetAmount(db, { annualBudgetId: v1.id, description: 'Groceries', projectGroupId: kitchen.id, projectId: null, kind: 'cost', month: null, amountSek: 5_000_00, accountFrom: null, accountTo: null });
    await approveBudget(db, { annualBudgetId: v1.id, actorUserId: 'u1' });

    // Revise: only Infrastructure's line changes. Kitchen's must still survive the copy-forward.
    const v2 = await getOrCreateDraft(db, 2027);
    expect(v2.id).not.toBe(v1.id);
    expect(v2).toMatchObject({ version: 2, status: 'draft' });
    const v2Lines = await listBudgetAmounts(db, v2.id);
    expect(v2Lines).toHaveLength(2);
    const v2Infra = v2Lines.find((l) => l.projectGroupId === infra.id)!;
    expect(v2Lines.find((l) => l.projectGroupId === kitchen.id)).toMatchObject({ amountSek: 5_000_00 });
    await upsertBudgetAmount(db, { id: v2Infra.id, annualBudgetId: v2.id, description: 'Electricity', projectGroupId: infra.id, projectId: null, kind: 'cost', month: null, amountSek: 12_000_00, accountFrom: null, accountTo: null });
    await approveBudget(db, { annualBudgetId: v2.id, actorUserId: 'u1' });

    // Revise again: a second copy-forward must carry v2's edited Infrastructure amount AND
    // the still-untouched Kitchen line, and approving it must supersede only v2 — v1 must stay
    // superseded (not reset) and still be queryable, not dropped from listVersions.
    const v3 = await getOrCreateDraft(db, 2027);
    const v3Lines = await listBudgetAmounts(db, v3.id);
    expect(v3Lines).toHaveLength(2);
    expect(v3Lines.find((l) => l.projectGroupId === infra.id)).toMatchObject({ amountSek: 12_000_00 });
    expect(v3Lines.find((l) => l.projectGroupId === kitchen.id)).toMatchObject({ amountSek: 5_000_00 });
    await approveBudget(db, { annualBudgetId: v3.id, actorUserId: 'u1' });

    const versions = await listVersions(db, 2027);
    expect(versions).toHaveLength(3);
    expect(versions.find((v) => v.id === v1.id)?.status).toBe('superseded');
    expect(versions.find((v) => v.id === v2.id)?.status).toBe('superseded');
    expect(versions.find((v) => v.id === v3.id)?.status).toBe('approved');
  });

  it('rejects editing a version that is not the current draft', async () => {
    const group = await seedGroup(db);
    const v1 = await getOrCreateDraft(db, 2027);
    await approveBudget(db, { annualBudgetId: v1.id, actorUserId: 'u1' });
    await expect(upsertBudgetAmount(db, { annualBudgetId: v1.id, description: 'X', projectGroupId: group.id, projectId: null, kind: 'cost', month: null, amountSek: 1, accountFrom: null, accountTo: null }))
      .rejects.toBeInstanceOf(BudgetVersionNotEditableError);
  });

  it('rejects deleting a line from a version that is not the current draft', async () => {
    const v1 = await getOrCreateDraft(db, 2027);
    const line = await upsertBudgetAmount(db, { annualBudgetId: v1.id, description: 'X', projectGroupId: null, projectId: null, kind: 'cost', month: null, amountSek: 1, accountFrom: null, accountTo: null });
    await approveBudget(db, { annualBudgetId: v1.id, actorUserId: 'u1' });
    await expect(deleteBudgetAmount(db, line.id)).rejects.toBeInstanceOf(BudgetVersionNotEditableError);
  });

  it('imports cost, income and allocation lines into a fresh draft, creating groups as needed', async () => {
    const result = await importBudgetCsv(db, SAMPLE);
    expect(result.annualBudget).toMatchObject({ fiscalYear: 2026, version: 1, status: 'draft' });
    expect(result.linesImported).toBeGreaterThan(0);
    expect(result.groupsCreated).toBeGreaterThan(0);
    expect(result.skippedTotalLabels).toEqual(['Total Costs', 'Total Revenue']);

    const lines = await listBudgetAmounts(db, result.annualBudget.id);
    const electricity = lines.find((l) => l.description === 'Electricity');
    expect(electricity).toMatchObject({ kind: 'cost', amountSek: 50_000_00 });
    const group = await getProjectGroup(db, electricity!.projectGroupId!);
    expect(group?.name).toBe('Operating Costs');

    const allocationLine = lines.find((l) => l.description === 'required principal repayments');
    expect(allocationLine).toMatchObject({ kind: 'allocation', projectGroupId: null });
  });

  it('reuses an existing group by name instead of creating a duplicate', async () => {
    await createProjectGroup(db, { name: 'Operating Costs', costCentreCode: null, parentId: null });
    const result = await importBudgetCsv(db, SAMPLE);
    const lines = await listBudgetAmounts(db, result.annualBudget.id);
    const electricity = lines.find((l) => l.description === 'Electricity')!;
    const groups = await listProjectGroups(db);
    expect(groups.filter((g) => g.name === 'Operating Costs')).toHaveLength(1);
    expect(electricity.projectGroupId).toBe(groups.find((g) => g.name === 'Operating Costs')!.id);
  });

  it('rejects importing into a draft that already has lines', async () => {
    await importBudgetCsv(db, SAMPLE);
    await expect(importBudgetCsv(db, SAMPLE)).rejects.toBeInstanceOf(DraftNotEmptyError);
  });

  it('does not leave an orphan draft behind when importing into a year that already has an approved budget', async () => {
    const group = await seedGroup(db);
    const v1 = await getOrCreateDraft(db, 2026); // SAMPLE's fiscal year
    await upsertBudgetAmount(db, { annualBudgetId: v1.id, description: 'Existing', projectGroupId: group.id, projectId: null, kind: 'cost', month: null, amountSek: 500, accountFrom: null, accountTo: null });
    await approveBudget(db, { annualBudgetId: v1.id, actorUserId: 'u1' });

    // getOrCreateDraft would start a v2 draft (copying v1's line forward) before the
    // not-empty check fires — that side effect must not survive the rejected import.
    await expect(importBudgetCsv(db, SAMPLE)).rejects.toBeInstanceOf(DraftNotEmptyError);

    const versions = await listVersions(db, 2026);
    expect(versions).toHaveLength(1);
    expect(versions[0].id).toBe(v1.id);
  });
});

describe('computeBudgetTotals', () => {
  it('sums cost and income separately and excludes allocation lines from the result', () => {
    const totals = computeBudgetTotals([
      { kind: 'cost', amountSek: 1_000_00 } as BudgetAmount,
      { kind: 'cost', amountSek: 500_00 } as BudgetAmount,
      { kind: 'income', amountSek: 2_000_00 } as BudgetAmount,
      { kind: 'allocation', amountSek: 300_00 } as BudgetAmount,
    ]);
    expect(totals).toEqual({ totalCostSek: 1_500_00, totalIncomeSek: 2_000_00, totalAllocationSek: 300_00, resultSek: 500_00 });
  });
});

describe('parseFiscalYear', () => {
  it('accepts a valid year string', () => {
    expect(parseFiscalYear('2027')).toBe(2027);
  });

  it('falls back to the current calendar year for a non-numeric value', () => {
    expect(parseFiscalYear('abc')).toBe(new Date().getFullYear());
  });

  it('falls back to the current calendar year for an out-of-range value', () => {
    expect(parseFiscalYear('99999')).toBe(new Date().getFullYear());
  });

  it('falls back to the current calendar year when undefined', () => {
    expect(parseFiscalYear(undefined)).toBe(new Date().getFullYear());
  });
});
