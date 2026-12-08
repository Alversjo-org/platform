import { describe, expect, it } from 'vitest';
import { cancelledNotice, joinEventDates } from './notices';

const eventUrl = 'https://example.org/events/knitting';
const notice = (dates: string[]) => cancelledNotice({ title: 'Knitting evening', when: joinEventDates(dates), dates, eventUrl });

describe('cancelledNotice', () => {
  it('keeps the single-date wording unchanged', () => {
    const one = notice(['Thu 10 Dec 19:00–20:30']);
    expect(one.subject).toBe('Knitting evening on Thu 10 Dec 19:00–20:30 has been cancelled');
    expect(one.text).toBe('Knitting evening on Thu 10 Dec 19:00–20:30 has been cancelled, so your place is released.\n\nWe are sorry. If it is brought back, you may hear from us again.\n');
    expect(cancelledNotice({ title: 'Knitting evening', when: 'Thu 10 Dec, 19:00–20:30', eventUrl })).toEqual({
      subject: 'Knitting evening on Thu 10 Dec, 19:00–20:30 has been cancelled',
      text: 'Knitting evening on Thu 10 Dec, 19:00–20:30 has been cancelled, so your place is released.\n\nWe are sorry. If it is brought back, you may hear from us again.\n',
    });
  });

  it('uses a short subject for 2 dates and lists both in the body', () => {
    const two = notice(['Thu 10 Dec 19:00–20:30', 'Thu 17 Dec 19:00–20:30']);
    expect(two.subject).toBe('Knitting evening: 2 dates cancelled');
    expect(two.text).toContain('Thu 10 Dec 19:00–20:30');
    expect(two.text).toContain('Thu 17 Dec 19:00–20:30');
  });

  it('keeps the subject short for 26 dates and lists every date in the body', () => {
    const dates = Array.from({ length: 26 }, (_, i) => `Thu ${i + 1} Dec 19:00–20:30`);
    const many = notice(dates);
    expect(many.subject).toBe('Knitting evening: 26 dates cancelled');
    expect(many.subject.length).toBeLessThan(100);
    for (const date of dates) expect(many.text).toContain(`- ${date}\n`);
  });
});
