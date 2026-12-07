'use client';

import { useState } from 'react';
import { Trash2, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AreaCheckboxes } from '@/components/events/area-checkboxes';
import type { Area } from '@/db/schema';

export type AreaBookingRow = {
  id: string;
  areaId: string;
  areaName: string;
  /** Readable span, e.g. "Thu 10 Dec, 19:00–20:30" (`formatEventSpan`, computed on the server). */
  spanLabel: string;
  /** The booking's span is not the event's saved span (e.g. a setup day). */
  differsFromEvent: boolean;
};

/**
 * The areas part of the edit form: one row per booking with a Remove toggle (removed rows stay
 * visible, struck through, until the form is saved), then checkboxes for areas not yet booked.
 * Kept bookings submit a hidden `areaIds` input, so the form's `areaIds` is the full wanted list.
 */
export function AreaBookingList({ bookings, unbookedAreas, defaultRemovedAreaIds = [], defaultCheckedAreaIds = [] }: {
  bookings: AreaBookingRow[];
  unbookedAreas: Area[];
  defaultRemovedAreaIds?: string[];
  defaultCheckedAreaIds?: string[];
}) {
  const [removed, setRemoved] = useState<Set<string>>(() => new Set(defaultRemovedAreaIds));

  const toggle = (areaId: string) => setRemoved((prev) => {
    const next = new Set(prev);
    if (next.has(areaId)) next.delete(areaId); else next.add(areaId);
    return next;
  });

  return (
    <div className="space-y-4">
      {bookings.length > 0 ? (
        <ul className="divide-y divide-border">
          {bookings.map((b) => {
            const isRemoved = removed.has(b.areaId);
            return (
              <li key={b.id} className="flex items-center gap-3 py-2">
                {!isRemoved && <input type="hidden" name="areaIds" value={b.areaId} />}
                <div className={`min-w-0 flex-1 ${isRemoved ? 'text-ink-soft line-through' : ''}`}>
                  <div className="font-medium break-words">{b.areaName}</div>
                  <div className="text-sm text-ink-soft">{b.spanLabel}</div>
                  {b.differsFromEvent && <div className="text-sm text-ink-soft italic">Different time from the event</div>}
                </div>
                <Button
                  type="button" variant="outline" className="min-h-11 shrink-0"
                  aria-pressed={isRemoved}
                  aria-label={isRemoved ? `Undo removing ${b.areaName}` : `Remove ${b.areaName}`}
                  onClick={() => toggle(b.areaId)}
                >
                  {isRemoved ? <><Undo2 aria-hidden /> Undo</> : <><Trash2 aria-hidden /> Remove</>}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-ink-soft">No areas booked yet.</p>
      )}
      {removed.size > 0 && <p className="text-sm text-ink-soft">Removed areas are freed when you save.</p>}
      {unbookedAreas.length > 0 && (
        <AreaCheckboxes areas={unbookedAreas} defaultCheckedAreaIds={defaultCheckedAreaIds} legend="Book another area" />
      )}
    </div>
  );
}
