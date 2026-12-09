'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';

/** The search row with a Filters button, and the panel it folds open (task board and feedback board). */
export function FiltersToggle({ search, count, children, id = 'task-filters' }: {
  search: React.ReactNode; count: number; children: React.ReactNode;
  /** The panel's id (the button's aria-controls). */
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="flex items-center gap-2">
        {search}
        <Button type="button" size="sm" variant={count > 0 ? 'secondary' : 'outline'} aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
          {count > 0 ? `Filters (${count})` : 'Filters'}
        </Button>
      </div>
      {/* Hidden, not unmounted, so a search submit keeps the panel's current filters. */}
      <div id={id} hidden={!open} className="flex flex-wrap items-end gap-3 rounded-lg border p-3">
        {children}
      </div>
    </>
  );
}
