'use client';

import { CircleMarker } from 'react-leaflet';
import BaseMap from '@/components/map/base-map';

/** Read-only map with one marker. Browser-only: load through `next/dynamic` with `ssr: false`. */
export default function TakenHereLeaflet({ lat, lon }: { lat: number; lon: number }) {
  return (
    <BaseMap className="h-32 w-full rounded-md" center={[lat, lon]} zoom={18} interactive={false}>
      <CircleMarker center={[lat, lon]} radius={8} pathOptions={{ color: '#fff', weight: 3, fillColor: '#f43f5e', fillOpacity: 1 }} />
    </BaseMap>
  );
}
