'use client';

import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';

/**
 * Ledger charts. Amounts arrive in kronor. Colours are the validated categorical palette in fixed
 * order (dataviz skill); several sit below 3:1 on white, so every chart has a table view too.
 */
export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const UNMAPPED = '#9a9a9a';
const INCOME = SERIES[0];
const COST = SERIES[1];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const krFmt = (n: number) => `${Math.round(n).toLocaleString('sv-SE')} kr`;
const axisKr = (n: number) => (Math.abs(n) >= 1000 ? `${Math.round(n / 1000).toLocaleString('sv-SE')}k` : String(Math.round(n)));
const monthLabel = (m: string) => MONTH_SHORT[Number(m.slice(5, 7)) - 1] ?? m;
const tooltip = <ChartTooltipContent formatter={(value, name, item) => (
  <span className="flex w-full items-center justify-between gap-3">
    <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-[2px]" style={{ background: item.color ?? item.payload?.fill }} />{String(name)}</span>
    <span className="font-semibold tabular">{krFmt(Number(value))}</span>
  </span>
)} />;

function TableView({ columns, rows }: { columns: string[]; rows: (string | number)[][] }) {
  return (
    <details className="mt-2 text-[14px]">
      <summary className="cursor-pointer text-ink-soft">Show as table</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left">
          <thead><tr>{columns.map((c, i) => <th key={c} className={i ? 'px-2 py-1 text-right' : 'px-2 py-1'}>{c}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-ink/10">{r.map((cell, j) => <td key={j} className={j ? 'px-2 py-1 text-right tabular' : 'px-2 py-1'}>{typeof cell === 'number' ? krFmt(cell) : cell}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}

export type MonthKr = { month: string; income: number; cost: number; result: number };

export function IncomeCostChart({ points }: { points: MonthKr[] }) {
  const config = { income: { label: 'Income', color: INCOME }, cost: { label: 'Costs', color: COST } } satisfies ChartConfig;
  const data = points.map((p) => ({ ...p, label: monthLabel(p.month) }));
  return (
    <>
      <ChartContainer config={config} className="h-72 w-full">
        <BarChart data={data} barGap={2}>
          <CartesianGrid vertical={false} strokeOpacity={0.4} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} />
          <YAxis tickFormatter={axisKr} tickLine={false} axisLine={false} width={48} />
          <ChartTooltip cursor={{ fillOpacity: 0.08 }} content={tooltip} />
          <ChartLegend content={<ChartLegendContent />} />
          <Bar dataKey="income" fill="var(--color-income)" radius={[4, 4, 0, 0]} maxBarSize={22} />
          <Bar dataKey="cost" fill="var(--color-cost)" radius={[4, 4, 0, 0]} maxBarSize={22} />
        </BarChart>
      </ChartContainer>
      <TableView columns={['Month', 'Income', 'Costs', 'Result so far']} rows={data.map((p) => [p.label, p.income, p.cost, p.result])} />
    </>
  );
}

export function ResultChart({ points }: { points: MonthKr[] }) {
  const config = { result: { label: 'Result so far', color: SERIES[0] } } satisfies ChartConfig;
  const data = points.map((p) => ({ ...p, label: monthLabel(p.month) }));
  return (
    <ChartContainer config={config} className="h-48 w-full">
      <LineChart data={data}>
        <CartesianGrid vertical={false} strokeOpacity={0.4} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} />
        <YAxis tickFormatter={axisKr} tickLine={false} axisLine={false} width={48} />
        <ChartTooltip content={tooltip} />
        <Line dataKey="result" stroke="var(--color-result)" strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 5 }} />
      </LineChart>
    </ChartContainer>
  );
}

export type RankedKr = { key: string; label: string; amount: number };

export function RankedBars({ rows, kind }: { rows: RankedKr[]; kind: 'income' | 'cost' }) {
  const config = { amount: { label: kind === 'income' ? 'Income' : 'Costs', color: kind === 'income' ? INCOME : COST } } satisfies ChartConfig;
  if (rows.length === 0) return <p className="text-[15px] text-ink-soft">Nothing this year.</p>;
  return (
    <>
      <ChartContainer config={config} className="w-full" style={{ height: Math.max(120, rows.length * 34 + 30) }}>
        <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 16 }}>
          <XAxis type="number" tickFormatter={axisKr} tickLine={false} axisLine={false} />
          <YAxis type="category" dataKey="label" width={170} tickLine={false} axisLine={false} tick={{ fontSize: 13 }} />
          <ChartTooltip cursor={{ fillOpacity: 0.08 }} content={tooltip} />
          <Bar dataKey="amount" fill="var(--color-amount)" radius={[0, 4, 4, 0]} maxBarSize={20} />
        </BarChart>
      </ChartContainer>
      <TableView columns={['', 'Amount']} rows={rows.map((r) => [r.label, r.amount])} />
    </>
  );
}

export type CategoryKr = { name: string; cost: number; income: number };

export function CategoryBars({ top, all }: { top: CategoryKr[]; all: CategoryKr[] }) {
  const [children, setChildren] = useState(false);
  const rows = children ? all : top;
  const config = { cost: { label: 'Costs', color: COST }, income: { label: 'Income', color: INCOME } } satisfies ChartConfig;
  return (
    <>
      <label className="mb-2 flex items-center gap-2 text-[14px]"><input type="checkbox" className="size-4" checked={children} onChange={(e) => setChildren(e.target.checked)} /> Show subcategories</label>
      {rows.length === 0 ? <p className="text-[15px] text-ink-soft">Nothing this year.</p> : (
        <ChartContainer config={config} className="w-full" style={{ height: Math.max(140, rows.length * 44 + 50) }}>
          <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 16 }} barGap={2}>
            <XAxis type="number" tickFormatter={axisKr} tickLine={false} axisLine={false} />
            <YAxis type="category" dataKey="name" width={170} tickLine={false} axisLine={false} tick={{ fontSize: 13 }} />
            <ChartTooltip cursor={{ fillOpacity: 0.08 }} content={tooltip} />
            <ChartLegend content={<ChartLegendContent />} />
            <Bar dataKey="cost" fill="var(--color-cost)" radius={[0, 4, 4, 0]} maxBarSize={16} />
            <Bar dataKey="income" fill="var(--color-income)" radius={[0, 4, 4, 0]} maxBarSize={16} />
          </BarChart>
        </ChartContainer>
      )}
      <TableView columns={['Category', 'Costs', 'Income']} rows={rows.map((r) => [r.name, r.cost, r.income])} />
    </>
  );
}

/** Monthly costs stacked by top-level category: the first 7 categories by size, the rest as Other, Unmapped in grey. */
export function MonthlyCategoryStack({ points, series }: { points: ({ month: string } & Record<string, number | string>)[]; series: string[] }) {
  const named = series.filter((s) => s !== 'Unmapped');
  const kept = named.slice(0, 7);
  const folded = named.slice(7);
  const shown = [...kept, ...(folded.length ? ['Other'] : []), ...(series.includes('Unmapped') ? ['Unmapped'] : [])];
  const data = points.map((p) => {
    const row: Record<string, number | string> = { label: monthLabel(p.month) };
    for (const s of kept) row[s] = Number(p[s] ?? 0);
    if (folded.length) row.Other = folded.reduce((sum, s) => sum + Number(p[s] ?? 0), 0);
    if (series.includes('Unmapped')) row.Unmapped = Number(p.Unmapped ?? 0);
    return row;
  });
  const key = (i: number) => `s${i}`;
  const config = Object.fromEntries(shown.map((s, i) => [key(i), { label: s, color: s === 'Unmapped' ? UNMAPPED : SERIES[i] }])) satisfies ChartConfig;
  const chartData = data.map((row) => Object.fromEntries([['label', row.label], ...shown.map((s, i) => [key(i), row[s]])]));
  if (shown.length === 0) return <p className="text-[15px] text-ink-soft">No costs this year yet.</p>;
  return (
    <>
      <ChartContainer config={config} className="h-72 w-full">
        <BarChart data={chartData}>
          <CartesianGrid vertical={false} strokeOpacity={0.4} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} />
          <YAxis tickFormatter={axisKr} tickLine={false} axisLine={false} width={48} />
          <ChartTooltip cursor={{ fillOpacity: 0.08 }} content={tooltip} />
          <ChartLegend content={<ChartLegendContent />} />
          {shown.map((s, i) => (
            <Bar key={s} dataKey={key(i)} stackId="c" fill={`var(--color-${key(i)})`} stroke="#fff" strokeWidth={2} maxBarSize={28}
              radius={i === shown.length - 1 ? [4, 4, 0, 0] : 0} />
          ))}
        </BarChart>
      </ChartContainer>
      <TableView columns={['Month', ...shown]} rows={data.map((row) => [String(row.label), ...shown.map((s) => Number(row[s] ?? 0))])} />
    </>
  );
}

export function ProgressBars({ cost, mappedCost, income, mappedIncome }: { cost: number; mappedCost: number; income: number; mappedIncome: number }) {
  const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);
  const row = (label: string, part: number, whole: number, color: string) => {
    const p = pct(part, whole);
    return (
      <div className="flex flex-col gap-1">
        <div className="flex justify-between text-[15px]"><span>{label}</span><span className="tabular">{p === null ? `No ${label.toLowerCase()} this year yet` : `${p}% mapped · ${krFmt(part)} of ${krFmt(whole)}`}</span></div>
        <div className="h-2 overflow-hidden rounded-full bg-ink/10"><div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, p ?? 0))}%`, background: color }} /></div>
      </div>
    );
  };
  return <div className="flex flex-col gap-3">{row('Costs', mappedCost, cost, COST)}{row('Income', mappedIncome, income, INCOME)}</div>;
}
