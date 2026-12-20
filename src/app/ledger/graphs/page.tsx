import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { CategoryBars, IncomeCostChart, MonthlyCategoryStack, ProgressBars, RankedBars, ResultChart } from '@/components/ledger/charts';
import { LedgerHeader, selectClass } from '@/components/ledger/ledger-header';
import { NoLedgerData } from '@/components/ledger/no-data';
import { Button } from '@/components/ui/button';
import { UnderConstruction } from '@/components/under-construction';
import { getDb } from '@/db';
import { intParam, listFinancialYears, param } from '@/lib/ledger/explorer';
import { mappingProgress, monthlyCostByTopCategory, monthlyTotals, rollUpToTopLevel, topAccounts, topSources, totalsByCategory, type CategoryTotal, type Ranked } from '@/lib/ledger/graphs';
import { oreToSek } from '@/lib/money';
import { requireFinanceViewer } from '@/lib/session';
import { cn } from 'cn';

export const dynamic = 'force-dynamic';

const toKr = (rows: Ranked[]) => rows.map((r) => ({ key: r.key, label: r.label, amount: oreToSek(r.amountOre) }));
const catKr = (rows: CategoryTotal[], names: Map<string, string>) => rows
  .filter((r) => r.costOre !== 0 || r.incomeOre !== 0)
  .map((r) => ({ name: r.parentId ? `${names.get(r.parentId) ?? ''} › ${r.name}` : r.name, cost: oreToSek(r.costOre), income: oreToSek(r.incomeOre) }));

function Panel({ title, note, children, className }: { title: string; note?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('glass flex min-w-0 flex-col gap-2 rounded-[32px] p-5', className)}>
      <h2 className="font-serif text-[24px] font-bold">{title}</h2>
      {note && <p className="text-[14px] text-ink-soft">{note}</p>}
      {children}
    </section>
  );
}

export default async function GraphsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, ready } = await requireFinanceViewer();
  if (!ready) return <UnderConstruction user={user} title="Graphs" />;
  const db = await getDb();
  const sp = await searchParams;
  const years = await listFinancialYears(db);
  const header = <LedgerHeader title="Graphs" subtitle="Where the money comes from and goes, by account, source and your categories." active="/ledger/graphs" />;
  if (years.length === 0) return <AppShell user={user}>{header}<NoLedgerData /></AppShell>;

  const year = intParam(sp, 'year', 1, 1_000_000) ?? years[0].fortnoxId;
  const sourcesKind = param(sp, 'sources') === 'income' ? 'income' : 'cost';
  const [months, costAccounts, incomeAccounts, sources, byCategory, stack, progress] = await Promise.all([
    monthlyTotals(db, year), topAccounts(db, year, 'cost'), topAccounts(db, year, 'income'), topSources(db, year, sourcesKind),
    totalsByCategory(db, year), monthlyCostByTopCategory(db, year), mappingProgress(db, year),
  ]);
  const names = new Map(byCategory.filter((c) => c.categoryId).map((c) => [c.categoryId!, c.name]));
  const monthKr = months.map((m) => ({ month: m.month, income: oreToSek(m.incomeOre), cost: oreToSek(m.costOre), result: oreToSek(m.cumulativeResultOre) }));
  const stackKr = stack.points.map((p) => Object.fromEntries(Object.entries(p).map(([k, val]) => [k, typeof val === 'number' ? oreToSek(val) : val])) as { month: string } & Record<string, number | string>);
  const empty = progress.costOre === 0 && progress.incomeOre === 0;
  const yearLabel = years.find((y) => y.fortnoxId === year)?.label ?? '';

  return (
    <AppShell user={user}>
      {header}
      <form action="/ledger/graphs" className="mt-6 flex flex-wrap items-center gap-2 md:px-10">
        {sourcesKind === 'income' && <input type="hidden" name="sources" value="income" />}
        <select name="year" defaultValue={year} aria-label="Year" className={cn(selectClass, 'w-40')}>{years.map((y) => <option key={y.fortnoxId} value={y.fortnoxId}>{y.label}</option>)}</select>
        <Button type="submit" variant="outline">Show</Button>
      </form>
      {empty ? (
        <p className="glass mt-6 rounded-[28px] p-5 text-[16px] md:mx-10">No income or costs booked in {yearLabel} yet.</p>
      ) : (
        <div className="mt-6 grid gap-6 md:px-10 lg:grid-cols-2">
          <Panel title="Mapping progress" note="How much of the year has a category, by amount." className="lg:col-span-2">
            <ProgressBars cost={oreToSek(progress.costOre)} mappedCost={oreToSek(progress.mappedCostOre)} income={oreToSek(progress.incomeOre)} mappedIncome={oreToSek(progress.mappedIncomeOre)} />
          </Panel>
          <Panel title="Income and costs per month" className="lg:col-span-2"><IncomeCostChart points={monthKr} /></Panel>
          <Panel title="Result so far" note="Income minus costs, added up month by month." className="lg:col-span-2"><ResultChart points={monthKr} /></Panel>
          <Panel title="Costs by account"><RankedBars rows={toKr(costAccounts)} kind="cost" /></Panel>
          <Panel title="Income by account"><RankedBars rows={toKr(incomeAccounts)} kind="income" /></Panel>
          <Panel title="Top sources" note="Grouped by voucher description." className="lg:col-span-2">
            <nav aria-label="Sources" className="inline-flex self-start rounded-full bg-forest/8 p-1">
              {(['cost', 'income'] as const).map((k) => (
                <Link key={k} href={`/ledger/graphs?year=${year}${k === 'income' ? '&sources=income' : ''}`} aria-current={sourcesKind === k ? 'page' : undefined}
                  className={cn('flex h-9 items-center rounded-full px-4 text-[14px] font-semibold', sourcesKind === k ? 'bg-white shadow-sm' : 'text-ink')}>{k === 'cost' ? 'Costs' : 'Income'}</Link>
              ))}
            </nav>
            <RankedBars rows={toKr(sources)} kind={sourcesKind} />
          </Panel>
          <Panel title="By category"><CategoryBars top={catKr(rollUpToTopLevel(byCategory), names)} all={catKr(byCategory, names)} /></Panel>
          <Panel title="Costs per month by category"><MonthlyCategoryStack points={stackKr} series={stack.series} /></Panel>
        </div>
      )}
    </AppShell>
  );
}
