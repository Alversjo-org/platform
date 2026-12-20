'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getDb } from '@/db';
import { assignRow, assignVoucher } from '@/lib/ledger/assignments';
import { CategoryNameTakenError, createCategory, listCategoryTree } from '@/lib/ledger/categories';
import { safeBack, withParam } from '@/lib/ledger/format';
import { defaultVoucherFilesDeps, ensureVoucherFiles } from '@/lib/ledger/voucher-files';
import { requireTreasurer } from '@/lib/session';

const str = (formData: FormData, key: string) => String(formData.get(key) ?? '').trim();

async function run(formData: FormData, work: () => Promise<unknown>): Promise<never> {
  const back = safeBack(formData.get('back'));
  try {
    await work();
  } catch (e) {
    redirect(withParam(back, 'error', e instanceof Error ? e.message : 'Something went wrong.'));
  }
  revalidatePath('/ledger', 'layout');
  redirect(back);
}

export async function assignVoucherAction(formData: FormData): Promise<void> {
  const user = await requireTreasurer();
  const categoryId = str(formData, 'categoryId');
  await run(formData, async () => {
    if (!categoryId) throw new Error('Choose a category first.');
    await assignVoucher(await getDb(), { voucherId: str(formData, 'voucherId'), categoryId, actorUserId: user.id, onlyUnmapped: formData.get('overwrite') !== '1' });
  });
}

export async function assignRowAction(formData: FormData): Promise<void> {
  const user = await requireTreasurer();
  await run(formData, async () => {
    await assignRow(await getDb(), { voucherRowId: str(formData, 'voucherRowId'), categoryId: str(formData, 'categoryId') || null, actorUserId: user.id });
  });
}

/** For the category picker's "Create …": a new top-level category, or the existing one with that name. */
export async function createCategoryAction(name: string): Promise<{ id: string; name: string }> {
  const user = await requireTreasurer();
  const db = await getDb();
  try {
    const created = await createCategory(db, { name, parentId: null, actorUserId: user.id });
    revalidatePath('/ledger', 'layout');
    return { id: created.id, name: created.name };
  } catch (e) {
    if (!(e instanceof CategoryNameTakenError)) throw e;
    const existing = (await listCategoryTree(db)).find((c) => c.depth === 0 && c.name.toLowerCase() === name.trim().replace(/\s+/g, ' ').toLowerCase())!;
    return { id: existing.id, name: existing.name };
  }
}

export async function recheckFilesAction(formData: FormData): Promise<void> {
  await requireTreasurer();
  const db = await getDb();
  const voucherId = str(formData, 'voucherId');
  await ensureVoucherFiles(db, defaultVoucherFilesDeps(db), voucherId, { force: true });
  revalidatePath(`/ledger/explorer/${voucherId}`);
  redirect(safeBack(formData.get('back')));
}
