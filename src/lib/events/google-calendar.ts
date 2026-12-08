import { calendarLocation } from './ical';

function googleDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/**
 * "Add to Google Calendar" link. Only title, time (UTC), the event page and the area names (or
 * "Online (link on the event page)" when there are no areas but an online link): never the link itself.
 */
export function googleCalendarUrl(e: { title: string; startsAt: Date; endsAt: Date; eventUrl: string; location: string | null; online: boolean }): string {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: e.title,
    dates: `${googleDate(e.startsAt)}/${googleDate(e.endsAt)}`,
    details: e.eventUrl,
  });
  const location = calendarLocation(e.location, e.online);
  if (location) params.set('location', location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
