function googleDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/**
 * "Add to Google Calendar" link. Only title, time (UTC), the event page and the area names:
 * never the online link.
 */
export function googleCalendarUrl(e: { title: string; startsAt: Date; endsAt: Date; eventUrl: string; location: string | null }): string {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: e.title,
    dates: `${googleDate(e.startsAt)}/${googleDate(e.endsAt)}`,
    details: e.eventUrl,
  });
  if (e.location) params.set('location', e.location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
