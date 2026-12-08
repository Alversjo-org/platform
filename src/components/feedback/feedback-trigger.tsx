'use client';

import { useFeedbackDialog } from '@/components/feedback/feedback-dialog';

/**
 * Opens the Feedback dialog. `nav` is the button in the desktop header; `row` is the row on the
 * phone's More page (styled like the links around it).
 */
export function FeedbackTrigger({ variant }: { variant: 'nav' | 'row' }) {
  const { openFeedback } = useFeedbackDialog();
  if (variant === 'nav') {
    return (
      <button
        type="button"
        onClick={(e) => openFeedback(e.currentTarget)}
        className="shrink-0 rounded-full px-4 py-3 text-[15px] font-medium whitespace-nowrap text-foreground/80 transition-colors hover:bg-accent hover:text-foreground"
      >
        Feedback
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={(e) => openFeedback(e.currentTarget)}
      className="flex min-h-12 w-full items-center gap-3 px-[18px] py-3 text-left"
    >
      <span className="text-base font-semibold text-ink">Feedback on the app</span>
      <span className="ml-auto truncate text-sm text-ink-soft">Tell us</span>
      <span aria-hidden className="text-ink-soft">›</span>
    </button>
  );
}
