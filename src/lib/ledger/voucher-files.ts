import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { schema, type Db } from '@/db';
import type { FxVoucherFile } from '@/db/schema';
import { createFortnoxClient, type FortnoxClient, type FxFileRef } from '@/lib/fortnox/client';
import { getValidAccessToken } from '@/lib/fortnox/connection-service';
import { getImageStorage, type ImageStorage } from '@/lib/images/storage';
import { safeContentType } from './receipt-types';

/**
 * A voucher's receipts (spec §7.2): asked from Fortnox the first time the voucher is opened, then
 * copied to object storage under fortnox-files/ so later views don't download them again.
 */
export type VoucherFilesDeps = { client: FortnoxClient; storage: ImageStorage; accessToken: () => Promise<string> };

export const NOT_CONNECTED = 'Fortnox isn’t connected, so receipts can’t be fetched.';

export function defaultVoucherFilesDeps(db: Db): VoucherFilesDeps {
  const client = createFortnoxClient();
  return { client, storage: getImageStorage(), accessToken: () => getValidAccessToken(db, client) };
}

export function safeFileName(name: string): string {
  return name.replace(/[^\w.-]+/g, '_').slice(0, 200) || 'file';
}

function storedFiles(db: Db, voucherId: string): Promise<FxVoucherFile[]> {
  return db.select().from(schema.fxVoucherFile).where(eq(schema.fxVoucherFile.voucherId, voucherId)).orderBy(asc(schema.fxVoucherFile.fetchedAt), asc(schema.fxVoucherFile.fortnoxFileId));
}

export async function getVoucherFile(db: Db, id: string): Promise<FxVoucherFile | null> {
  const [file] = await db.select().from(schema.fxVoucherFile).where(eq(schema.fxVoucherFile.id, id));
  return file ?? null;
}

export async function ensureVoucherFiles(db: Db, deps: VoucherFilesDeps, voucherId: string, opts: { force?: boolean } = {}): Promise<{ files: FxVoucherFile[]; error: string | null }> {
  const [voucher] = await db.select().from(schema.fxVoucher).where(eq(schema.fxVoucher.id, voucherId));
  if (!voucher) return { files: [], error: null };
  if (voucher.filesCheckedAt && !opts.force) return { files: await storedFiles(db, voucherId), error: null };

  let token: string;
  try {
    token = await deps.accessToken();
  } catch {
    return { files: await storedFiles(db, voucherId), error: NOT_CONNECTED };
  }
  try {
    const refs: { ref: FxFileRef; origin: FxVoucherFile['origin'] }[] = (await deps.client.listVoucherFiles(token, voucher))
      .map((ref) => ({ ref, origin: 'voucher' }));
    let invoice: string | null = null;
    if (voucher.referenceType === 'SUPPLIERINVOICE') invoice = voucher.referenceNumber;
    else if (voucher.referenceType === 'SUPPLIERPAYMENT' && voucher.referenceNumber) invoice = await deps.client.getSupplierPaymentInvoiceNumber(token, voucher.referenceNumber);
    if (invoice) refs.push(...(await deps.client.listSupplierInvoiceFiles(token, invoice)).map((ref) => ({ ref, origin: 'supplier_invoice' as const })));

    const have = new Set((await storedFiles(db, voucherId)).map((f) => f.fortnoxFileId));
    for (const { ref, origin } of refs) {
      if (have.has(ref.fileId)) continue;
      have.add(ref.fileId);
      const downloaded = await deps.client.downloadFile(token, ref.fileId);
      const data = downloaded.data;
      const contentType = safeContentType(downloaded.contentType);
      const storageKey = `fortnox-files/${voucherId}/${safeFileName(ref.fileId)}`;
      await deps.storage.put(storageKey, data, contentType);
      await db.insert(schema.fxVoucherFile).values({
        id: randomUUID(), voucherId, fortnoxFileId: ref.fileId, origin, fileName: safeFileName(ref.name), contentType, sizeBytes: data.length, storageKey,
      }).onConflictDoNothing();
    }
    await db.update(schema.fxVoucher).set({ filesCheckedAt: new Date() }).where(eq(schema.fxVoucher.id, voucherId));
    return { files: await storedFiles(db, voucherId), error: null };
  } catch (error) {
    console.error('[ledger] fetching voucher files failed', voucherId, error);
    return { files: await storedFiles(db, voucherId), error: 'Couldn’t fetch the receipts from Fortnox just now. Try “Check Fortnox again” later.' };
  }
}
