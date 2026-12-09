import Link from 'next/link';
import type { Feedback } from '@/db/schema';
import { mapPointHref, openPageHref } from '@/lib/feedback/board-url';

export const stockholmTime = (d: Date) => d.toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', dateStyle: 'medium', timeStyle: 'short' });

export const screenshotUrl = (feedbackId: string) => `/feedback/screenshots/${encodeURIComponent(feedbackId)}`;

/**
 * "Open page" (showing this item's pin) when the stored path is a same-site path; the path
 * itself as text otherwise.
 */
export function PageLink({ pagePath, feedbackId }: { pagePath: string; feedbackId: string }) {
  const href = openPageHref(pagePath, feedbackId);
  return (
    <span className="flex flex-wrap items-center gap-2">
      <code className="break-all text-xs">{pagePath}</code>
      {href && <Link href={href} className="underline">Open page</Link>}
    </span>
  );
}

export function Screenshot({ feedbackId }: { feedbackId: string }) {
  return (
    <a href={screenshotUrl(feedbackId)} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-md border">
      {/* A private route, served per request: next/image would try to optimise it. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={screenshotUrl(feedbackId)} alt="Screenshot sent with this feedback" className="w-full" />
    </a>
  );
}

/** Reporter, when, page, device, app version, and the pin if one was set. */
export function FeedbackFacts({ feedback, reporterName, reporterHref, mapFeatureName }: {
  feedback: Feedback; reporterName: string; reporterHref: string; mapFeatureName: string | null;
}) {
  const rows: Array<[string, React.ReactNode]> = [
    ['Reporter', <Link key="r" href={reporterHref} className="underline" title="Show only this member's feedback">{reporterName}</Link>],
    ['Sent', stockholmTime(feedback.createdAt)],
    ['Page', <span key="p" className="flex flex-col gap-0.5">{feedback.pageTitle && <span>{feedback.pageTitle}</span>}<PageLink pagePath={feedback.pagePath} feedbackId={feedback.id} /></span>],
    ['Device', (
      <span key="d" className="flex flex-col gap-0.5">
        <span>{feedback.viewportW} × {feedback.viewportH} at {feedback.dpr}×</span>
        <span className="break-words text-xs text-muted-foreground">{feedback.userAgent}</span>
      </span>
    )],
    ['App version', <code key="v" className="text-xs">{feedback.appVersion}</code>],
  ];
  if (feedback.anchor) rows.push(['Pointing at', feedback.anchor.label]);
  if (feedback.mapLat !== null && feedback.mapLon !== null) {
    rows.push(['On the map', (
      <span key="m" className="flex flex-col gap-0.5">
        {mapFeatureName && <span>{mapFeatureName}</span>}
        {/* The members' map, not the mapper-only feature page: every board user can open it. */}
        <Link href={mapPointHref(feedback.mapLat, feedback.mapLon)} className="underline">
          {feedback.mapLat.toFixed(5)}, {feedback.mapLon.toFixed(5)}
        </Link>
      </span>
    )]);
  }
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="min-w-0">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
