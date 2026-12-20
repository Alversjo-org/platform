import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { AppShell } from '@/components/app-shell';
import { CategoryPicker } from '@/components/ledger/category-picker';
import { LedgerHeader, fieldLabel } from '@/components/ledger/ledger-header';
import { ChangedBadge, StateBadge } from '@/components/ledger/state-badge';
import { VoucherFilesPanel } from '@/components/ledger/voucher-files';
import { Button } from '@/components/ui/button';
import { UnderConstruction } from '@/components/under-construction';
import { getDb } from '@/db';
import { listCategoryTree } from '@/lib/ledger/categories';
import { getVoucherDetail } from '@/lib/ledger/explorer';
import { categoryOptions, kr } from '@/lib/ledger/format';
import { requireFinanceViewer } from '@/lib/session';
import { cn } from 'cn';
import { assignRowAction, assignVoucherAction, createCategoryAction } from '../actions';

export const dynamic = 'force-dynamic';

const when = (d: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Stockholm' }).format(d);
const rowCols = 'md:grid md:grid-cols-[40px_minmax(0,1.4fr)_110px_110px_minmax(0,1fr)_minmax(0,1fr)_220px] md:items-center md:gap-3';

export default async function VoucherPage({ params, searchParams }: { params: Promise<{ voucherId: string }>; searchParams: Promise<{ error?: string }> }) {
  const { user, ready } = await requireFinanceViewer();
  if (!ready) return <UnderConstruction user={user} title="Explorer" />;
  const { voucherId } = await params;
  const { error } = await searchParams;
  const db = await getDb();
  const detail = await getVoucherDetail(db, voucherId);
  if (!detail) notFound();
  const { voucher: v, rows } = detail;
  const categories = categoryOptions(await listCategoryTree(db));
  const back = `/ledger/explorer/${v.id}`;
  const hasPnl = rows.some((r) => r.pnl);
  const mappedElsewhere = rows.some((r) => r.pnl && r.categoryId);
  const changed = rows.some((r) => r.removed && r.categoryId);

  return (
    <AppShell user={user}>
      <LedgerHeader title={`${v.series} ${v.number}`} subtitle={`${v.date} · ${v.description || 'No description'} · financial year ${detail.yearLabel}`} active="/ledger/explorer" error={error}>
        <div className="flex gap-2 md:mt-3">
          <Button variant="outline" nativeButton={false} render={<Link href={`/ledger/explorer?year=${v.year}`} />}>All vouchers</Button>
          {detail.prevId && <Button variant="outline" nativeButton={false} aria-label="Previous voucher" render={<Link href={`/ledger/explorer/${detail.prevId}`} />}>‹</Button>}
          {detail.nextId && <Button variant="outline" nativeButton={false} aria-label="Next voucher" render={<Link href={`/ledger/explorer/${detail.nextId}`} />}>›</Button>}
        </div>
      </LedgerHeader>

      <div className="mt-6 grid gap-6 md:px-10 lg:grid-cols-[1fr_340px] lg:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          <section className="glass flex flex-col gap-3 rounded-[32px] p-5">
            <div className="flex flex-wrap items-center gap-2"><StateBadge state={detail.state} />{changed && <ChangedBadge />}</div>
            {hasPnl ? (
              <form action={assignVoucherAction} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <input type="hidden" name="voucherId" value={v.id} />
                <input type="hidden" name="back" value={back} />
                <label className="flex min-w-0 flex-1 flex-col gap-1"><span className={fieldLabel}>Category for the whole voucher</span>
                  <CategoryPicker categories={categories} name="categoryId" onCreate={createCategoryAction} label="Category for the whole voucher" /></label>
                {mappedElsewhere && <label className="flex items-center gap-2 text-[14px] sm:pb-3"><input type="checkbox" name="overwrite" value="1" className="size-5" /> Also replace rows already mapped</label>}
                <Button type="submit">Set category</Button>
              </form>
            ) : <p className="text-[15px] text-ink-soft">This voucher only moves money between balance accounts, so there is nothing to categorise.</p>}
          </section>

          <section className="glass flex flex-col rounded-[32px] p-2 md:p-4">
            <div className={cn(rowCols, 'hidden px-3 pb-2 text-xs font-semibold tracking-[0.08em] text-ink-soft uppercase')}>
              <span>#</span><span>Account</span><span className="text-right">Debit</span><span className="text-right">Credit</span><span>Cost centre</span><span>Text</span><span>Category</span>
            </div>
            <ul className="flex flex-col">
              {rows.map((r) => (
                <li key={r.id} className={cn(rowCols, 'flex flex-col gap-1 rounded-[20px] px-3 py-3', r.removed && 'line-through opacity-60')}>
                  <span className="text-[14px] text-ink-soft tabular">{r.rowIndex + 1}</span>
                  <span className="min-w-0 text-[15px]"><strong className="tabular">{r.account}</strong> {r.accountName}</span>
                  <span className="text-[15px] tabular md:text-right">{r.debitSek ? <><span className="text-ink-soft md:hidden">Debit </span>{kr(r.debitSek)}</> : ''}</span>
                  <span className="text-[15px] tabular md:text-right">{r.creditSek ? <><span className="text-ink-soft md:hidden">Credit </span>{kr(r.creditSek)}</> : ''}</span>
                  <span className="min-w-0 text-[14px] text-ink-soft">
                    {[r.costCentreCode && `${r.costCentreCode} ${r.costCentreName ?? ''}`, r.fxProjectCode && `Project ${r.fxProjectCode} ${r.fxProjectName ?? ''}`].filter(Boolean).join(' · ')}
                  </span>
                  <span className="min-w-0 text-[14px] text-ink-soft">{r.transactionInfo}</span>
                  <span className="no-underline">
                    {r.pnl ? (
                      <form action={assignRowAction}>
                        <input type="hidden" name="voucherRowId" value={r.id} />
                        <input type="hidden" name="back" value={back} />
                        <CategoryPicker categories={categories} name="categoryId" defaultValue={r.categoryId} allowClear submitOnChange onCreate={createCategoryAction} label={`Category for row ${r.rowIndex + 1}`} />
                      </form>
                    ) : <span className="text-ink-soft">—</span>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <aside className="flex flex-col gap-6">
          <section className="glass flex flex-col gap-3 rounded-[32px] p-5">
            <h2 className="font-serif text-[24px] font-bold">Receipts</h2>
            <Suspense fallback={<p className="text-[15px] text-ink-soft">Asking Fortnox for this voucher’s files…</p>}>
              <VoucherFilesPanel voucherId={v.id} back={back} />
            </Suspense>
          </section>
          <section className="glass flex flex-col gap-2 rounded-[32px] p-5 text-[15px]">
            <h2 className="font-serif text-[24px] font-bold">Details</h2>
            {v.referenceType && <p><span className={fieldLabel}>Reference</span><br />{v.referenceType} {v.referenceNumber}</p>}
            {v.comments && <p><span className={fieldLabel}>Comments</span><br />{v.comments}</p>}
            <p><span className={fieldLabel}>Synced</span><br />{when(v.syncedAt)}</p>
          </section>
        </aside>
      </div>
    </AppShell>
  );
}
