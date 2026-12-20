import { AppShell } from '@/components/app-shell';
import { LedgerHeader, fieldLabel, selectClass } from '@/components/ledger/ledger-header';
import { NoLedgerData } from '@/components/ledger/no-data';
import { ToMapList } from '@/components/ledger/to-map-list';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { UnderConstruction } from '@/components/under-construction';
import { getDb } from '@/db';
import { listCategoryTree, type CategoryNode } from '@/lib/ledger/categories';
import { filterOptions, listFinancialYears } from '@/lib/ledger/explorer';
import { categoryOptions, kr } from '@/lib/ledger/format';
import { listToMap, parseToMapFilters, TO_MAP_LIMIT } from '@/lib/ledger/mapper';
import { requireFinanceViewer } from '@/lib/session';
import { cn } from 'cn';
import { deleteCategoryAction, saveCategoryAction } from './actions';

export const dynamic = 'force-dynamic';

function CategoryRow({ c, tops, all, back }: { c: CategoryNode; tops: CategoryNode[]; all: CategoryNode[]; back: string }) {
  const hasChildren = all.some((x) => x.parentId === c.id);
  return (
    <li className={cn(c.depth === 1 && 'pl-5')}>
      <details className="group rounded-[18px] px-2 py-1.5 open:bg-white/70">
        <summary className="flex cursor-pointer list-none items-center gap-2 text-[15px]">
          <span className="min-w-0 flex-1 truncate">{c.depth === 1 && <span className="text-ink-soft">› </span>}{c.name}</span>
          <span className="text-[13px] text-ink-soft tabular">{c.rowCount} rows</span>
          <span className="w-24 text-right text-[14px] tabular">{kr(c.costOre || c.incomeOre)}</span>
        </summary>
        <form action={saveCategoryAction} className="mt-2 flex flex-col gap-2">
          <input type="hidden" name="id" value={c.id} />
          <input type="hidden" name="back" value={back} />
          <Input name="name" defaultValue={c.name} aria-label="Name" required className="h-11" />
          {!hasChildren && (
            <select name="parentId" defaultValue={c.parentId ?? ''} aria-label="Parent" className={selectClass}>
              <option value="">Top level</option>
              {tops.filter((t) => t.id !== c.id).map((t) => <option key={t.id} value={t.id}>Under {t.name}</option>)}
            </select>
          )}
          {hasChildren && <input type="hidden" name="parentId" value="" />}
          <Button type="submit" size="sm">Save</Button>
        </form>
        <form action={deleteCategoryAction} className="mt-2 flex flex-col gap-2">
          <input type="hidden" name="id" value={c.id} />
          <input type="hidden" name="back" value={back} />
          {c.rowCount > 0 && (
            <select name="moveToCategoryId" required aria-label={`Move ${c.rowCount} rows to`} className={selectClass} defaultValue="">
              <option value="" disabled>Move its {c.rowCount} rows to…</option>
              {all.filter((x) => x.id !== c.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          )}
          <button type="submit" className="self-start px-1 py-2 text-[14px] text-[#b4231a]">Delete category{hasChildren ? ' (its subcategories move to the top level)' : ''}</button>
        </form>
      </details>
    </li>
  );
}

export default async function MapperPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ready } = await requireFinanceViewer();
  if (!ready) return <UnderConstruction user={user} title="Mapper" />;
  const db = await getDb();
  const sp = await searchParams;
  const error = typeof sp.error === 'string' ? sp.error : undefined;
  const years = await listFinancialYears(db);
  const header = <LedgerHeader title="Mapper" subtitle="Give costs and income a category of your own. Fortnox isn’t changed." active="/ledger/mapper" error={error} />;
  if (years.length === 0) return <AppShell user={user}>{header}<NoLedgerData /></AppShell>;

  const f = parseToMapFilters(sp, years[0].fortnoxId);
  const [toMap, tree, options] = await Promise.all([listToMap(db, f), listCategoryTree(db, f.year), filterOptions(db, f.year)]);
  const tops = tree.filter((c) => c.depth === 0);
  const query = new URLSearchParams({ year: String(f.year), ...(f.q ? { q: f.q } : {}), ...(f.kind ? { kind: f.kind } : {}), ...(f.account ? { account: String(f.account) } : {}) });
  const back = `/ledger/mapper?${query}`;
  const yearLabel = years.find((y) => y.fortnoxId === f.year)?.label ?? '';

  return (
    <AppShell user={user}>
      {header}
      <p className="mt-4 text-[16px] md:px-10" role="status">
        Still unmapped in {yearLabel}: <strong className="tabular">{kr(toMap.unmappedCostOre)}</strong> of costs and <strong className="tabular">{kr(toMap.unmappedIncomeOre)}</strong> of income.
      </p>
      <div className="mt-4 grid gap-6 md:px-10 lg:grid-cols-[340px_1fr] lg:items-start">
        <aside className="glass flex flex-col gap-3 rounded-[32px] p-5">
          <h2 className="font-serif text-[24px] font-bold">Categories</h2>
          <form action={saveCategoryAction} className="flex flex-col gap-2">
            <input type="hidden" name="back" value={back} />
            <Input name="name" placeholder="New category" aria-label="New category name" required className="h-11" />
            <div className="flex gap-2">
              <select name="parentId" aria-label="Parent" className={selectClass} defaultValue="">
                <option value="">Top level</option>
                {tops.map((t) => <option key={t.id} value={t.id}>Under {t.name}</option>)}
              </select>
              <Button type="submit">Add</Button>
            </div>
          </form>
          {tree.length === 0 ? <p className="text-[15px] text-ink-soft">No categories yet. Add one here, or type a new name in any category box.</p> : (
            <ul className="flex flex-col">{tree.map((c) => <CategoryRow key={c.id} c={c} tops={tops} all={tree} back={back} />)}</ul>
          )}
          <p className="text-[13px] text-ink-soft">Totals are for {yearLabel}.</p>
        </aside>

        <div className="flex min-w-0 flex-col gap-4">
          <form action="/ledger/mapper" className="glass grid gap-3 rounded-[28px] p-4 sm:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr_1fr_auto] lg:items-end">
            <label className="flex flex-col gap-1"><span className={fieldLabel}>Search</span><Input name="q" defaultValue={f.q} placeholder="Description or row text" className="h-11" /></label>
            <label className="flex flex-col gap-1"><span className={fieldLabel}>Year</span>
              <select name="year" defaultValue={f.year} className={selectClass}>{years.map((y) => <option key={y.fortnoxId} value={y.fortnoxId}>{y.label}</option>)}</select></label>
            <label className="flex flex-col gap-1"><span className={fieldLabel}>Kind</span>
              <select name="kind" defaultValue={f.kind ?? ''} className={selectClass}><option value="">Costs and income</option><option value="cost">Costs</option><option value="income">Income</option></select></label>
            <label className="flex flex-col gap-1"><span className={fieldLabel}>Account</span>
              <select name="account" defaultValue={f.account ?? ''} className={selectClass}><option value="">All accounts</option>{options.accounts.filter((a) => a.number >= 3000 && a.number <= 8998).map((a) => <option key={a.number} value={a.number}>{a.number} {a.name}</option>)}</select></label>
            <Button type="submit">Filter</Button>
          </form>
          <p className="text-[15px]">{toMap.voucherCount} {toMap.voucherCount === 1 ? 'voucher' : 'vouchers'} to map{toMap.truncated ? `, showing the newest ${TO_MAP_LIMIT}` : ''}.</p>
          {toMap.groups.length === 0
            ? <p className="glass rounded-[28px] p-5 text-[16px]">Nothing left to map here.</p>
            : <ToMapList groups={toMap.groups} categories={categoryOptions(tree)} back={back} />}
        </div>
      </div>
    </AppShell>
  );
}
