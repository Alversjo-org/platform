import { describe, expect, it } from 'vitest';
import { buildEventIcs, buildFeedIcs, foldIcsLine } from './ical';

describe('ical', () => {
  const event = { uid: 'e1', title: 'Work day', startsAt: new Date('2027-06-20T08:00:00Z'), endsAt: new Date('2027-06-20T16:00:00Z'), description: 'Bring gloves', url: 'https://example.org/events/work-day', location: null };

  it('buildEventIcs produces a single VEVENT with UTC timestamps', () => {
    const ics = buildEventIcs(event);
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('UID:e1');
    expect(ics).toContain('SUMMARY:Work day');
    expect(ics).toContain('DTSTART:20270620T080000Z');
    expect(ics).toContain('DTEND:20270620T160000Z');
    expect(ics).toContain('END:VEVENT');
  });

  it('buildFeedIcs wraps multiple events in one VCALENDAR', () => {
    const ics = buildFeedIcs([event, { ...event, uid: 'e2', title: 'Second' }]);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('END:VCALENDAR');
  });

  it('includes the RFC 5545-required PRODID and a DTSTAMP on every event', () => {
    const ics = buildEventIcs(event);
    expect(ics).toContain('PRODID:');
    expect(ics).toMatch(/DTSTAMP:\d{8}T\d{6}Z/);
  });

  it('escapes commas, semicolons, backslashes and newlines in SUMMARY and DESCRIPTION, as single content lines', () => {
    const ics = buildEventIcs({ ...event, title: 'Work, day; really', description: 'Line one\nLine two\\end' });
    expect(ics).toContain('SUMMARY:Work\\, day\\; really');
    expect(ics).toContain('DESCRIPTION:Line one\\nLine two\\\\end');
    // a real (unescaped) newline would add an extra content line to the VEVENT block
    expect(ics.split('\r\n')).toEqual([
      'BEGIN:VCALENDAR', 'VERSION:2.0', expect.stringMatching(/^PRODID:/), 'BEGIN:VEVENT', 'UID:e1',
      'SUMMARY:Work\\, day\\; really',
      'DESCRIPTION:Line one\\nLine two\\\\end\\n\\nhttps://example.org/events/work-day',
      'URL:https://example.org/events/work-day', 'STATUS:CONFIRMED', expect.stringMatching(/^DTSTAMP:/),
      'DTSTART:20270620T080000Z', 'DTEND:20270620T160000Z', 'END:VEVENT', 'END:VCALENDAR',
    ]);
  });

  const unfold = (ics: string) => ics.replace(/\r\n /g, '');

  it('folds a 200-character Swedish title so every line is at most 75 octets, and unfolding restores it', () => {
    const title = 'Gemensam arbetsdag på Alversjö: vi röjer sly, bär ved och äter våfflor vid ån '.repeat(3).slice(0, 200);
    expect(title).toHaveLength(200);
    const ics = buildEventIcs({ ...event, title });
    for (const line of ics.split('\r\n')) expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
    expect(unfold(ics).split('\r\n')).toContain(`SUMMARY:${title.replace(/[,;]/g, (m) => `\\${m}`)}`);
  });

  it('foldIcsLine never splits a multi-byte character', () => {
    const line = `SUMMARY:${'ö'.repeat(100)}`;
    const folded = foldIcsLine(line);
    const parts = folded.split('\r\n');
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(Buffer.byteLength(part, 'utf8')).toBeLessThanOrEqual(75);
      expect(part).not.toContain('�');
    }
    expect(parts.slice(1).every((p) => p.startsWith(' '))).toBe(true);
    expect(folded.replace(/\r\n /g, '')).toBe(line);
    expect(foldIcsLine('SUMMARY:short')).toBe('SUMMARY:short');
  });

  it('adds URL, LOCATION with the area names, and the event page link at the end of DESCRIPTION', () => {
    const ics = unfold(buildEventIcs({ ...event, location: 'Downtown, Bison South' }));
    expect(ics).toContain('URL:https://example.org/events/work-day');
    expect(ics).toContain('LOCATION:Downtown\\, Bison South');
    expect(ics).toMatch(/DESCRIPTION:Bring gloves\\n\\nhttps:\/\/example\.org\/events\/work-day\r\n/);
    expect(buildEventIcs(event)).not.toContain('LOCATION:');
  });

  it('renders a cancelled event with STATUS:CANCELLED', () => {
    expect(buildFeedIcs([{ ...event, status: 'CANCELLED' }])).toContain('STATUS:CANCELLED');
  });
});
