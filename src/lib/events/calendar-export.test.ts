import { describe, expect, it } from 'vitest';
import type { EventDetails, Project } from '@/db/schema';
import { toIcsEvent } from './calendar-export';
import { buildEventIcs, buildFeedIcs, ONLINE_LOCATION } from './ical';

const LINK = 'https://meet.jit.si/alversjo-secret-room';

const project = {
  id: 'e1', slug: 'online-talk', title: 'Online talk', summary: 'A talk', body: '', status: 'published',
} as Project;

const details = {
  projectId: 'e1', startsAt: new Date('2027-01-10T18:00:00Z'), endsAt: new Date('2027-01-10T19:30:00Z'),
  hasCapacityLimit: false, capacity: null, signupOpensAt: null, signupClosesAt: null, priceSek: 0,
  priceNote: null, contactNote: null, showSignupsToParticipants: false, onlineUrl: LINK,
} as EventDetails;

const unfold = (ics: string) => ics.replace(/\r\n /g, '');

describe('toIcsEvent and the online link', () => {
  it('uses "Online (link on the event page)" as LOCATION when there are no areas, and never puts the link in the file', () => {
    expect(ONLINE_LOCATION).toBe('Online (link on the event page)');
    const ics = unfold(buildEventIcs(toIcsEvent(project, details, null)));
    expect(ics).toContain('LOCATION:Online (link on the event page)');
    expect(ics).toMatch(/URL:\S+\/events\/online-talk\r\n/);
    expect(ics).not.toContain(LINK);
    expect(ics).not.toContain('meet.jit.si');
  });

  it('keeps the area names as LOCATION when the event also has areas', () => {
    const ics = unfold(buildFeedIcs([toIcsEvent(project, details, 'Downtown')]));
    expect(ics).toContain('LOCATION:Downtown');
    expect(ics).not.toContain('meet.jit.si');
  });

  it('has no LOCATION with neither areas nor an online link', () => {
    const ics = buildEventIcs(toIcsEvent(project, { ...details, onlineUrl: null }, null));
    expect(ics).not.toContain('LOCATION:');
  });
});
