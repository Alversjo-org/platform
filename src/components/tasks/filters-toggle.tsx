'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';

/** The search row with a Filters button, and the panel it folds open. */
export function FiltersToggle({ search, count, children }: { search: React.ReactNode; count: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="flex items-center gap-2">
        {search}
        <Button type="button" size="sm" variant={count > 0 ? 'secondary' : 'outline'} aria-expanded={open} aria-controls="task-filters" onClick={() => setOpen((o) => !o)}>
          {count > 0 ? `Filters (${count})` : 'Filters'}
        </Button>
      </div>
      {/* Hidden, not unmounted, so a search submit keeps the panel's current filters. */}
      <div id="task-filters" hidden={!open} className="flex flex-wrap items-end gap-3 rounded-lg border p-3">
        {children}
      </div>
    </>
  );
}
