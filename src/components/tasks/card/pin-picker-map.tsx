'use client';

import { CircleMarker, useMapEvents } from 'react-leaflet';
import BaseMap from '@/components/map/base-map';

export type DroppedPoint = { lon: number; lat: number };

function Clicks({ onPick }: { onPick: (lon: number, lat: number) => void }) {
  useMapEvents({ click: (e) => onPick(e.latlng.lng, e.latlng.lat) });
  return null;
}

/** Small map where a click places the task's point. Browser-only: load through `next/dynamic` with `ssr: false`. */
export default function PinPickerMap({ point, onPick }: { point: DroppedPoint | null; onPick: (lon: number, lat: number) => void }) {
  return (
    <BaseMap className="h-64 w-full rounded-md" featureOptions={{ interactive: false }}>
      <Clicks onPick={onPick} />
      {point && <CircleMarker center={[point.lat, point.lon]} radius={9} pathOptions={{ color: '#fff', weight: 3, fillColor: '#f43f5e', fillOpacity: 1 }} />}
    </BaseMap>
  );
}
