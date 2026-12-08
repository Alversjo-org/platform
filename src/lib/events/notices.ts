export type EventNoticeInput = { title: string; when: string; eventUrl: string };

/** A member's cancelled series dates (each from `formatSeriesDate`) as one `when` for `cancelledNotice`. */
export function joinEventDates(dates: string[]): string {
  return dates.join(', ');
}

export function cancelledNotice({ title, when }: EventNoticeInput): { subject: string; text: string } {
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
