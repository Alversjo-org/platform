import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, schema, type Db } from '@/db';
import type { FortnoxClient, FxFileRef } from '@/lib/fortnox/client';
import { LocalImageStorage } from '@/lib/images/storage';
import { seedLedger } from './test-fixtures';
import { ensureVoucherFiles, getVoucherFile, type VoucherFilesDeps } from './voucher-files';

describe('voucher files', () => {
  let db: Db;
  let storage: LocalImageStorage;
  let calls: string[];
  let voucherFiles: FxFileRef[];
  let invoiceFiles: FxFileRef[];
  let fail: boolean;

  const client = {
    listVoucherFiles: async () => { calls.push('list'); if (fail) throw new Error('boom'); return voucherFiles; },
    listSupplierInvoiceFiles: async (_t: string, n: string) => { calls.push(`invoice:${n}`); return invoiceFiles; },
    getSupplierPaymentInvoiceNumber: async () => { calls.push('payment'); return '17'; },
    downloadFile: async (_t: string, id: string) => { calls.push(`get:${id}`); return { data: Buffer.from(`%PDF-${id}`), contentType: 'application/pdf' }; },
  } as unknown as FortnoxClient;
  const deps = (): VoucherFilesDeps => ({ client, storage, accessToken: async () => 'tok' });

  beforeEach(async () => {
    db = await createDb('pglite://memory');
    await seedLedger(db);
    storage = new LocalImageStorage(await mkdtemp(path.join(tmpdir(), 'ledger-files-')));
    calls = [];
    voucherFiles = [{ fileId: 'f1', name: 'kvitto 1.pdf' }, { fileId: 'f2', name: 'kvitto/2.pdf' }];
    invoiceFiles = [];
    fail = false;
  });

  const checkedAt = async (id: string) => (await db.select().from(schema.fxVoucher).where(eq(schema.fxVoucher.id, id)))[0].filesCheckedAt;

  it('downloads and stores files on first view, then reads only the database', async () => {
    const first = await ensureVoucherFiles(db, deps(), 'A2');
    expect(first.error).toBeNull();
    expect(first.files.map((f) => [f.fortnoxFileId, f.fileName, f.origin, f.storageKey, f.sizeBytes])).toEqual([
      ['f1', 'kvitto_1.pdf', 'voucher', 'fortnox-files/A2/f1', 7], ['f2', 'kvitto_2.pdf', 'voucher', 'fortnox-files/A2/f2', 7],
    ]);
    expect((await storage.get('fortnox-files/A2/f1'))!.buffer.toString()).toBe('%PDF-f1');
    expect(await checkedAt('A2')).not.toBeNull();
    calls = [];
    expect((await ensureVoucherFiles(db, deps(), 'A2')).files).toHaveLength(2);
    expect(calls).toEqual([]);
  });

  it('checks again on request and downloads only new files', async () => {
    await ensureVoucherFiles(db, deps(), 'A2');
    voucherFiles.push({ fileId: 'f3', name: 'c.pdf' });
    calls = [];
    expect((await ensureVoucherFiles(db, deps(), 'A2', { force: true })).files).toHaveLength(3);
    expect(calls).toEqual(['list', 'get:f3']);
  });

  it('also stores the supplier invoice’s files', async () => {
    await db.update(schema.fxVoucher).set({ referenceType: 'SUPPLIERINVOICE', referenceNumber: '17' }).where(eq(schema.fxVoucher.id, 'A2'));
    invoiceFiles = [{ fileId: 'f9', name: 'faktura.pdf' }];
    const res = await ensureVoucherFiles(db, deps(), 'A2');
    expect(res.files.map((f) => [f.fortnoxFileId, f.origin])).toEqual([['f1', 'voucher'], ['f2', 'voucher'], ['f9', 'supplier_invoice']]);
    expect(calls).toContain('invoice:17');
  });

  it('follows a supplier payment to its invoice', async () => {
    await db.update(schema.fxVoucher).set({ referenceType: 'SUPPLIERPAYMENT', referenceNumber: '5' }).where(eq(schema.fxVoucher.id, 'A2'));
    await ensureVoucherFiles(db, deps(), 'A2');
    expect(calls).toEqual(expect.arrayContaining(['payment', 'invoice:17']));
  });

  it('keeps what it has and stays unchecked when Fortnox fails', async () => {
    await ensureVoucherFiles(db, deps(), 'A2');
    await db.update(schema.fxVoucher).set({ filesCheckedAt: null }).where(eq(schema.fxVoucher.id, 'A2'));
    fail = true;
    const res = await ensureVoucherFiles(db, deps(), 'A2');
    expect(res.error).toMatch(/Fortnox/);
    expect(res.files).toHaveLength(2);
    expect(await checkedAt('A2')).toBeNull();
  });

  it('says Fortnox is not connected when there is no access token', async () => {
    const res = await ensureVoucherFiles(db, { ...deps(), accessToken: async () => { throw new Error('No Fortnox connection'); } }, 'A2');
    expect(res.error).toBe('Fortnox isn’t connected, so receipts can’t be fetched.');
  });

  it('stores a file of an unsafe type as a plain download', async () => {
    const html = { ...client, downloadFile: async () => ({ data: Buffer.from('<script>alert(1)</script>'), contentType: 'text/html' }) } as unknown as FortnoxClient;
    voucherFiles = [{ fileId: 'f1', name: 'x.html' }];
    const { files } = await ensureVoucherFiles(db, { ...deps(), client: html }, 'A2');
    expect(files[0].contentType).toBe('application/octet-stream');
  });

  it('finds a stored file by id', async () => {
    const { files } = await ensureVoucherFiles(db, deps(), 'A2');
    expect((await getVoucherFile(db, files[0].id))?.fortnoxFileId).toBe('f1');
    expect(await getVoucherFile(db, 'nope')).toBeNull();
  });
});
