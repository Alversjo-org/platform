export type EventNoticeInput = { title: string; when: string; eventUrl: string };

/** A member's cancelled series dates (each from `formatSeriesDate`) as one `when` for `cancelledNotice`. */
export function joinEventDates(dates: string[]): string {
  return dates.join(', ');
}

/**
 * "<title> on <when> has been cancelled". With 2 or more `dates` (cancelling the rest of a series)
 * the subject stays short ("<title>: N dates cancelled") and the body lists every date, one per line,
 * so a long series never makes an over-long subject.
 */
export function cancelledNotice({ title, when, dates }: EventNoticeInput & { dates?: string[] }): { subject: string; text: string } {
  if (dates && dates.length >= 2) {
    return {
      subject: `${title}: ${dates.length} dates cancelled`,
      text: `These dates of ${title} have been cancelled, so your places are released:\n\n${dates.map((d) => `- ${d}\n`).join('')}\nWe are sorry. If they are brought back, you may hear from us again.\n`,
    };
  }
  return {
    subject: `${title} on ${when} has been cancelled`,
    text: `${title} on ${when} has been cancelled, so your place is released.\n\nWe are sorry. If it is brought back, you may hear from us again.\n`,
  };
}

export function backOnNotice({ title, when, eventUrl }: EventNoticeInput): { subject: string; text: string } {
  return {
    subject: `${title} is back on`,
    text: `Good news: ${title} on ${when} is back on.\n\nYou are not signed up automatically. Sign up again: ${eventUrl}`,
  };
}
