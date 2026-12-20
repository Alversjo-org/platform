import { Button } from '@/components/ui/button';
import { recheckFilesAction } from '@/app/ledger/explorer/actions';
import { getDb } from '@/db';
import { defaultVoucherFilesDeps, ensureVoucherFiles } from '@/lib/ledger/voucher-files';
import { FileGallery } from './file-gallery';

/** The voucher's receipts. The first view asks Fortnox; later views read the stored copies. */
export async function VoucherFilesPanel({ voucherId, back }: { voucherId: string; back: string }) {
  const db = await getDb();
  const { files, error } = await ensureVoucherFiles(db, defaultVoucherFilesDeps(db), voucherId);
  return (
    <div className="flex flex-col gap-3">
      {files.length > 0
        ? <FileGallery files={files.map((f) => ({ id: f.id, fileName: f.fileName, contentType: f.contentType, origin: f.origin }))} />
        : !error && <p className="text-[15px] text-ink-soft">No receipts are attached to this voucher in Fortnox.</p>}
      {error && <p role="alert" className="text-[15px] text-[#6e1f17]">{error}</p>}
      <form action={recheckFilesAction}>
        <input type="hidden" name="voucherId" value={voucherId} />
        <input type="hidden" name="back" value={back} />
        <Button type="submit" variant="outline" size="sm">Check Fortnox again</Button>
      </form>
    </div>
  );
}
