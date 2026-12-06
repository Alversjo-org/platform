import Link from 'next/link';
import { Button } from '@/components/ui/button';
import type { TaskLabel } from '@/db/schema';
import type { BoardFilters } from '@/lib/tasks/board';

const field = 'h-8 rounded-md border bg-background px-2 text-sm';

export function FilterBar({ filters, places, labels }: { filters: BoardFilters; places: string[]; labels: TaskLabel[] }) {
  // The board query honours both flags if both are in the URL, but the UI offers one at a time.
  const unassigned = !!filters.unassigned && !filters.mine;
  const placeOptions = filters.place && !places.some((p) => p.toLowerCase() === filters.place!.toLowerCase())
    ? [filters.place, ...places] : places;
  const clear = filters.view === 'kanban' ? '/tasks' : `/tasks?view=${filters.view}${filters.group === 'place' ? '&group=place' : ''}`;
  return (
    <form method="get" action="/tasks" role="search" aria-label="Filter tasks" className="flex flex-wrap items-end gap-3">
      {filters.view !== 'kanban' && <input type="hidden" name="view" value={filters.view} />}
      {filters.group !== 'status' && <input type="hidden" name="group" value={filters.group} />}
      <label className="flex items-center gap-1.5 pb-1 text-sm">
        <input type="checkbox" name="mine" value="1" defaultChecked={!!filters.mine} /> Mine
      </label>
      <label className="flex items-center gap-1.5 pb-1 text-sm">
        <input type="checkbox" name="unassigned" value="1" defaultChecked={unassigned} /> Unassigned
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
      <label className="flex min-w-40 flex-1 flex-col gap-1 text-sm">
        Search
        <input type="search" name="q" defaultValue={filters.q ?? ''} maxLength={100} placeholder="Search tasks" className={field} />
      </label>
      <Button type="submit" size="sm">Filter</Button>
      <Button nativeButton={false} size="sm" variant="ghost" render={<Link href={clear} />}>Clear</Button>
    </form>
  );
}
