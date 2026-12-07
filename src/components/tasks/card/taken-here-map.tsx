'use client';

import dynamic from 'next/dynamic';

// Leaflet needs `window`: browser-only, like the main map.
const TakenHereLeaflet = dynamic(() => import('./taken-here-leaflet'), {
  ssr: false,
  loading: () => <div className="h-32 w-full animate-pulse rounded-md bg-muted" />,
});

/** A small read-only map of where a photo was taken, with a link to the main map centred there. */
export function TakenHereMap({ lat, lon }: { lat: number; lon: number }) {
  const href = `/map?${new URLSearchParams({ lat: lat.toFixed(6), lon: lon.toFixed(6) })}`;
  return (
    <div className="mt-2 flex flex-col gap-1">
      <div role="img" aria-label={`Map showing where the photo was taken (${lat.toFixed(6)}, ${lon.toFixed(6)})`}>
        <TakenHereLeaflet lat={lat} lon={lon} />
      </div>
      <a href={href} className="text-xs underline underline-offset-2">Open on the map</a>
    </div>
  );
}
