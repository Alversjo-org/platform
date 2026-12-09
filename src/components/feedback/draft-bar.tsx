'use client';

import { Camera, MapPin, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';

/**
 * Shown on every page while a Feedback draft is put aside ("parked") so the member can go to the
 * page they mean: point at something there, take a screenshot of it, or open the draft. Sits just
 * above the phone tab bar; bottom right on desktop. Part of the feedback UI, so it is never in a
 * screenshot and can't be pointed at.
 */
export function DraftBar({ staffPage, onPoint, onScreenshot, onOpen, onClose }: {
  /** Staff pages are text only: no pointing or screenshots there. */
  staffPage: boolean;
  onPoint: () => void;
  onScreenshot: () => void;
  onOpen: (trigger: HTMLElement) => void;
  onClose: () => void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  // The bar appears in place of the dialog, so focus moves to it.
  useEffect(() => { first.current?.focus(); }, []);
  return (
    <div
      data-feedback-ui
      role="region"
      aria-label="Feedback draft"
      className="glass fixed inset-x-4 bottom-[calc(max(1rem,env(safe-area-inset-bottom))+4.75rem)] z-40 flex flex-col gap-2 rounded-2xl p-3 shadow-lg md:inset-x-auto md:right-6 md:bottom-6 md:w-96"
    >
      <div className="flex items-start gap-2">
        <p className="flex-1 text-sm">
          {staffPage
            ? 'Your feedback draft. Pointing and screenshots are off on staff pages.'
            : 'Your feedback draft. Go to the page you mean, then point at it or take a screenshot.'}
        </p>
        <button type="button" onClick={onClose} aria-label="Put the draft away" className="-m-1 rounded p-1 text-muted-foreground hover:text-foreground">
          <X aria-hidden className="size-4" />
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {!staffPage && (
          <>
            <Button ref={first} type="button" size="sm" onClick={onPoint}><MapPin aria-hidden /> Point here</Button>
            <Button type="button" size="sm" variant="outline" onClick={onScreenshot}><Camera aria-hidden /> Screenshot</Button>
          </>
        )}
        <Button ref={staffPage ? first : undefined} type="button" size="sm" variant="ghost" onClick={(e) => onOpen(e.currentTarget)}>
          Open draft
        </Button>
      </div>
    </div>
  );
}
