import { describe, expect, it } from 'vitest';
import { combineStockholmDateAndTime, splitStockholmDateAndTime, stockholmWallClockToUtc, utcToStockholmWallClock } from './timezone';

describe('timezone', () => {
  it('converts a summer (CEST, UTC+2) Stockholm wall clock to UTC', () => {
    expect(stockholmWallClockToUtc('2027-06-20T18:00').toISOString()).toBe('2027-06-20T16:00:00.000Z');
  });

  it('converts a winter (CET, UTC+1) Stockholm wall clock to UTC', () => {
    expect(stockholmWallClockToUtc('2027-01-15T18:00').toISOString()).toBe('2027-01-15T17:00:00.000Z');
  });

  it('formats a UTC instant back as its Stockholm wall clock (summer)', () => {
    expect(utcToStockholmWallClock(new Date('2027-06-20T16:00:00.000Z'))).toBe('2027-06-20T18:00');
  });

  it('formats a UTC instant back as its Stockholm wall clock (winter)', () => {
    expect(utcToStockholmWallClock(new Date('2027-01-15T17:00:00.000Z'))).toBe('2027-01-15T18:00');
  });

  it('round-trips a wall clock through UTC and back, across the DST boundary', () => {
    for (const wallClock of ['2027-06-20T18:00', '2027-01-15T18:00', '2027-03-28T03:30', '2027-10-31T03:30']) {
      expect(utcToStockholmWallClock(stockholmWallClockToUtc(wallClock))).toBe(wallClock);
    }
  });

  it('combineStockholmDateAndTime defaults to midnight when no time is given', () => {
    expect(combineStockholmDateAndTime('2027-06-20', null).toISOString()).toBe('2027-06-19T22:00:00.000Z'); // 00:00 CEST = 22:00 UTC the day before
  });

  it('combineStockholmDateAndTime uses the given time when present', () => {
    expect(combineStockholmDateAndTime('2027-06-20', '18:00').toISOString()).toBe('2027-06-20T16:00:00.000Z');
  });

  it('splitStockholmDateAndTime returns a null time for a stored midnight (a date-only event)', () => {
    expect(splitStockholmDateAndTime(new Date('2027-06-19T22:00:00.000Z'))).toEqual({ date: '2027-06-20', time: null });
  });

  it('splitStockholmDateAndTime returns the time for a non-midnight instant', () => {
    expect(splitStockholmDateAndTime(new Date('2027-06-20T16:00:00.000Z'))).toEqual({ date: '2027-06-20', time: '18:00' });
  });

  describe('clock-change days', () => {
    it('converts 01:30 on the day summer time starts (28 Mar 2027, still CET) to 00:30Z', () => {
      expect(stockholmWallClockToUtc('2027-03-28T01:30').toISOString()).toBe('2027-03-28T00:30:00.000Z');
    });

    it('converts 01:30 on the days summer time ends (still CEST) to 23:30Z the day before', () => {
      expect(stockholmWallClockToUtc('2026-10-25T01:30').toISOString()).toBe('2026-10-24T23:30:00.000Z');
      expect(stockholmWallClockToUtc('2027-10-31T01:30').toISOString()).toBe('2027-10-30T23:30:00.000Z');
    });

    it('shifts a nonexistent time (02:30 on 28 Mar 2027, clocks jump 02:00 to 03:00) forward to 03:30 CEST', () => {
      expect(stockholmWallClockToUtc('2027-03-28T02:30').toISOString()).toBe('2027-03-28T01:30:00.000Z');
      expect(utcToStockholmWallClock(stockholmWallClockToUtc('2027-03-28T02:30'))).toBe('2027-03-28T03:30');
    });

    it('resolves an ambiguous time (02:30 on 31 Oct 2027, occurs twice) to its first occurrence, in CEST', () => {
      expect(stockholmWallClockToUtc('2027-10-31T02:30').toISOString()).toBe('2027-10-31T00:30:00.000Z');
      expect(stockholmWallClockToUtc('2026-10-25T02:30').toISOString()).toBe('2026-10-25T00:30:00.000Z');
    });

    it('leaves times either side of the changes unchanged', () => {
      expect(stockholmWallClockToUtc('2027-03-28T00:30').toISOString()).toBe('2027-03-27T23:30:00.000Z');
      expect(stockholmWallClockToUtc('2027-03-28T03:30').toISOString()).toBe('2027-03-28T01:30:00.000Z');
      expect(stockholmWallClockToUtc('2027-10-31T00:30').toISOString()).toBe('2027-10-30T22:30:00.000Z');
      expect(stockholmWallClockToUtc('2027-10-31T03:30').toISOString()).toBe('2027-10-31T02:30:00.000Z');
    });
  });
});
