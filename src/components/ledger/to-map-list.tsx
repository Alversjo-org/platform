'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { assignVoucherAction, createCategoryAction } from '@/app/ledger/explorer/actions';
import { bulkAssignAction } from '@/app/ledger/mapper/actions';
import { Button } from '@/components/ui/button';
import type { CategoryOption } from '@/lib/ledger/format';
import type { ToMapGroup } from '@/lib/ledger/mapper';
import { CategoryPicker } from './category-picker';

const kr = (ore: number) => `${(ore / 100).toLocaleString('sv-SE', { maximumFractionDigits: 2 })} kr`;

/** Vouchers still to map, grouped by description: tick many and assign once, or pick per voucher. */
export function ToMapList({ groups, categories, back }: { groups: ToMapGroup[]; categories: CategoryOption[]; back: string }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, startTransition] = useTransition();
  const toggle = (ids: string[], on: boolean) => setSelected((s) => {
    const next = new Set(s);
    for (const id of ids) if (on) next.add(id); else next.delete(id);
    return next;
  });
  const assignOne = (voucherId: string, categoryId: string) => {
    if (!categoryId) return;
    const fd = new FormData();
    fd.set('voucherId', voucherId);
    fd.set('categoryId', categoryId);
    fd.set('back', back);
    startTransition(() => assignVoucherAction(fd));
  };

  return (
    <form action={bulkAssignAction} className="flex flex-col gap-3">
      <input type="hidden" name="back" value={back} />
      {[...selected].map((id) => <input key={id} type="hidden" name="voucherId" value={id} />)}
      <div className="glass sticky top-2 z-10 flex flex-col gap-2 rounded-[28px] p-3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1"><CategoryPicker categories={categories} name="categoryId" onCreate={createCategoryAction} label="Category for the ticked vouchers" placeholder="Category for the ticked vouchers" /></div>
        <Button type="submit" disabled={selected.size === 0 || pending}>Assign to {selected.size} selected</Button>
      </div>
      <ul className="flex flex-col gap-3">
        {groups.map((g) => {
          const ids = g.vouchers.map((x) => x.id);
          const all = ids.every((id) => selected.has(id));
          return (
            <li key={g.key} className="glass rounded-[28px] p-3">
              {g.vouchers.length > 1 && (
                <label className="flex items-center gap-3 px-2 pb-2 text-[15px] font-semibold">
                  <input type="checkbox" className="size-5" checked={all} onChange={(e) => toggle(ids, e.target.checked)} aria-label={`Tick all ${g.vouchers.length} “${g.label}”`} />
                  <span className="min-w-0 flex-1 truncate">{g.label}</span>
                  <span className="tabular text-ink-soft">{g.vouchers.length} vouchers · {kr(g.unmappedOre)}</span>
                </label>
              )}
              <ul className="flex flex-col">
                {g.vouchers.map((x) => (
                  <li key={x.id} className="flex flex-col gap-2 rounded-[20px] px-2 py-2 md:flex-row md:items-center md:gap-3">
                    <label className="flex min-w-0 flex-1 items-center gap-3">
                      <input type="checkbox" className="size-5 shrink-0" checked={selected.has(x.id)} onChange={(e) => toggle([x.id], e.target.checked)} aria-label={`Tick ${x.series} ${x.number}`} />
                      <span className="w-24 shrink-0 text-[14px] text-ink-soft tabular">{x.date}</span>
                      <span className="min-w-0 flex-1 truncate text-[15px]">{x.description || '—'}</span>
                    </label>
                    <span className="flex items-center gap-2 text-[14px]">
                      {x.changedInFortnox && <span className="rounded-full bg-sun/40 px-2 py-0.5 text-[12px] font-semibold">Changed in Fortnox</span>}
                      {x.kind !== 'cost' && <span className="text-ink-soft">{x.kind === 'income' ? 'Income' : 'Mixed'}</span>}
                      <span className="w-24 text-right font-semibold tabular">{kr(x.unmappedOre)}</span>
                    </span>
                    <span className="w-full md:w-56"><CategoryPicker categories={categories} name={`pick-${x.id}`} onPick={(id) => assignOne(x.id, id)} onCreate={createCategoryAction} label={`Category for ${x.series} ${x.number}`} /></span>
                    <Link href={`/ledger/explorer/${x.id}`} className="text-[14px] underline underline-offset-4">{x.series} {x.number}</Link>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </form>
  );
}
