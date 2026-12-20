import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { ExplorerFiltersForm } from '@/components/ledger/explorer-filters';
import { LedgerHeader } from '@/components/ledger/ledger-header';
import { NoLedgerData } from '@/components/ledger/no-data';
import { ChangedBadge, StateBadge } from '@/components/ledger/state-badge';
import { UnderConstruction } from '@/components/under-construction';
import { getDb } from '@/db';
import { listCategoryTree } from '@/lib/ledger/categories';
import { explorerHref, filterOptions, listFinancialYears, listVouchers, parseExplorerFilters, type ExplorerSort } from '@/lib/ledger/explorer';
import { categoryOptions, kr } from '@/lib/ledger/format';
import { requireFinanceViewer } from '@/lib/session';
import { cn } from 'cn';

export const dynamic = 'force-dynamic';

const cols = 'md:grid md:grid-cols-[100px_64px_minmax(0,1fr)_150px_120px_190px] md:items-center md:gap-3';

export default async function ExplorerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ready } = await requireFinanceViewer();
  if (!ready) return <UnderConstruction user={user} title="Explorer" />;
  const db = await getDb();
  const sp = await searchParams;
  const error = typeof sp.error === 'string' ? sp.error : undefined;
  const years = await listFinancialYears(db);
  const header = <LedgerHeader title="Explorer" subtitle="Every voucher synced from Fortnox. Open one to see its rows and receipts." active="/ledger/explorer" error={error} />;
  if (years.length === 0) return <AppShell user={user}>{header}<NoLedgerData /></AppShell>;

  const f = parseExplorerFilters(sp, years[0].fortnoxId);
  const [result, options, tree] = await Promise.all([listVouchers(db, f), filterOptions(db, f.year), listCategoryTree(db)]);
  const categories = categoryOptions(tree);
  const labelOf = new Map(categories.map((c) => [c.id, c.label]));
  const sortLink = (sort: ExplorerSort, text: string) => {
    const activeSort = f.sort === sort;
    const dir = activeSort && f.dir === 'desc' ? 'asc' : 'desc';
    return <Link href={explorerHref(f, { sort, dir })} className={cn('underline-offset-4 hover:underline', activeSort && 'text-ink')}>{text}{activeSort ? (f.dir === 'desc' ? ' ↓' : ' ↑') : ''}</Link>;
  };

  return (
    <AppShell user={user}>
      {header}
      <div className="mt-6 flex flex-col gap-4 md:px-10">
        <ExplorerFiltersForm f={f} years={years} options={options} categories={categories} />
        <p className="text-[15px]" role="status">
          Shown: <strong>{result.count}</strong> {result.count === 1 ? 'voucher' : 'vouchers'} · income <strong className="tabular">{kr(result.incomeOre)}</strong> · costs <strong className="tabular">{kr(result.costOre)}</strong>
        </p>
        <section className="glass flex flex-col rounded-[32px] p-2 md:p-4">
          <div className={cn(cols, 'hidden px-3 pb-2 text-xs font-semibold tracking-[0.08em] text-ink-soft uppercase')}>
            {sortLink('date', 'Date')}{sortLink('number', 'No.')}<span>Description</span><span>Accounts</span>
            <span className="text-right">{sortLink('amount', 'Amount')}</span><span>Category</span>
          </div>
          {result.rows.length === 0 && <p className="p-4 text-[15px]">No vouchers match these filters.</p>}
          <ul className="flex flex-col">
            {result.rows.map((row) => (
              <li key={row.id}>
                <Link href={`/ledger/explorer/${row.id}`} className={cn(cols, 'flex flex-col gap-1 rounded-[20px] px-3 py-3 hover:bg-white/60')}>
                  <span className="text-[15px] tabular text-ink-soft">{row.date}</span>
                  <span className="text-[15px] font-semibold tabular">{row.series} {row.number}</span>
                  <span className="min-w-0 truncate text-[16px]">{row.description || '—'}</span>
                  <span className="truncate text-[14px] text-ink-soft tabular">{row.accounts.join(', ')}</span>
                  <span className="text-[16px] font-semibold tabular md:text-right">{kr(row.totalOre)}</span>
                  <span className="flex flex-wrap items-center gap-1.5">
                    {row.categories.length > 0
                      ? row.categories.map((c) => <span key={c.id} className="text-[14px]">{labelOf.get(c.id) ?? c.name}</span>)
                      : <StateBadge state={row.state} />}
                    {row.state === 'partly' && row.categories.length > 0 && <StateBadge state="partly" />}
                    {row.changedInFortnox && <ChangedBadge />}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
        {result.pageCount > 1 && (
          <nav aria-label="Pages" className="flex items-center justify-center gap-4 text-[15px]">
            {result.page > 1 ? <Link href={explorerHref(f, { page: result.page - 1 })} className="glass rounded-full px-4 py-2">‹ Previous</Link> : <span />}
            <span>Page {result.page} of {result.pageCount}</span>
            {result.page < result.pageCount ? <Link href={explorerHref(f, { page: result.page + 1 })} className="glass rounded-full px-4 py-2">Next ›</Link> : <span />}
          </nav>
        )}
      </div>
    </AppShell>
  );
}
