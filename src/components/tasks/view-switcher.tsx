import Link from 'next/link';
import { boardHref, type BoardFilters } from '@/lib/tasks/board';

const VIEWS: { view: BoardFilters['view']; label: string }[] = [
  { view: 'kanban', label: 'Kanban' },
  { view: 'list', label: 'List' },
];

/** The Map tab is not a board view: it opens the site map with the Tasks layer switched on. */
export const MAP_TAB_HREF = '/map?layers=tasks';

const tab = 'rounded px-3 py-1';

export function ViewSwitcher({ filters }: { filters: BoardFilters }) {
  return (
    <nav aria-label="Board view" className="inline-flex rounded-md border p-0.5 text-sm">
      {VIEWS.map((v) => {
        const current = filters.view === v.view;
        return (
          <Link
            key={v.view}
            href={boardHref({ ...filters, view: v.view })}
            aria-current={current ? 'page' : undefined}
            className={`${tab} ${current ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}
          >
            {v.label}
          </Link>
        );
      })}
      <Link href={MAP_TAB_HREF} className={`${tab} hover:bg-muted`}>Map</Link>
    </nav>
  );
}
