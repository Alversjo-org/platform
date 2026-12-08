const TIME_ZONE = 'Europe/Stockholm';

function stockholmPartsAt(instant: Date): Record<string, string> {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(instant).reduce<Record<string, string>>((acc, p) => { acc[p.type] = p.value; return acc; }, {});
}

function stockholmOffsetMinutesAt(instant: Date): number {
  const p = stockholmPartsAt(instant);
  const asIfUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return (asIfUtc - instant.getTime()) / 60_000;
}

const DAY_MS = 86_400_000;

/**
 * Converts a "YYYY-MM-DDTHH:mm" wall-clock value (as produced by a `datetime-local` input) meant as Europe/Stockholm time into the UTC instant it refers to.
 *
 * Each offset in force around that day (the day before, the day itself, the day after) is tried, and one that the
 * resulting instant really has is used, so times next to a clock change (e.g. 01:30 on 28 Mar 2027 or 31 Oct 2027)
 * come out right. Special cases on clock-change days:
 * - a nonexistent time (02:00-02:59 when the clocks jump 02:00 to 03:00) is shifted forward by the jump:
 *   02:30 becomes 03:30 CEST;
 * - an ambiguous time (02:00-02:59 when the clocks go back 03:00 to 02:00, so it occurs twice) is the first
 *   occurrence, still in summer time: 02:30 becomes 02:30 CEST (00:30Z).
 */
export function stockholmWallClockToUtc(wallClock: string): Date {
  const naiveUtcGuess = new Date(`${wallClock}:00.000Z`).getTime();
  const offsetBefore = stockholmOffsetMinutesAt(new Date(naiveUtcGuess - DAY_MS));
  const candidates = [offsetBefore, stockholmOffsetMinutesAt(new Date(naiveUtcGuess)), stockholmOffsetMinutesAt(new Date(naiveUtcGuess + DAY_MS))];
  // The larger offset gives the earlier instant, so an ambiguous time resolves to its first occurrence.
  for (const offset of [...new Set(candidates)].sort((a, b) => b - a)) {
    const instant = new Date(naiveUtcGuess - offset * 60_000);
    if (stockholmOffsetMinutesAt(instant) === offset) return instant;
  }
  // No offset fits: the time falls in a spring-forward gap. Reading it with the offset from before the jump
  // lands the same distance past the jump (02:30 CET = 03:30 CEST).
  return new Date(naiveUtcGuess - offsetBefore * 60_000);
}

/** Formats a UTC instant as its Europe/Stockholm wall clock, as "YYYY-MM-DDTHH:mm" (for a `datetime-local` input value). */
export function utcToStockholmWallClock(date: Date): string {
  const p = stockholmPartsAt(date);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Combines a "YYYY-MM-DD" date with an optional "HH:mm" time (both Europe/Stockholm) into the UTC instant. No time defaults to midnight. */
export function combineStockholmDateAndTime(date: string, time: string | null): Date {
  return stockholmWallClockToUtc(`${date}T${time || '00:00'}`);
}

/** Splits a UTC instant into its Europe/Stockholm date and time-of-day; a stored midnight is reported as a date-only value (time: null). */
export function splitStockholmDateAndTime(instant: Date): { date: string; time: string | null } {
  const [date, time] = utcToStockholmWallClock(instant).split('T');
  return { date, time: time === '00:00' ? null : time };
}
