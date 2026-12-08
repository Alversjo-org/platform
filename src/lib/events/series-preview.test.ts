import { describe, expect, it } from 'vitest';
import { seriesPreview } from './series-preview';

// Thursday 10 Dec 2026, 19:00-21:00 Stockholm.
const thursday = { startsDate: '2026-12-10', startsTime: '19:00', endsDate: '2026-12-10', endsTime: '21:00' };

describe('seriesPreview', () => {
  it('is null when the event does not repeat or has no valid start date yet', () => {
    expect(seriesPreview({ ...thursday, repeatFreq: 'none', repeatEnds: 'count', repeatCount: '4', repeatUntil: '' })).toBeNull();
    expect(seriesPreview({ ...thursday, startsDate: '', repeatFreq: 'weekly', repeatEnds: 'count', repeatCount: '4', repeatUntil: '' })).toBeNull();
  });

  it('lists every date of a short series', () => {
    expect(seriesPreview({ ...thursday, repeatFreq: 'weekly', repeatEnds: 'count', repeatCount: '4', repeatUntil: '' }))
      .toEqual({ ok: true, text: '4 dates: 10 Dec, 17 Dec, 24 Dec, 31 Dec' });
  });

  it('shortens a long series to the first dates, an ellipsis and the last date (with its year when it differs)', () => {
    expect(seriesPreview({ ...thursday, repeatFreq: 'weekly', repeatEnds: 'count', repeatCount: '8', repeatUntil: '' }))
      .toEqual({ ok: true, text: '8 dates: 10 Dec, 17 Dec, 24 Dec, 31 Dec, …, 28 Jan 2027' });
  });

  it('works with an end date and with no times', () => {
    expect(seriesPreview({ startsDate: '2026-12-10', startsTime: '', endsDate: '2026-12-11', endsTime: '', repeatFreq: 'biweekly', repeatEnds: 'until', repeatCount: '', repeatUntil: '2027-01-07' }))
      .toEqual({ ok: true, text: '3 dates: 10 Dec, 24 Dec, 7 Jan 2027' });
  });

  it('says 1 date for a single date', () => {
    expect(seriesPreview({ ...thursday, repeatFreq: 'weekly', repeatEnds: 'count', repeatCount: '1', repeatUntil: '' }))
      .toEqual({ ok: true, text: '1 date: 10 Dec' });
  });

  it('shows the reason instead of dates when the rule is refused', () => {
    expect(seriesPreview({ ...thursday, repeatFreq: 'weekly', repeatEnds: 'count', repeatCount: '30', repeatUntil: '' }))
      .toEqual({ ok: false, text: 'A series can have at most 26 dates.' });
    expect(seriesPreview({ ...thursday, startsDate: '2026-12-31', endsDate: '2026-12-31', repeatFreq: 'monthly', repeatEnds: 'count', repeatCount: '3', repeatUntil: '' }))
      .toEqual({ ok: false, text: "Monthly repeats can't start on a 5th weekday." });
    expect(seriesPreview({ ...thursday, repeatFreq: 'weekly', repeatEnds: 'count', repeatCount: '', repeatUntil: '' }))
      .toEqual({ ok: false, text: 'Choose how many dates, or an end date.' });
  });
});
