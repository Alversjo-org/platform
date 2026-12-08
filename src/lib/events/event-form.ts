import type { UpsertEventDetailsInput } from './details-service';
import { parseEventDetailsForm } from './parse-details-form';
import { buildSeriesDates, InvalidSeriesError, type SeriesRule } from './series-dates';

export type EventFormValues = {
  title: string;
  summary: string;
  body: string;
  projectGroupId: string | null;
  details: Omit<UpsertEventDetailsInput, 'projectId' | 'onlineUrl'> & { onlineUrl: string | null };
  areaIds: string[];
  /** How the event repeats (create form only); null for a one-off event. Already checked with buildSeriesDates. */
  repeat: SeriesRule | null;
};

export type EventFormField = 'title' | 'startsDate' | 'endsDate' | 'capacity' | 'signup' | 'onlineUrl' | 'repeat' | 'form';
export type EventFormErrors = Partial<Record<EventFormField, string>>;
export type EventFormRaw = Record<string, string | string[]>;

export type ParseEventFormResult =
  | { ok: true; value: EventFormValues }
  | { ok: false; errors: EventFormErrors; raw: EventFormRaw };

export const TITLE_MAX_LENGTH = 200;
export const END_AFTER_START_MESSAGE = 'The end must be after the start.';
export const CAPACITY_MESSAGE = "Enter a capacity of 1 or more, or choose 'No limit'.";
export const SIGNUP_ORDER_MESSAGE = 'Sign-up must open before it closes.';
export const ONLINE_URL_MAX_LENGTH = 500;
export const ONLINE_URL_MESSAGE = 'Enter a full link starting with https:// (or http://), or leave it empty.';

/** Fields that may be submitted more than once and are always returned as a list in `raw`. */
const LIST_FIELDS = new Set(['areaIds']);

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const WALL_CLOCK_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/;

function isCalendarDate(value: string): boolean {
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

function isWallClock(value: string): boolean {
  const m = WALL_CLOCK_RE.exec(value);
  return !!m && isCalendarDate(m[1]) && TIME_RE.test(m[2]);
}

/** A web link a member can open: http(s) only, so a `javascript:` link can never end up on the page. */
export function isWebLink(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

const REPEAT_FREQS = ['weekly', 'biweekly', 'monthly'] as const;
export const REPEAT_ENDS_MESSAGE = 'Choose how many dates, or an end date.';

/**
 * Reads the "Repeats" / "Ends" fields into a rule (null = does not repeat), or an error message.
 * The rule's limits are checked later against the start date with buildSeriesDates.
 */
export function readRepeatRule(fields: { repeatFreq: string; repeatEnds: string; repeatCount: string; repeatUntil: string }): { rule: SeriesRule | null } | { error: string } {
  const { repeatFreq, repeatEnds, repeatCount, repeatUntil } = fields;
  if (repeatFreq === '' || repeatFreq === 'none') return { rule: null };
  const freq = REPEAT_FREQS.find((f) => f === repeatFreq);
  if (!freq) return { error: 'Choose how often the event repeats.' };
  if (repeatEnds === 'until') {
    return isCalendarDate(repeatUntil) ? { rule: { freq, until: repeatUntil } } : { error: REPEAT_ENDS_MESSAGE };
  }
  const count = Number(repeatCount);
  return repeatCount !== '' && Number.isInteger(count) && count >= 1 ? { rule: { freq, count } } : { error: REPEAT_ENDS_MESSAGE };
}

/** The dates of a series as buildSeriesDates makes them, or the reason the rule is refused (never throws). */
export function trySeriesDates(first: { startsAt: Date; endsAt: Date }, rule: SeriesRule): { dates: { startsAt: Date; endsAt: Date }[] } | { error: string } {
  try {
    return { dates: buildSeriesDates(first, rule) };
  } catch (e) {
    if (e instanceof InvalidSeriesError) return { error: e.message };
    throw e;
  }
}

function text(fd: FormData, name: string): string {
  const v = fd.get(name);
  return typeof v === 'string' ? v.trim() : '';
}

/** Every submitted field as strings (files are skipped), so a form can be re-rendered exactly as it was sent. */
export function formDataToRaw(fd: FormData): EventFormRaw {
  const raw: EventFormRaw = {};
  for (const name of new Set(fd.keys())) {
    if (name.startsWith('$ACTION')) continue; // Next.js server-action bookkeeping fields
    const values = fd.getAll(name).filter((v): v is string => typeof v === 'string');
    raw[name] = LIST_FIELDS.has(name) || values.length > 1 ? values : (values[0] ?? '');
  }
  return raw;
}

/**
 * Validates the whole create/edit event form before anything is written. Never throws:
 * returns either the parsed values or per-field errors plus the raw input to re-fill the form.
 */
export function parseEventForm(fd: FormData): ParseEventFormResult {
  const errors: EventFormErrors = {};

  const title = text(fd, 'title');
  if (title === '') errors.title = 'Enter a title.';
  else if (title.length > TITLE_MAX_LENGTH) errors.title = `Keep the title to ${TITLE_MAX_LENGTH} characters or fewer.`;

  const startsDate = text(fd, 'startsDate');
  const startsTime = text(fd, 'startsTime');
  const endsDate = text(fd, 'endsDate');
  const endsTime = text(fd, 'endsTime');
  if (startsDate === '') errors.startsDate = 'Enter a start date.';
  else if (!isCalendarDate(startsDate)) errors.startsDate = 'Enter a valid start date.';
  else if (startsTime !== '' && !TIME_RE.test(startsTime)) errors.startsDate = 'Enter a valid start time (HH:MM).';
  if (endsDate === '') errors.endsDate = 'Enter an end date.';
  else if (!isCalendarDate(endsDate)) errors.endsDate = 'Enter a valid end date.';
  else if (endsTime !== '' && !TIME_RE.test(endsTime)) errors.endsDate = 'Enter a valid end time (HH:MM).';

  if (fd.get('capacityMode') === 'limited') {
    const capacity = Number(text(fd, 'capacity'));
    if (text(fd, 'capacity') === '' || !Number.isInteger(capacity) || capacity < 1) errors.capacity = CAPACITY_MESSAGE;
  }

  const signupOpens = text(fd, 'signupOpensAt');
  const signupCloses = text(fd, 'signupClosesAt');
  if ((signupOpens !== '' && !isWallClock(signupOpens)) || (signupCloses !== '' && !isWallClock(signupCloses))) {
    errors.signup = 'Enter the sign-up window as a valid date and time.';
  }

  const priceKr = text(fd, 'priceKr');
  if (priceKr !== '' && !(Number.isFinite(Number(priceKr)) && Number(priceKr) >= 0)) {
    errors.form = 'Enter a price of 0 or more.';
  }

  const onlineUrl = text(fd, 'onlineUrl');
  if (onlineUrl.length > ONLINE_URL_MAX_LENGTH) errors.onlineUrl = `Keep the online link to ${ONLINE_URL_MAX_LENGTH} characters or fewer.`;
  else if (onlineUrl !== '' && !isWebLink(onlineUrl)) errors.onlineUrl = ONLINE_URL_MESSAGE;

  const repeatRead = readRepeatRule({
    repeatFreq: text(fd, 'repeatFreq'), repeatEnds: text(fd, 'repeatEnds'), repeatCount: text(fd, 'repeatCount'), repeatUntil: text(fd, 'repeatUntil'),
  });
  if ('error' in repeatRead) errors.repeat = repeatRead.error;
  const repeat = 'rule' in repeatRead ? repeatRead.rule : null;

  if (!errors.startsDate && !errors.endsDate && !errors.signup) {
    // Inputs are well-formed here, so the existing details parser cannot produce invalid dates.
    const details = parseEventDetailsForm(fd);
    if (details.endsAt.getTime() <= details.startsAt.getTime()) errors.endsDate = END_AFTER_START_MESSAGE;
    if (details.signupOpensAt && details.signupClosesAt && details.signupOpensAt.getTime() >= details.signupClosesAt.getTime()) {
      errors.signup = SIGNUP_ORDER_MESSAGE;
    }
    // Refuse a series that breaks a limit before anything is written (the same check the server repeats).
    if (repeat && !errors.endsDate) {
      const series = trySeriesDates(details, repeat);
      if ('error' in series) errors.repeat = series.error;
    }
    if (Object.keys(errors).length === 0) {
      const projectGroupId = text(fd, 'projectGroupId');
      return {
        ok: true,
        value: {
          title,
          summary: text(fd, 'summary'),
          body: text(fd, 'body'),
          projectGroupId: projectGroupId === '' ? null : projectGroupId,
          details: { ...details, onlineUrl: onlineUrl === '' ? null : onlineUrl },
          areaIds: [...new Set(fd.getAll('areaIds').filter((v): v is string => typeof v === 'string' && v !== ''))],
          repeat,
        },
      };
    }
  }

  return { ok: false, errors, raw: formDataToRaw(fd) };
}

/** What a create/edit event form action returns to `useActionState`: errors plus the input to re-fill every field. */
export type EventFormState = { errors?: EventFormErrors; raw?: EventFormRaw };
