import { describe, expect, it } from 'vitest';
import { googleCalendarUrl } from './google-calendar';

describe('googleCalendarUrl', () => {
  const event = {
    title: 'Fika på Alversjö', startsAt: new Date('2026-12-10T18:00:00Z'), endsAt: new Date('2026-12-10T19:30:00Z'),
    eventUrl: 'https://example.org/events/fika-pa-alversjo', location: 'Downtown, Bison South',
  };

  it('builds a Google Calendar template link with title, UTC dates, the event page and the areas', () => {
    const url = googleCalendarUrl(event);
    expect(url.startsWith('https://calendar.google.com/calendar/render?')).toBe(true);
    expect(url).toContain('action=TEMPLATE');
    expect(url).toContain('dates=20261210T180000Z%2F20261210T193000Z');
    const params = new URL(url).searchParams;
    expect(params.get('dates')).toBe('20261210T180000Z/20261210T193000Z');
    expect(params.get('text')).toBe('Fika på Alversjö');
    expect(params.get('details')).toBe('https://example.org/events/fika-pa-alversjo');
    expect(params.get('location')).toBe('Downtown, Bison South');
  });

  it('leaves out location when there are no areas', () => {
    expect(new URL(googleCalendarUrl({ ...event, location: null })).searchParams.has('location')).toBe(false);
  });
});
