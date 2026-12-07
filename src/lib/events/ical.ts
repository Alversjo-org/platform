/**
 * What goes into a calendar entry. Only the title, time, area names and the event page link:
 * the online link (if an event has one) is never put in calendar files.
 */
export type IcsEvent = {
  uid: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  description: string;
  /** The event page. */
  url: string;
  /** Area names, e.g. "Downtown, Bison South", or ONLINE_LOCATION; null when neither applies. */
  location: string | null;
  status?: 'CONFIRMED' | 'CANCELLED';
};

/** LOCATION for an event with an online link and no areas. The link itself stays on the event page. */
export const ONLINE_LOCATION = 'Online (link on the event page)';

/** What a calendar entry says for where: the area names, else "Online (…)" when there is an online link, else nothing. */
export function calendarLocation(areaNames: string | null, online: boolean): string | null {
  if (areaNames) return areaNames;
  return online ? ONLINE_LOCATION : null;
}

const MAX_OCTETS = 75;

function formatIcsDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/** RFC 5545 §3.3.11 TEXT escaping: backslash, comma, semicolon, newline. */
function escapeIcsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, (m) => `\\${m}`);
}

/**
 * RFC 5545 §3.1: content lines longer than 75 octets are split with CRLF followed by one space.
 * Counts UTF-8 octets and never splits a character (å/ä/ö are two octets each).
 */
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = '';
  let octets = 0;
  // A continuation line starts with the space, so it holds one octet less of content.
  let limit = MAX_OCTETS;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (octets + size > limit) {
      parts.push(current);
      current = '';
      octets = 0;
      limit = MAX_OCTETS - 1;
    }
    current += char;
    octets += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

function veventBlock(event: IcsEvent): string[] {
  const description = [event.description.trim(), event.url].filter(Boolean).join('\n\n');
  return [
    'BEGIN:VEVENT',
    `UID:${event.uid}`,
    `SUMMARY:${escapeIcsText(event.title)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    ...(event.location ? [`LOCATION:${escapeIcsText(event.location)}`] : []),
    `URL:${event.url}`,
    `STATUS:${event.status ?? 'CONFIRMED'}`,
    `DTSTAMP:${formatIcsDate(new Date())}`,
    `DTSTART:${formatIcsDate(event.startsAt)}`,
    `DTEND:${formatIcsDate(event.endsAt)}`,
    'END:VEVENT',
  ];
}

const PRODID = 'PRODID:-//Alversjö//platform//EN';

function calendar(events: IcsEvent[]): string {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', PRODID, ...events.flatMap(veventBlock), 'END:VCALENDAR']
    .map(foldIcsLine).join('\r\n');
}

export function buildEventIcs(event: IcsEvent): string {
  return calendar([event]);
}

export function buildFeedIcs(events: IcsEvent[]): string {
  return calendar(events);
}
