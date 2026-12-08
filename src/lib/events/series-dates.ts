// Pure and client-safe: used by the server (creating a series) and by the form's live preview.
import { combineStockholmDateAndTime, splitStockholmDateAndTime } from '@/lib/timezone';

export const SERIES_MAX_DATES = 26;
export const SERIES_MAX_MONTHS = 6;

export type SeriesRule = { freq: 'weekly' | 'biweekly' | 'monthly'; count?: number; until?: string /* yyyy-mm-dd, Stockholm */ };

export class InvalidSeriesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidSeriesError';
  }
}

type Ymd = { y: number; m: number; d: number }; // m is 1-12

// Calendar-only arithmetic on a "yyyy-mm-dd" date. Date.UTC is used purely as a day-number calendar
// (no time zone, no time of day); the wall-clock time is re-attached in Stockholm terms afterwards.
function parseYmd(s: string): Ymd | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!match) return null;
  const [y, m, d] = [+match[1], +match[2], +match[3]];
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return { y, m, d };
}

function fromUtcCalendar(date: Date): Ymd {
  return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
}

function formatYmd({ y, m, d }: Ymd): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function addDays(date: Ymd, days: number): Ymd {
  return fromUtcCalendar(new Date(Date.UTC(date.y, date.m - 1, date.d + days)));
}

function daysBetween(from: Ymd, to: Ymd): number {
  return Math.round((Date.UTC(to.y, to.m - 1, to.d) - Date.UTC(from.y, from.m - 1, from.d)) / 86_400_000);
}

function weekday({ y, m, d }: Ymd): number {
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Adds whole calendar months, clamping the day to the end of a shorter month (31 Aug + 6 months = 28/29 Feb). */
function addMonths(date: Ymd, months: number): Ymd {
  const index = date.y * 12 + (date.m - 1) + months;
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return { y, m, d: Math.min(date.d, daysInMonth(y, m)) };
}

/** The `n`th (1-4) given weekday of a month. */
function nthWeekdayOfMonth(y: number, m: number, day: number, n: number): Ymd {
  const firstOfMonth = { y, m, d: 1 };
  const offset = (day - weekday(firstOfMonth) + 7) % 7;
  return { y, m, d: 1 + offset + (n - 1) * 7 };
}

const compareYmd = (a: Ymd, b: Ymd) => formatYmd(a).localeCompare(formatYmd(b));

/**
 * Builds the dates of a repeating event, the first date included, in Europe/Stockholm wall-clock terms:
 * every date starts at the same local time as the first, and ends the same number of local days later
 * at the same local end time (so summer-time changes never shift an event by an hour).
 *
 * - weekly / biweekly: every 7 / 14 calendar days.
 * - monthly: the same weekday and week of the month as the first date ("2nd Thursday"); a first date that
 *   is the 5th such weekday of its month is refused.
 * - `count` is the total number of dates (first included); `until` (yyyy-mm-dd, Stockholm) is inclusive.
 *   With both, the series stops at whichever comes first.
 *
 * Limits: at most SERIES_MAX_DATES dates, and no date more than SERIES_MAX_MONTHS months after the first.
 * "More than 6 months after" means after the Stockholm calendar day first date + 6 calendar months (same
 * day of month, clamped to the month's last day): from 10 Dec 2026 a date on 10 Jun 2027 is allowed,
 * 11 Jun 2027 is not. Rules that break a limit are refused, never silently shortened.
 *
 * A local time that doesn't exist on a given date (02:00-02:59 on the spring clock-change day) is shifted
 * forward by the hour (02:30 becomes 03:30); one that occurs twice (02:00-02:59 on the autumn clock-change
 * day) is its first occurrence, in summer time. Both follow `stockholmWallClockToUtc`.
 */
export function buildSeriesDates(first: { startsAt: Date; endsAt: Date }, rule: SeriesRule): { startsAt: Date; endsAt: Date }[] {
  const start = splitStockholmDateAndTime(first.startsAt);
  const end = splitStockholmDateAndTime(first.endsAt);
  const firstDay = parseYmd(start.date)!;
  const endDayOffset = daysBetween(firstDay, parseYmd(end.date)!);

  const hasCount = rule.count !== undefined;
  const hasUntil = rule.until !== undefined;
  const until = hasUntil ? parseYmd(rule.until!) : null;
  if ((!hasCount && !hasUntil) || (hasCount && (!Number.isInteger(rule.count) || rule.count! < 1)) || (hasUntil && !until)) {
    throw new InvalidSeriesError('Choose how many dates, or an end date.');
  }
  if (hasCount && rule.count! > SERIES_MAX_DATES) {
    throw new InvalidSeriesError(`A series can have at most ${SERIES_MAX_DATES} dates.`);
  }
  const limit = addMonths(firstDay, SERIES_MAX_MONTHS);
  const tooLate = `A series can't end more than ${SERIES_MAX_MONTHS} months after its first date.`;
  if (until) {
    if (compareYmd(until, firstDay) < 0) throw new InvalidSeriesError("The series can't end before its first date.");
    if (compareYmd(until, limit) > 0) throw new InvalidSeriesError(tooLate);
  }

  let nthDay: (i: number) => Ymd;
  if (rule.freq === 'monthly') {
    const week = Math.ceil(firstDay.d / 7);
    if (week === 5) throw new InvalidSeriesError("Monthly repeats can't start on a 5th weekday.");
    const day = weekday(firstDay);
    nthDay = (i) => {
      const month = addMonths({ ...firstDay, d: 1 }, i);
      return nthWeekdayOfMonth(month.y, month.m, day, week);
    };
  } else {
    const step = rule.freq === 'weekly' ? 7 : 14;
    nthDay = (i) => addDays(firstDay, i * step);
  }

  const days: Ymd[] = [];
  for (let i = 0; ; i++) {
    if (hasCount && days.length === rule.count) break;
    const day = nthDay(i);
    if (until && compareYmd(day, until) > 0) break;
    if (compareYmd(day, limit) > 0) throw new InvalidSeriesError(tooLate);
    if (days.length === SERIES_MAX_DATES) throw new InvalidSeriesError(`A series can have at most ${SERIES_MAX_DATES} dates.`);
    days.push(day);
  }

  return days.map((day) => ({
    startsAt: combineStockholmDateAndTime(formatYmd(day), start.time),
    endsAt: combineStockholmDateAndTime(formatYmd(addDays(day, endDayOffset)), end.time),
  }));
}
