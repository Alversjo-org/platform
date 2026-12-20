import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ExplorerFilters, FinancialYearOption } from '@/lib/ledger/explorer';
import { MONTHS, type CategoryOption } from '@/lib/ledger/format';
import { fieldLabel, selectClass } from './ledger-header';

/** A plain GET form, so filtering works without JavaScript and every view has its own URL. */
export function ExplorerFiltersForm({ f, years, options, categories }: {
  f: ExplorerFilters; years: FinancialYearOption[]; categories: CategoryOption[];
  options: { accounts: { number: number; name: string }[]; costCentres: { code: string; name: string }[]; series: string[] };
}) {
  return (
    <form action="/ledger/explorer" className="glass grid gap-3 rounded-[28px] p-4 sm:grid-cols-2 lg:grid-cols-4">
      {f.sort !== 'date' && <input type="hidden" name="sort" value={f.sort} />}
      {f.dir !== 'desc' && <input type="hidden" name="dir" value={f.dir} />}
      <label className="flex flex-col gap-1 sm:col-span-2"><span className={fieldLabel}>Search</span>
        <Input name="q" defaultValue={f.q} placeholder="Description or row text" className="h-11" /></label>
      <label className="flex flex-col gap-1"><span className={fieldLabel}>Year</span>
        <select name="year" defaultValue={f.year} className={selectClass}>{years.map((y) => <option key={y.fortnoxId} value={y.fortnoxId}>{y.label}</option>)}</select></label>
      <label className="flex flex-col gap-1"><span className={fieldLabel}>Month</span>
        <select name="month" defaultValue={f.month ?? ''} className={selectClass}><option value="">All months</option>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>
      <label className="flex flex-col gap-1"><span className={fieldLabel}>Account</span>
        <select name="account" defaultValue={f.account ?? ''} className={selectClass}><option value="">All accounts</option>{options.accounts.map((a) => <option key={a.number} value={a.number}>{a.number} {a.name}</option>)}</select></label>
      <label className="flex flex-col gap-1"><span className={fieldLabel}>Cost centre</span>
        <select name="cc" defaultValue={f.costCentre ?? ''} className={selectClass}><option value="">All cost centres</option>{options.costCentres.map((c) => <option key={c.code} value={c.code}>{c.code} {c.name}</option>)}</select></label>
      <label className="flex flex-col gap-1"><span className={fieldLabel}>Category</span>
        <select name="category" defaultValue={f.category ?? ''} className={selectClass}>
          <option value="">Any</option><option value="unmapped">Unmapped rows</option><option value="partly">Partly mapped vouchers</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select></label>
      <label className="flex flex-col gap-1"><span className={fieldLabel}>Series</span>
        <select name="series" defaultValue={f.series ?? ''} className={selectClass}><option value="">All series</option>{options.series.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-4">
        <label className="flex items-center gap-2 text-[15px]"><input type="checkbox" name="unmapped" value="1" defaultChecked={f.unmappedOnly} className="size-5" /> Only vouchers that still need a category</label>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" nativeButton={false} render={<Link href={`/ledger/explorer?year=${f.year}`} />}>Clear</Button>
          <Button type="submit">Filter</Button>
        </div>
      </div>
    </form>
  );
}
