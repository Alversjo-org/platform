import { redirect } from 'next/navigation';

/** Areas are edited in the map editor now, with every other shape on the map. */
export default function AreasPage() {
  redirect('/map/features?layer=areas');
}
