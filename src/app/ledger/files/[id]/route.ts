import { getDb } from '@/db';
import { getImageStorage } from '@/lib/images/storage';
import { RECEIPT_TYPES } from '@/lib/ledger/receipt-types';
import { getVoucherFile } from '@/lib/ledger/voucher-files';
import { getSessionUser, isTreasurer } from '@/lib/session';

/** A receipt copied from Fortnox, for treasurers and admins only. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const user = await getSessionUser();
  if (!user) return new Response('Unauthorized', { status: 401 });
  if (!isTreasurer(user)) return new Response('Not found', { status: 404 });
  const { id } = await params;
  const file = await getVoucherFile(await getDb(), id);
  const stored = file ? await getImageStorage().get(file.storageKey) : null;
  if (!file || !stored) return new Response('Not found', { status: 404 });
  // Local storage always reports image/webp, so the type comes from the database. Files come from
  // outside (supplier invoices), so only receipt types are shown inline, and nothing may run script.
  const inline = RECEIPT_TYPES.includes(file.contentType);
  return new Response(new Uint8Array(stored.buffer), {
    headers: {
      'Content-Type': inline ? file.contentType : 'application/octet-stream',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${file.fileName.replace(/[^\w.-]+/g, '_')}"`,
      'Content-Security-Policy': "sandbox; default-src 'none'",
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
