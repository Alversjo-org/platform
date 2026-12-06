import Link from 'next/link';
import { boardHref, type BoardFilters } from '@/lib/tasks/board';

const VIEWS: { view: BoardFilters['view']; label: string }[] = [
  { view: 'kanban', label: 'Kanban' },
  { view: 'list', label: 'List' },
  { view: 'map', label: 'Map' },
];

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
            className={`rounded px-3 py-1 ${current ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}
          >
            {v.label}
          </Link>
        );
      })}
    </nav>
  );
}
