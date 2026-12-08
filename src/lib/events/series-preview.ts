// Pure and client-safe: the create form's live "8 dates: 10 Dec, 17 Dec, …" line.
import { combineStockholmDateAndTime } from '@/lib/timezone';
import { readRepeatRule, trySeriesDates } from './event-form';

export type SeriesPreviewInput = {
  startsDate: string; startsTime: string; endsDate: string; endsTime: string;
  repeatFreq: string; repeatEnds: string; repeatCount: string; repeatUntil: string;
};

/** Dates listed in full up to this many; longer series show the first few, "…" and the last date. */
const LIST_ALL_UP_TO = 6;
const SHOW_FIRST = 4;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function toInstant(date: string, time: string): Date | null {
  if (!DATE_RE.test(date)) return null;
  const instant = combineStockholmDateAndTime(date, TIME_RE.test(time) ? time : null);
  return Number.isNaN(instant.getTime()) ? null : instant;
}

const dayMonth = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short' });
const year = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', year: 'numeric' });

/**
 * The preview line for the "Repeats" fields, computed with the same rules the server uses
 * (buildSeriesDates). Null when the event doesn't repeat or has no valid start date yet; `ok: false`
 * carries the reason a rule is refused, to show instead of the dates. Never throws.
 */
export function seriesPreview(input: SeriesPreviewInput): { ok: boolean; text: string } | null {
  const read = readRepeatRule(input);
  if ('rule' in read && read.rule === null) return null;
  const startsAt = toInstant(input.startsDate, input.startsTime);
  if (!startsAt) return null;
  if ('error' in read) return { ok: false, text: read.error };

  const endsAt = toInstant(input.endsDate, input.endsTime);
  // Only the start dates are listed; an end that is missing or not after the start is the date fields' problem.
  const series = trySeriesDates({ startsAt, endsAt: endsAt && endsAt > startsAt ? endsAt : startsAt }, read.rule!);
  if ('error' in series) return { ok: false, text: series.error };

  const firstYear = year.format(startsAt);
  const label = (d: Date) => (year.format(d) === firstYear ? dayMonth.format(d) : `${dayMonth.format(d)} ${year.format(d)}`);
  const starts = series.dates.map((d) => d.startsAt);
  const shown = starts.length <= LIST_ALL_UP_TO
    ? starts.map(label)
    : [...starts.slice(0, SHOW_FIRST).map(label), '…', label(starts[starts.length - 1])];
  return { ok: true, text: `${starts.length} ${starts.length === 1 ? 'date' : 'dates'}: ${shown.join(', ')}` };
}
