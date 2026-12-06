'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { setPlaceAction } from '@/app/tasks/card-actions';
import { BackField } from '@/components/tasks/card/back-field';
import type { DroppedPoint } from '@/components/tasks/card/pin-picker-map';
import { Button } from '@/components/ui/button';
import { isInsideSite } from '@/lib/map/geometry';

// Leaflet needs `window`: the drop map is browser-only, like the main map.
const PinPickerMap = dynamic(() => import('./pin-picker-map'), {
  ssr: false,
  loading: () => <div className="h-64 w-full animate-pulse rounded-md bg-muted" />,
});

export type PointFeatureOption = { id: string; label: string };

const input = 'h-8 rounded-md border bg-background px-2 text-sm';

export function PinPicker({ taskId, backHref, placeLabel, features }: {
  taskId: string;
  backHref: string;
  placeLabel: string | null;
  /** Point-shaped map features; `label` is the name, or the kind's label when unnamed. */
  features: PointFeatureOption[];
}) {
  const [mode, setMode] = useState<'feature' | 'drop' | null>(null);
  const [q, setQ] = useState('');
  const [point, setPoint] = useState<DroppedPoint | null>(null);
  const [outside, setOutside] = useState(false);
  const needle = q.trim().toLowerCase();
  const shown = features.filter((f) => !needle || f.label.toLowerCase().includes(needle));

  const pick = (lon: number, lat: number) => {
    if (!isInsideSite(lon, lat)) { setOutside(true); return; }
    setOutside(false);
    setPoint({ lon, lat });
  };

  return (
    <section aria-label="Place" className="flex flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Place</span>
        <span>{placeLabel ?? 'No place'}</span>
        {placeLabel && (
          <form action={setPlaceAction}>
            <BackField href={backHref} />
            <input type="hidden" name="taskId" value={taskId} />
            <input type="hidden" name="mode" value="clear" />
            <Button type="submit" size="sm" variant="outline">Clear place</Button>
          </form>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" aria-expanded={mode === 'feature'} onClick={() => setMode(mode === 'feature' ? null : 'feature')}>Pick a map point</Button>
        <Button type="button" size="sm" variant="outline" aria-expanded={mode === 'drop'} onClick={() => setMode(mode === 'drop' ? null : 'drop')}>Drop a point</Button>
      </div>

      {mode === 'feature' && (
        <div className="flex flex-col gap-2">
          {/* Outside the form: Enter here must not submit the first match. */}
          <label className="flex flex-col gap-1">
            Filter map points
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} className={input} />
          </label>
          <form action={setPlaceAction} className="flex flex-col gap-2">
            <BackField href={backHref} />
            <input type="hidden" name="taskId" value={taskId} />
            <input type="hidden" name="mode" value="feature" />
          {features.length === 0 ? <p className="text-muted-foreground">There are no point features on the map yet.</p>
            : shown.length === 0 ? <p className="text-muted-foreground">No map point matches.</p>
            : (
              <ul className="flex max-h-48 flex-col overflow-y-auto rounded-md border">
                {shown.map((f) => (
                  <li key={f.id}>
                    <button type="submit" name="featureId" value={f.id} className="w-full px-2 py-1.5 text-left hover:bg-muted">{f.label}</button>
                  </li>
                ))}
              </ul>
            )}
          </form>
        </div>
      )}

      {mode === 'drop' && (
        <form action={setPlaceAction} className="flex flex-col gap-2">
          <BackField href={backHref} />
          <input type="hidden" name="taskId" value={taskId} />
          <input type="hidden" name="mode" value="point" />
          {point && <input type="hidden" name="lon" value={point.lon.toFixed(6)} />}
          {point && <input type="hidden" name="lat" value={point.lat.toFixed(6)} />}
          <p className="text-muted-foreground">Click the map to place the point.</p>
          <PinPickerMap point={point} onPick={pick} />
          <p role="status" aria-live="polite" className={outside ? 'text-destructive' : 'text-muted-foreground'}>
            {outside ? 'That spot is outside the land. Click inside the site.' : point ? 'Point placed. Click again to move it.' : 'No point placed yet.'}
          </p>
          <label className="flex flex-col gap-1">
            Name of the spot
            <input name="name" required maxLength={80} className={input} placeholder="e.g. Behind the big barn" />
          </label>
          <div><Button type="submit" size="sm" disabled={!point}>Set place</Button></div>
        </form>
      )}
    </section>
  );
}
