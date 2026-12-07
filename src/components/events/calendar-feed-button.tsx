'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/**
 * Subscribe to the members' calendar feed. The button is a webcal:// link (phones and desktop
 * calendar apps subscribe from it); on desktop the tooltip also offers the https URL to copy,
 * which is what Google Calendar's "From URL" wants.
 */
export function CalendarFeedButton({ httpsUrl, variant }: { httpsUrl: string; variant: 'phone' | 'desktop' }) {
  const webcalUrl = httpsUrl.replace(/^https?:/, 'webcal:');
  const [copied, setCopied] = useState(false);

  if (variant === 'phone') {
    return (
      <Button variant="outline" className="mt-2 md:hidden" nativeButton={false} render={<a href={webcalUrl} />}>
        Add to my calendar
      </Button>
    );
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(httpsUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy this link', httpsUrl);
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="outline" size="lg" nativeButton={false} render={<a href={webcalUrl} />} />}>
        Add to my calendar
      </TooltipTrigger>
      <TooltipContent className="flex max-w-72 flex-col items-start gap-2 p-3 text-sm">
        <span>Adds every event to your calendar app, kept up to date automatically.</span>
        <span>For Google Calendar: copy the link, then “Other calendars” → “From URL”.</span>
        <Button type="button" size="sm" variant="secondary" className="min-h-11" onClick={copy}>
          {copied ? 'Copied' : 'Copy link'}
        </Button>
      </TooltipContent>
    </Tooltip>
  );
}
