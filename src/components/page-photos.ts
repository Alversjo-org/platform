import type { Photo } from '@/components/backdrop';

/**
 * The photo behind each section of the site, by the first part of the path. Pages with a
 * designed backdrop of their own (home, login, events, Fortnox) pass it to AppShell instead.
 */
const SECTION_PHOTOS: Record<string, Photo> = {
  tasks: 'bridge',
  boxes: 'containers',
  wiki: 'foggyBison',
  map: 'bison',
  areas: 'bison',
  wishlist: 'secretGarden',
  expenses: 'frostyGate',
  profile: 'secretGarden',
  feedback: 'containers',
  roles: 'winterSun',
  members: 'winterSun',
  budget: 'square',
  'project-groups': 'square',
  events: 'frostyGate',
  more: 'gateKeepers',
  consent: 'gateKeepers',
};

export function pagePhoto(pathname: string): Photo {
  const section = pathname.split('/')[1] ?? '';
  return SECTION_PHOTOS[section] ?? 'gateKeepers';
}
