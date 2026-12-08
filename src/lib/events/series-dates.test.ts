import { describe, expect, it } from 'vitest';
import { buildSeriesDates, InvalidSeriesError, SERIES_MAX_DATES, SERIES_MAX_MONTHS, type SeriesRule } from './series-dates';
import { utcToStockholmWallClock } from '@/lib/timezone';

// Thu 10 Dec 2026 19:00-21:00 Stockholm (UTC+1).
const thu10Dec = { startsAt: new Date('2026-12-10T18:00:00Z'), endsAt: new Date('2026-12-10T20:00:00Z') };

function local(dates: { startsAt: Date; endsAt: Date }[]) {
  return dates.map((d) => [utcToStockholmWallClock(d.startsAt), utcToStockholmWallClock(d.endsAt)]);
}

function expectInvalid(fn: () => unknown, message: string) {
  expect(fn).toThrow(InvalidSeriesError);
  expect(fn).toThrow(message);
}

describe('buildSeriesDates', () => {
  it('exports the series limits', () => {
    expect(SERIES_MAX_DATES).toBe(26);
    expect(SERIES_MAX_MONTHS).toBe(6);
  });

  it('weekly x8 from Thu 10 Dec 2026 19:00 gives 8 Thursdays at 19:00 local, starting with the first date', () => {
    const dates = buildSeriesDates(thu10Dec, { freq: 'weekly', count: 8 });
    expect(local(dates)).toEqual([
      ['2026-12-10T19:00', '2026-12-10T21:00'],
      ['2026-12-17T19:00', '2026-12-17T21:00'],
      ['2026-12-24T19:00', '2026-12-24T21:00'],
      ['2026-12-31T19:00', '2026-12-31T21:00'],
      ['2027-01-07T19:00', '2027-01-07T21:00'],
      ['2027-01-14T19:00', '2027-01-14T21:00'],
      ['2027-01-21T19:00', '2027-01-21T21:00'],
      ['2027-01-28T19:00', '2027-01-28T21:00'],
    ]);
    expect(dates[0].startsAt.toISOString()).toBe('2026-12-10T18:00:00.000Z');
  });

  it('keeps 19:00 local across the end of summer time on 25 Oct 2026', () => {
    // Thu 15 Oct 2026 19:00 CEST (UTC+2).
    const dates = buildSeriesDates(
      { startsAt: new Date('2026-10-15T17:00:00Z'), endsAt: new Date('2026-10-15T19:00:00Z') },
      { freq: 'weekly', count: 3 },
    );
    expect(local(dates).map(([s]) => s)).toEqual(['2026-10-15T19:00', '2026-10-22T19:00', '2026-10-29T19:00']);
    expect(dates.map((d) => d.startsAt.toISOString())).toEqual([
      '2026-10-15T17:00:00.000Z',
      '2026-10-22T17:00:00.000Z',
      '2026-10-29T18:00:00.000Z',
    ]);
    expect(dates[2].endsAt.toISOString()).toBe('2026-10-29T20:00:00.000Z');
  });

  it('keeps 19:00 local across the end of summer time on 31 Oct 2027', () => {
    // Thu 21 Oct 2027 19:00 CEST (UTC+2).
    const dates = buildSeriesDates(
      { startsAt: new Date('2027-10-21T17:00:00Z'), endsAt: new Date('2027-10-21T19:00:00Z') },
      { freq: 'weekly', count: 3 },
    );
    expect(local(dates).map(([s]) => s)).toEqual(['2027-10-21T19:00', '2027-10-28T19:00', '2027-11-04T19:00']);
    expect(dates.map((d) => d.startsAt.toISOString())).toEqual([
      '2027-10-21T17:00:00.000Z',
      '2027-10-28T17:00:00.000Z',
      '2027-11-04T18:00:00.000Z',
    ]);
  });

  it('biweekly x3 steps 14 days', () => {
    const dates = buildSeriesDates(thu10Dec, { freq: 'biweekly', count: 3 });
    expect(local(dates).map(([s]) => s)).toEqual(['2026-12-10T19:00', '2026-12-24T19:00', '2027-01-07T19:00']);
  });

  it('monthly from Thu 10 Dec 2026 (2nd Thursday) x3 gives 14 Jan and 11 Feb 2027', () => {
    const dates = buildSeriesDates(thu10Dec, { freq: 'monthly', count: 3 });
    expect(local(dates)).toEqual([
      ['2026-12-10T19:00', '2026-12-10T21:00'],
      ['2027-01-14T19:00', '2027-01-14T21:00'],
      ['2027-02-11T19:00', '2027-02-11T21:00'],
    ]);
  });

  it('monthly keeps a 4th weekday even in a month where it is the last one', () => {
    // Thu 24 Dec 2026 is the 4th Thursday; Feb 2027's 4th Thursday is 25 Feb (its last).
    const dates = buildSeriesDates(
      { startsAt: new Date('2026-12-24T18:00:00Z'), endsAt: new Date('2026-12-24T20:00:00Z') },
      { freq: 'monthly', count: 3 },
    );
    expect(local(dates).map(([s]) => s)).toEqual(['2026-12-24T19:00', '2027-01-28T19:00', '2027-02-25T19:00']);
  });

  it('refuses a monthly series that starts on a 5th weekday', () => {
    // Thu 31 Dec 2026 is the 5th Thursday of December.
    const fifth = { startsAt: new Date('2026-12-31T18:00:00Z'), endsAt: new Date('2026-12-31T20:00:00Z') };
    expectInvalid(() => buildSeriesDates(fifth, { freq: 'monthly', count: 3 }), "Monthly repeats can't start on a 5th weekday.");
  });

  it('allows a weekly series to start on a 5th weekday', () => {
    const fifth = { startsAt: new Date('2026-12-31T18:00:00Z'), endsAt: new Date('2026-12-31T20:00:00Z') };
    expect(buildSeriesDates(fifth, { freq: 'weekly', count: 2 })).toHaveLength(2);
  });

  it('refuses count 30 and count 27 (max 26)', () => {
    expectInvalid(() => buildSeriesDates(thu10Dec, { freq: 'weekly', count: 30 }), 'A series can have at most 26 dates.');
    expectInvalid(() => buildSeriesDates(thu10Dec, { freq: 'weekly', count: 27 }), 'A series can have at most 26 dates.');
  });

  it('allows weekly count 26 when it stays within 6 months', () => {
    const dates = buildSeriesDates(thu10Dec, { freq: 'weekly', count: 26 });
    expect(dates).toHaveLength(26);
    expect(utcToStockholmWallClock(dates[25].startsAt)).toBe('2027-06-03T19:00');
  });

  it('refuses biweekly x26 because its last date is more than 6 months after the first (R8)', () => {
    expectInvalid(
      () => buildSeriesDates(thu10Dec, { freq: 'biweekly', count: 26 }),
      "A series can't end more than 6 months after its first date.",
    );
  });

  it('allows a count-based last date exactly 6 months after the first, refuses one beyond', () => {
    // Monthly from 10 Dec 2026: ..., 13 May, 10 Jun 2027 (7th date), 8 Jul 2027 (8th). Limit: 10 Jun 2027.
    const seven = buildSeriesDates(thu10Dec, { freq: 'monthly', count: 7 });
    expect(utcToStockholmWallClock(seven[6].startsAt)).toBe('2027-06-10T19:00');
    expectInvalid(
      () => buildSeriesDates(thu10Dec, { freq: 'monthly', count: 8 }),
      "A series can't end more than 6 months after its first date.",
    );
  });

  it('includes a date on the until day and stops after it', () => {
    const dates = buildSeriesDates(thu10Dec, { freq: 'weekly', until: '2026-12-24' });
    expect(local(dates).map(([s]) => s)).toEqual(['2026-12-10T19:00', '2026-12-17T19:00', '2026-12-24T19:00']);
    const dayBefore = buildSeriesDates(thu10Dec, { freq: 'weekly', until: '2026-12-23' });
    expect(dayBefore).toHaveLength(2);
  });

  it('allows until exactly 6 months after the first date, refuses one day later', () => {
    const dates = buildSeriesDates(thu10Dec, { freq: 'monthly', until: '2027-06-10' });
    expect(dates).toHaveLength(7);
    expectInvalid(
      () => buildSeriesDates(thu10Dec, { freq: 'monthly', until: '2027-06-11' }),
      "A series can't end more than 6 months after its first date.",
    );
  });

  it('clamps the 6-month limit to the end of a shorter month', () => {
    // Mon 31 Aug 2026 + 6 months = 28 Feb 2027 (no 31 Feb).
    const aug31 = { startsAt: new Date('2026-08-31T16:00:00Z'), endsAt: new Date('2026-08-31T18:00:00Z') };
    expect(buildSeriesDates(aug31, { freq: 'biweekly', until: '2027-02-28' }).length).toBeGreaterThan(1);
    expectInvalid(
      () => buildSeriesDates(aug31, { freq: 'biweekly', until: '2027-03-01' }),
      "A series can't end more than 6 months after its first date.",
    );
  });

  it('refuses an until that gives more than 26 dates', () => {
    // Weekly from Thu 10 Dec 2026 until 10 Jun 2027 is 27 Thursdays.
    expectInvalid(() => buildSeriesDates(thu10Dec, { freq: 'weekly', until: '2027-06-10' }), 'A series can have at most 26 dates.');
  });

  it('refuses an until before the first date', () => {
    expectInvalid(
      () => buildSeriesDates(thu10Dec, { freq: 'weekly', until: '2026-12-09' }),
      "The series can't end before its first date.",
    );
  });

  it('refuses a rule with neither count nor until', () => {
    expectInvalid(() => buildSeriesDates(thu10Dec, { freq: 'weekly' }), 'Choose how many dates, or an end date.');
  });

  it('refuses a count below 1 or not a whole number', () => {
    expectInvalid(() => buildSeriesDates(thu10Dec, { freq: 'weekly', count: 0 }), 'Choose how many dates, or an end date.');
    expectInvalid(() => buildSeriesDates(thu10Dec, { freq: 'weekly', count: 2.5 }), 'Choose how many dates, or an end date.');
  });

  it('refuses a malformed until', () => {
    expectInvalid(() => buildSeriesDates(thu10Dec, { freq: 'weekly', until: '2027-02-30' }), 'Choose how many dates, or an end date.');
  });

  it('stops at whichever of count and until comes first', () => {
    expect(buildSeriesDates(thu10Dec, { freq: 'weekly', count: 8, until: '2026-12-24' })).toHaveLength(3);
    expect(buildSeriesDates(thu10Dec, { freq: 'weekly', count: 2, until: '2027-01-31' })).toHaveLength(2);
  });

  it('keeps the length of a multi-day event', () => {
    // Fri 11 Dec 2026 18:00 to Sun 13 Dec 15:00.
    const weekend = { startsAt: new Date('2026-12-11T17:00:00Z'), endsAt: new Date('2026-12-13T14:00:00Z') };
    expect(local(buildSeriesDates(weekend, { freq: 'weekly', count: 2 }))).toEqual([
      ['2026-12-11T18:00', '2026-12-13T15:00'],
      ['2026-12-18T18:00', '2026-12-20T15:00'],
    ]);
  });

  it('keeps the wall-clock end of a multi-day event whose span crosses a clock change', () => {
    // Fri 23 Oct 2026 18:00 CEST to Sun 25 Oct 15:00 CET (summer time ends in between).
    const weekend = { startsAt: new Date('2026-10-23T16:00:00Z'), endsAt: new Date('2026-10-25T14:00:00Z') };
    expect(local(buildSeriesDates(weekend, { freq: 'weekly', count: 2 }))).toEqual([
      ['2026-10-23T18:00', '2026-10-25T15:00'],
      ['2026-10-30T18:00', '2026-11-01T15:00'],
    ]);
  });

  it('keeps the local end time of an event ending after midnight', () => {
    // Sat 12 Dec 2026 22:00 to Sun 13 Dec 02:00.
    const late = { startsAt: new Date('2026-12-12T21:00:00Z'), endsAt: new Date('2026-12-13T01:00:00Z') };
    expect(local(buildSeriesDates(late, { freq: 'weekly', count: 2 }))).toEqual([
      ['2026-12-12T22:00', '2026-12-13T02:00'],
      ['2026-12-19T22:00', '2026-12-20T02:00'],
    ]);
  });

  it('keeps an end at midnight', () => {
    // Sat 12 Dec 2026 20:00 to Sun 13 Dec 00:00.
    const toMidnight = { startsAt: new Date('2026-12-12T19:00:00Z'), endsAt: new Date('2026-12-12T23:00:00Z') };
    expect(local(buildSeriesDates(toMidnight, { freq: 'weekly', count: 2 }))[1]).toEqual(['2026-12-19T20:00', '2026-12-20T00:00']);
  });

  it('accepts the SeriesRule type', () => {
    const rule: SeriesRule = { freq: 'monthly', until: '2027-01-31' };
    expect(buildSeriesDates(thu10Dec, rule)).toHaveLength(2);
  });

  it('keeps 19:00 local across the start of summer time on 28 Mar 2027 (UTC+1 before, UTC+2 after)', () => {
    // Thu 18 Mar 2027 19:00 CET.
    const dates = buildSeriesDates(
      { startsAt: new Date('2027-03-18T18:00:00Z'), endsAt: new Date('2027-03-18T20:00:00Z') },
      { freq: 'weekly', count: 3 },
    );
    expect(local(dates).map(([s]) => s)).toEqual(['2027-03-18T19:00', '2027-03-25T19:00', '2027-04-01T19:00']);
    expect(dates.map((d) => d.startsAt.toISOString())).toEqual([
      '2027-03-18T18:00:00.000Z', // +01:00
      '2027-03-25T18:00:00.000Z', // +01:00
      '2027-04-01T17:00:00.000Z', // +02:00
    ]);
  });

  it('keeps a 01:30 local end on the day summer time starts', () => {
    // Sat 20 Mar 2027 22:00 to Sun 21 Mar 01:30 CET; the next one ends 01:30 CET on 28 Mar, before the jump.
    const late = { startsAt: new Date('2027-03-20T21:00:00Z'), endsAt: new Date('2027-03-21T00:30:00Z') };
    const dates = buildSeriesDates(late, { freq: 'weekly', count: 2 });
    expect(local(dates)).toEqual([
      ['2027-03-20T22:00', '2027-03-21T01:30'],
      ['2027-03-27T22:00', '2027-03-28T01:30'],
    ]);
    expect(dates[1].endsAt.toISOString()).toBe('2027-03-28T00:30:00.000Z');
  });

  it('keeps a 01:30 local start on the day summer time ends', () => {
    // Sun 24 Oct 2027 01:30-01:45 CEST; 31 Oct 01:30 is still CEST (the clocks go back at 03:00).
    const night = { startsAt: new Date('2027-10-23T23:30:00Z'), endsAt: new Date('2027-10-23T23:45:00Z') };
    const dates = buildSeriesDates(night, { freq: 'weekly', count: 2 });
    expect(local(dates)).toEqual([
      ['2027-10-24T01:30', '2027-10-24T01:45'],
      ['2027-10-31T01:30', '2027-10-31T01:45'],
    ]);
    expect(dates.map((d) => d.startsAt.toISOString())).toEqual(['2027-10-23T23:30:00.000Z', '2027-10-30T23:30:00.000Z']);
  });

  it.each([
    ['1st (1st Friday)', '2027-01-01', ['2027-01-01', '2027-02-05', '2027-03-05']],
    ['7th (1st Thursday)', '2027-01-07', ['2027-01-07', '2027-02-04', '2027-03-04']],
    ['8th (2nd Friday)', '2027-01-08', ['2027-01-08', '2027-02-12', '2027-03-12']],
    ['28th (4th Thursday)', '2027-01-28', ['2027-01-28', '2027-02-25', '2027-03-25']],
  ])('monthly from the %s keeps its weekday of the month', (_label, firstDate, expected) => {
    const first = { startsAt: new Date(`${firstDate}T18:00:00Z`), endsAt: new Date(`${firstDate}T20:00:00Z`) };
    const dates = buildSeriesDates(first, { freq: 'monthly', count: 3 });
    expect(local(dates).map(([s]) => s)).toEqual(expected.map((d) => `${d}T19:00`));
  });

  it.each([
    ['Fri 29 Jan 2027', '2027-01-29'],
    ['Sat 30 Jan 2027', '2027-01-30'],
  ])('refuses a monthly series from %s (a 5th weekday)', (_label, firstDate) => {
    const first = { startsAt: new Date(`${firstDate}T18:00:00Z`), endsAt: new Date(`${firstDate}T20:00:00Z`) };
    expectInvalid(() => buildSeriesDates(first, { freq: 'monthly', count: 3 }), "Monthly repeats can't start on a 5th weekday.");
  });
});
