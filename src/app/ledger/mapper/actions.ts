'use server';

import { getDb } from '@/db';
import { bulkAssign } from '@/lib/ledger/assignments';
import { createCategory, deleteCategory, updateCategory } from '@/lib/ledger/categories';
import { requireTreasurer } from '@/lib/session';
import { runAndReturn, str } from '../run-action';

export async function bulkAssignAction(formData: FormData): Promise<void> {
  const user = await requireTreasurer();
  const voucherIds = [...new Set(formData.getAll('voucherId').map(String).filter(Boolean))];
  const categoryId = str(formData, 'categoryId');
  await runAndReturn(formData, async () => {
    if (!categoryId) throw new Error('Choose a category first.');
    if (voucherIds.length === 0) throw new Error('Tick at least one voucher.');
    await bulkAssign(await getDb(), { voucherIds, categoryId, actorUserId: user.id });
  });
}

export async function saveCategoryAction(formData: FormData): Promise<void> {
  const user = await requireTreasurer();
  const id = str(formData, 'id');
  const input = { name: str(formData, 'name'), parentId: str(formData, 'parentId') || null };
  await runAndReturn(formData, async () => {
    const db = await getDb();
    if (id) await updateCategory(db, { id, ...input });
    else await createCategory(db, { ...input, actorUserId: user.id });
  });
}

export async function deleteCategoryAction(formData: FormData): Promise<void> {
  const user = await requireTreasurer();
  await runAndReturn(formData, async () => {
    await deleteCategory(await getDb(), { id: str(formData, 'id'), moveToCategoryId: str(formData, 'moveToCategoryId') || null, actorUserId: user.id });
  });
}
