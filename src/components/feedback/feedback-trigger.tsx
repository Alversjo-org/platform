'use client';

import { useFeedbackDialog } from '@/components/feedback/feedback-dialog';
import { DropdownMenuItem, DropdownMenuShortcut } from '@/components/ui/dropdown-menu';

/**
 * Opens the Feedback dialog. `menu` is the first item of the desktop avatar menu; `row` is the row
 * on the phone's Menu page (styled like the links around it). The `f` key opens it anywhere.
 */
export function FeedbackTrigger({ variant }: { variant: 'menu' | 'row' }) {
  const { openFeedback } = useFeedbackDialog();
  if (variant === 'menu') {
    // The menu closes as the dialog opens, so focus goes back to the avatar button, not this item.
    return (
      <DropdownMenuItem onClick={() => openFeedback(null)}>
        Send feedback
        {/* The f key opens it from anywhere; the old header button's tooltip used to say so. */}
        <DropdownMenuShortcut aria-hidden>F</DropdownMenuShortcut>
      </DropdownMenuItem>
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
