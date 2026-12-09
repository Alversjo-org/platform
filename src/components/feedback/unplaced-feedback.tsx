'use client';

import Link from 'next/link';
import { useSyncExternalStore } from 'react';
import { openPageHref } from '@/lib/feedback/board-url';
import { parseUnplaced, subscribePinPrefs, unplacedSnapshot } from '@/lib/feedback/client/pin-state';

export type UnplacedCandidate = { id: string; title: string; pagePath: string; pinLabel: string | null };

/**
 * "Couldn't find its place": the member's pinned notes that this browser last failed to place on
 * their page (remembered in localStorage by the page's pins, so page views never write to the
 * server). The notes themselves are safe in the list below.
 */
export function UnplacedFeedback({ items }: { items: UnplacedCandidate[] }) {
  const raw = useSyncExternalStore(subscribePinPrefs, unplacedSnapshot, () => null);
  const unplaced = new Set(parseUnplaced(raw));
  const lost = items.filter((i) => unplaced.has(i.id));
  if (lost.length === 0) return null;
  return (
    <section aria-labelledby="unplaced-heading" className="mb-6 space-y-2 rounded-lg border border-dashed p-3">
      <h2 id="unplaced-heading" className="font-semibold">Couldn’t find its place</h2>
      <p className="text-sm text-muted-foreground">
        The page has changed since you pointed at these, so their dots aren’t shown. The notes are still here and the team still sees them.
      </p>
      <ul className="space-y-1 text-sm">
        {lost.map((i) => {
          const href = openPageHref(i.pagePath, i.id);
          return (
            <li key={i.id} className="break-words">
              <span className="font-medium">{i.title}</span>
              <span className="text-muted-foreground">
                {' · '}{i.pinLabel ? `${i.pinLabel} on ` : ''}
                {href ? <Link href={href} className="underline">{i.pagePath}</Link> : i.pagePath}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
