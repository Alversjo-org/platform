import { describe, expect, it } from 'vitest';
import { parseEventForm } from './event-form';

function form(fields: Record<string, string | string[]>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const item of Array.isArray(v) ? v : [v]) fd.append(k, item);
  }
  return fd;
}

const base = { title: 'Sauna evening', startsDate: '2027-06-20', endsDate: '2027-06-21', capacityMode: 'unlimited' };

describe('parseEventForm', () => {
  it('parses a valid form into title, details and areas', () => {
    const result = parseEventForm(form({
      ...base, summary: ' Warm ', body: 'Bring a towel', projectGroupId: 'g1',
      startsTime: '18:00', endsTime: '21:00', priceKr: '50', areaIds: ['a1', 'a2'],
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({ title: 'Sauna evening', summary: 'Warm', body: 'Bring a towel', projectGroupId: 'g1', areaIds: ['a1', 'a2'] });
    expect(result.value.details.startsAt.toISOString()).toBe('2027-06-20T16:00:00.000Z');
    expect(result.value.details.endsAt.toISOString()).toBe('2027-06-21T19:00:00.000Z');
    expect(result.value.details.priceSek).toBe(5000);
    expect(result.value.details.hasCapacityLimit).toBe(false);
  });

  it('maps an empty project group to null', () => {
    const result = parseEventForm(form({ ...base, projectGroupId: '' }));
    expect(result.ok && result.value.projectGroupId).toBeNull();
  });

  it('rejects an end before the start', () => {
    const result = parseEventForm(form({ ...base, startsDate: '2027-06-21', endsDate: '2027-06-20' }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.endsDate).toBe('The end must be after the start.');
  });

  it('rejects an end equal to the start (date-only, same day)', () => {
    const result = parseEventForm(form({ ...base, endsDate: base.startsDate }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.endsDate).toBe('The end must be after the start.');
  });

  it('accepts a same-day event when the end time is after the start time', () => {
    const result = parseEventForm(form({ ...base, endsDate: base.startsDate, startsTime: '18:00', endsTime: '20:00' }));
    expect(result.ok).toBe(true);
  });

  it('rejects an invalid date string without throwing', () => {
    expect(() => parseEventForm(form({ ...base, startsDate: 'not-a-date' }))).not.toThrow();
    const result = parseEventForm(form({ ...base, startsDate: 'not-a-date', endsDate: '2027-02-30' }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.startsDate).toBeTruthy();
    expect(result.errors.endsDate).toBeTruthy();
  });

  it('rejects missing dates and an invalid time', () => {
    const missing = parseEventForm(form({ title: 'X', capacityMode: 'unlimited' }));
    expect(!missing.ok && missing.errors.startsDate && missing.errors.endsDate).toBeTruthy();
    const badTime = parseEventForm(form({ ...base, startsTime: '25:99' }));
    expect(!badTime.ok && badTime.errors.startsDate).toBeTruthy();
  });

  it('rejects an empty or over-long title', () => {
    const empty = parseEventForm(form({ ...base, title: '   ' }));
    expect(!empty.ok && empty.errors.title).toBeTruthy();
    const long = parseEventForm(form({ ...base, title: 'x'.repeat(201) }));
    expect(!long.ok && long.errors.title).toBeTruthy();
    expect(parseEventForm(form({ ...base, title: 'x'.repeat(200) })).ok).toBe(true);
  });

  it('applies the capacity rule: limited needs a whole number of 1 or more', () => {
    for (const capacity of ['', '0', '-3', '2.5', 'abc']) {
      const result = parseEventForm(form({ ...base, capacityMode: 'limited', capacity }));
      expect(!result.ok && result.errors.capacity).toBe("Enter a capacity of 1 or more, or choose 'No limit'.");
    }
    const ok = parseEventForm(form({ ...base, capacityMode: 'limited', capacity: '12' }));
    expect(ok.ok && ok.value.details.capacity).toBe(12);
  });

  it('rejects a sign-up window that does not open before it closes', () => {
    const result = parseEventForm(form({ ...base, signupOpensAt: '2027-06-10T12:00', signupClosesAt: '2027-06-01T12:00' }));
    expect(!result.ok && result.errors.signup).toBe('Sign-up must open before it closes.');
    const invalid = parseEventForm(form({ ...base, signupOpensAt: 'soon' }));
    expect(!invalid.ok && invalid.errors.signup).toBeTruthy();
    const onlyOne = parseEventForm(form({ ...base, signupClosesAt: '2027-06-19T12:00' }));
    expect(onlyOne.ok).toBe(true);
  });

  it('rejects a negative or non-numeric price as a form error', () => {
    const result = parseEventForm(form({ ...base, priceKr: '-5' }));
    expect(!result.ok && result.errors.form).toBeTruthy();
  });

  it('returns raw with every submitted field on error (areas as a list)', () => {
    const fields = {
      ...base, endsDate: '2027-06-19', summary: 'S', body: 'Long body\nwith lines', projectGroupId: 'g1',
      startsTime: '10:00', endsTime: '12:00', capacity: '', signupOpensAt: '2027-06-01T10:00', signupClosesAt: '',
      priceKr: '10', priceNote: 'cash', contactNote: 'ask', showSignupsToParticipants: 'on', areaIds: ['a1'],
      onlineUrl: 'https://meet.jit.si/alversjo',
    };
    const result = parseEventForm(form(fields));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.raw).toEqual(fields);
  });

  describe('online link', () => {
    it('accepts an https link and trims it', () => {
      const result = parseEventForm(form({ ...base, onlineUrl: '  https://meet.jit.si/alversjo  ' }));
      expect(result.ok).toBe(true);
      expect(result.ok && result.value.details.onlineUrl).toBe('https://meet.jit.si/alversjo');
    });

    it('maps an empty or missing link to null', () => {
      const empty = parseEventForm(form({ ...base, onlineUrl: '   ' }));
      expect(empty.ok && empty.value.details.onlineUrl).toBeNull();
      const missing = parseEventForm(form(base));
      expect(missing.ok && missing.value.details.onlineUrl).toBeNull();
    });

    it.each([
      ['a javascript: link', 'javascript:alert(1)'],
      ['a link without a scheme', 'meet.jit.si/x'],
      ['a link of 501 characters', `https://meet.jit.si/${'a'.repeat(501 - 'https://meet.jit.si/'.length)}`],
    ])('rejects %s with errors.onlineUrl and keeps it in raw', (_, onlineUrl) => {
      const result = parseEventForm(form({ ...base, onlineUrl }));
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.errors.onlineUrl).toBeTruthy();
      expect(result.raw.onlineUrl).toBe(onlineUrl);
    });

    it('accepts a link of exactly 500 characters', () => {
      const url = `https://meet.jit.si/${'a'.repeat(500 - 'https://meet.jit.si/'.length)}`;
      expect(url).toHaveLength(500);
      expect(parseEventForm(form({ ...base, onlineUrl: url })).ok).toBe(true);
    });
  });
  describe('repeat', () => {
    // Thursday 10 Dec 2026, 19:00-21:00 Stockholm.
    const thursday = { ...base, startsDate: '2026-12-10', endsDate: '2026-12-10', startsTime: '19:00', endsTime: '21:00' };

    it('is null when the event does not repeat (or the field is missing)', () => {
      const none = parseEventForm(form({ ...thursday, repeatFreq: 'none', repeatEnds: 'count', repeatCount: '8' }));
      expect(none.ok && none.value.repeat).toBeNull();
      const missing = parseEventForm(form(thursday));
      expect(missing.ok && missing.value.repeat).toBeNull();
    });

    it('parses a weekly rule that ends after N times', () => {
      const result = parseEventForm(form({ ...thursday, repeatFreq: 'weekly', repeatEnds: 'count', repeatCount: '4', repeatUntil: '2027-01-31' }));
      expect(result.ok && result.value.repeat).toEqual({ freq: 'weekly', count: 4 });
    });

    it('parses a rule that ends on a date', () => {
      const result = parseEventForm(form({ ...thursday, repeatFreq: 'biweekly', repeatEnds: 'until', repeatCount: '4', repeatUntil: '2027-01-31' }));
      expect(result.ok && result.value.repeat).toEqual({ freq: 'biweekly', until: '2027-01-31' });
    });

    it.each([
      ['more than 26 dates', { repeatFreq: 'weekly', repeatEnds: 'count', repeatCount: '30' }, 'A series can have at most 26 dates.'],
      ['monthly from a 5th Thursday', { startsDate: '2026-12-31', endsDate: '2026-12-31', repeatFreq: 'monthly', repeatEnds: 'count', repeatCount: '3' }, "Monthly repeats can't start on a 5th weekday."],
      ['an end date more than 6 months on', { repeatFreq: 'weekly', repeatEnds: 'until', repeatUntil: '2027-06-11' }, "A series can't end more than 6 months after its first date."],
      ['a missing count', { repeatFreq: 'weekly', repeatEnds: 'count', repeatCount: '' }, 'Choose how many dates, or an end date.'],
      ['a non-numeric count', { repeatFreq: 'weekly', repeatEnds: 'count', repeatCount: 'lots' }, 'Choose how many dates, or an end date.'],
      ['a missing end date', { repeatFreq: 'weekly', repeatEnds: 'until', repeatUntil: '' }, 'Choose how many dates, or an end date.'],
    ])('refuses %s with errors.repeat and the message, without throwing', (_, fields, message) => {
      const fd = form({ ...thursday, ...fields });
      expect(() => parseEventForm(fd)).not.toThrow();
      const result = parseEventForm(fd);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.errors.repeat).toBe(message);
    });

    it('refuses an unknown frequency', () => {
      const result = parseEventForm(form({ ...thursday, repeatFreq: 'daily', repeatEnds: 'count', repeatCount: '3' }));
      expect(!result.ok && result.errors.repeat).toBeTruthy();
    });

    it('keeps the repeat fields in raw on error', () => {
      const fields = { ...thursday, title: '', repeatFreq: 'weekly', repeatEnds: 'until', repeatCount: '8', repeatUntil: '2027-01-28' };
      const result = parseEventForm(form(fields));
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.raw).toEqual(fields);
    });
  });
});
