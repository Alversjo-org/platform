'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ViewSwitcher } from '@/components/tasks/view-switcher';
import type { TaskLabel } from '@/db/schema';
import type { BoardFilters } from '@/lib/tasks/board';
import { activeFilterCount } from '@/lib/tasks/board-view-model';

const field = 'h-8 rounded-md border bg-background px-2 text-sm';

/** Search is always visible; the view switcher, filters and Show deleted fold away behind Filters. */
export function FilterBar({ filters, places, labels, showDeleted }: { filters: BoardFilters; places: string[]; labels: TaskLabel[]; showDeleted: boolean }) {
  const [open, setOpen] = useState(false);
  // The page already drops `unassigned` when `mine` is set; the select offers one at a time.
  const unassigned = !!filters.unassigned && !filters.mine;
  const placeOptions = filters.place && !places.some((p) => p.toLowerCase() === filters.place!.toLowerCase())
    ? [filters.place, ...places] : places;
  const clear = filters.view === 'kanban' ? '/tasks' : `/tasks?view=${filters.view}${filters.group === 'place' ? '&group=place' : ''}`;
  const count = activeFilterCount(filters, showDeleted);
  return (
    <form method="get" action="/tasks" role="search" aria-label="Filter tasks" className="flex flex-col gap-3">
      {filters.view !== 'kanban' && <input type="hidden" name="view" value={filters.view} />}
      {filters.group !== 'status' && <input type="hidden" name="group" value={filters.group} />}
      <div className="flex items-center gap-2">
        <input type="search" name="q" defaultValue={filters.q ?? ''} maxLength={100} placeholder="Search tasks" aria-label="Search" className={`${field} min-w-0 flex-1`} />
        <Button type="button" size="sm" variant={count > 0 ? 'secondary' : 'outline'} aria-expanded={open} aria-controls="task-filters" onClick={() => setOpen((o) => !o)}>
          {count > 0 ? `Filters (${count})` : 'Filters'}
        </Button>
      </div>
      {/* Hidden, not unmounted, so a search submit keeps the panel's current filters. */}
      <div id="task-filters" hidden={!open} className="flex flex-wrap items-end gap-3 rounded-lg border p-3">
        <div className="w-full"><ViewSwitcher filters={filters} /></div>
        <label className="flex flex-col gap-1 text-sm">
          Assignee
          <select name="assignee" defaultValue={filters.mine ? 'mine' : unassigned ? 'unassigned' : ''} className={field}>
            <option value="">Anyone</option>
            <option value="mine">Mine</option>
            <option value="unassigned">Unassigned</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Place
          <select name="place" defaultValue={filters.place ?? ''} className={field}>
            <option value="">All places</option>
            {placeOptions.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Label
          <select name="label" defaultValue={filters.label ?? ''} className={field}>
            <option value="">All labels</option>
            {labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Due
          <select name="due" defaultValue={filters.due ?? ''} className={field}>
            <option value="">Any time</option>
            <option value="overdue">Overdue</option>
            <option value="week">This week</option>
          </select>
        </label>
        <label className="flex items-center gap-2 pb-1 text-sm">
          <input type="checkbox" name="deleted" value="10" defaultChecked={showDeleted} /> Show deleted
        </label>
        <div className="flex w-full gap-2">
          <Button type="submit" size="sm">Filter</Button>
          <Button nativeButton={false} size="sm" variant="ghost" render={<Link href={clear} />}>Clear</Button>
        </div>
      </div>
    </form>
  );
}
