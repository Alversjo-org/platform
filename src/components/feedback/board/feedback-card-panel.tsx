import Link from 'next/link';
import {
  addFeedbackLabelAction, addFeedbackLinkAction, clearNeedsReplyAction, mergeFeedbackAction, removeFeedbackLabelAction,
  replyToFeedbackAction, setFeedbackStatusAction,
} from '@/app/feedback/actions';
import { LABEL_PALETTE } from '@/components/tasks/card/card-labels';
import { Button } from '@/components/ui/button';
import type { Feedback } from '@/db/schema';
import type { FeedbackLabel } from '@/lib/feedback/board';
import { describeFeedbackActivity, FEEDBACK_COLUMNS, KIND_LABELS, STATUS_LABELS } from '@/lib/feedback/labels';
import type { BoardFeedbackComment, BoardFeedbackDetail } from '@/lib/feedback/service';
import { chip, FeedbackLabelChip, NeedsReplyBadge } from './feedback-card-body';
import { FeedbackFacts, PageLink, Screenshot, screenshotUrl, stockholmTime } from './feedback-card-facts';
import { MergePicker, type MergeOption } from './merge-picker';

const frame = 'fixed inset-y-0 right-0 z-50 flex w-full flex-col overflow-y-auto bg-background shadow-xl md:w-[520px] md:border-l';
const input = 'h-8 rounded-md border bg-background px-2 text-sm';
const MERGED_PREVIEW = 280;

/** An item merged into this one, with what the board needs to show it. */
export type MergedReport = { feedback: Feedback; reporterName: string };

function Shell({ close, label, children }: { close: string; label: string; children: React.ReactNode }) {
  return (
    <>
      <Link href={close} aria-label="Close feedback" tabIndex={-1} className="fixed inset-0 z-40 hidden bg-black/40 md:block" />
      <aside role="dialog" aria-modal="true" aria-label={label} className={frame}>
        <div className="flex items-center justify-between border-b p-4">
          <h2 className="text-lg font-semibold">Feedback</h2>
          <Link href={close} className="rounded-md border px-3 py-1 text-sm hover:bg-muted">Close</Link>
        </div>
        <div className="flex flex-col gap-5 p-4">{children}</div>
      </aside>
    </>
  );
}

function actorName(a: { actorUserId: string | null; kind: string }, names: Record<string, string>): string {
  if (a.actorUserId) return names[a.actorUserId] ?? 'A member';
  return a.kind === 'screenshot_expired' ? 'The app' : 'Someone';
}

function Id({ id }: { id: string }) {
  return <input type="hidden" name="feedbackId" value={id} />;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2 text-sm">
      <h3 className="font-medium">{title}</h3>
      {children}
    </section>
  );
}

function CommentList({ comments }: { comments: BoardFeedbackComment[] }) {
  if (comments.length === 0) return <p className="text-muted-foreground">No comments yet.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {comments.map((c) => (
        <li key={c.id} className={`rounded-md border p-2 ${c.teamOnly ? 'border-dashed bg-muted/40' : ''}`}>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{c.authorName ?? 'A member'}</span>
            <span>{stockholmTime(c.createdAt)}</span>
            {c.teamOnly && <span className={`${chip}`}>Team only</span>}
          </div>
          <p className="mt-1 whitespace-pre-wrap break-words">{c.body}</p>
        </li>
      ))}
    </ul>
  );
}

function StatusControl({ feedback }: { feedback: Feedback }) {
  if (feedback.status === 'wont_do') {
    return (
      <Section title="Status">
        <p>Won’t do{feedback.wontDoReason && <>: <span className="whitespace-pre-wrap">{feedback.wontDoReason}</span></>}</p>
        <form action={setFeedbackStatusAction}>
          <Id id={feedback.id} />
          <input type="hidden" name="status" value="new" />
          <Button type="submit" size="sm" variant="outline">Restore</Button>
        </form>
      </Section>
    );
  }
  return (
    <Section title="Status">
      <form action={setFeedbackStatusAction} className="flex items-end gap-2">
        <Id id={feedback.id} />
        <select name="status" defaultValue={feedback.status} aria-label="Status" className={input}>
          {FEEDBACK_COLUMNS.map((c) => <option key={c.status} value={c.status}>{c.label}</option>)}
        </select>
        <Button type="submit" size="sm" variant="outline">Move</Button>
      </form>
      <details className="rounded-md border p-2">
        <summary className="cursor-pointer">Won’t do…</summary>
        <form action={setFeedbackStatusAction} className="mt-2 flex flex-col gap-2">
          <Id id={feedback.id} />
          <input type="hidden" name="status" value="wont_do" />
          <label className="flex flex-col gap-1">
            Why not? The member who sent it sees this.
            <textarea name="reason" required maxLength={1000} rows={3} className="rounded-md border bg-background px-2 py-1" />
          </label>
          <div><Button type="submit" size="sm" variant="outline">Mark won’t do</Button></div>
        </form>
      </details>
    </Section>
  );
}

function Labels({ feedbackId, labels, allLabels }: { feedbackId: string; labels: FeedbackLabel[]; allLabels: FeedbackLabel[] }) {
  const on = new Set(labels.map((l) => l.id));
  const addable = allLabels.filter((l) => !on.has(l.id));
  return (
    <Section title="Labels">
      <ul className="flex flex-wrap gap-2">
        {labels.length === 0 && <li className="text-muted-foreground">No labels</li>}
        {labels.map((l) => (
          <li key={l.id} className="flex items-center gap-1">
            <FeedbackLabelChip label={l} />
            <form action={removeFeedbackLabelAction}>
              <Id id={feedbackId} />
              <input type="hidden" name="labelId" value={l.id} />
              <button type="submit" aria-label={`Remove label ${l.name}`} className="rounded px-1 text-muted-foreground hover:text-foreground">×</button>
            </form>
          </li>
        ))}
      </ul>
      {addable.length > 0 && (
        <form action={addFeedbackLabelAction} className="flex items-center gap-2">
          <Id id={feedbackId} />
          <select name="labelId" aria-label="Add a label" className={input}>
            {addable.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          <Button type="submit" size="sm" variant="outline">Add label</Button>
        </form>
      )}
      <details className="rounded-md border p-2">
        <summary className="cursor-pointer">New label</summary>
        <form action={addFeedbackLabelAction} className="mt-2 flex flex-col gap-2">
          <Id id={feedbackId} />
          <input name="name" required maxLength={30} placeholder="Label name" aria-label="Label name" className={input} />
          <fieldset className="flex flex-wrap gap-2">
            <legend className="sr-only">Colour</legend>
            {LABEL_PALETTE.map((c, i) => (
              <label key={c} className="flex items-center">
                <input type="radio" name="color" value={c} defaultChecked={i === 0} className="peer sr-only" />
                <span aria-hidden className="size-6 rounded-full border-2 border-transparent peer-checked:border-foreground peer-focus-visible:ring-2" style={{ backgroundColor: c }} />
                <span className="sr-only">{c}</span>
              </label>
            ))}
          </fieldset>
          <div><Button type="submit" size="sm" variant="outline">Create and add</Button></div>
        </form>
      </details>
    </Section>
  );
}

function MergedReports({ reports, comments }: { reports: MergedReport[]; comments: BoardFeedbackComment[] }) {
  if (reports.length === 0) return null;
  return (
    <Section title={`Merged reports (${reports.length})`}>
      <ul className="flex flex-col gap-3">
        {reports.map(({ feedback: m, reporterName }) => {
          const own = comments.filter((c) => c.feedbackId === m.id);
          return (
            <li key={m.id} className="flex flex-col gap-2 rounded-md border p-2">
              <p className="whitespace-pre-wrap break-words">
                {m.body.length > MERGED_PREVIEW ? `${m.body.slice(0, MERGED_PREVIEW)}…` : m.body}
              </p>
              <p className="text-xs text-muted-foreground">{reporterName} · {KIND_LABELS[m.kind]} · {stockholmTime(m.createdAt)}</p>
              <PageLink pagePath={m.pagePath} feedbackId={m.id} />
              {m.screenshotKey && (
                <a href={screenshotUrl(m.id)} target="_blank" rel="noopener noreferrer" className="underline">Screenshot</a>
              )}
              {own.length > 0 && <CommentList comments={own} />}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

export function FeedbackCardPanel({ detail, merged, allLabels, mergeOptions, actorNames, closeHref, reporterHref, error }: {
  detail: BoardFeedbackDetail | null;
  /** Items merged into this one (from `detail.mergedIds`). */
  merged: MergedReport[];
  allLabels: FeedbackLabel[];
  /** Open items this one can be merged into (itself excluded). */
  mergeOptions: MergeOption[];
  /** Activity actor id -> name. */
  actorNames: Record<string, string>;
  closeHref: string;
  /** The board filtered to this item's reporter. */
  reporterHref: string;
  error?: string;
}) {
  if (!detail) {
    return <Shell close={closeHref} label="Feedback not found"><p>Feedback not found</p></Shell>;
  }
  const { feedback: f } = detail;
  const alert = error && (
    <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-2 text-sm text-destructive">{error}</p>
  );

  // A merged item is off the board; the kept item holds the conversation.
  if (f.mergedIntoId) {
    return (
      <Shell close={closeHref} label="Merged feedback">
        {alert}
        <p className="rounded-md border bg-muted/40 p-2 text-sm">
          Merged into <Link href={`/feedback?card=${encodeURIComponent(f.mergedIntoId)}`} className="underline">another report</Link>.
        </p>
        <p className="whitespace-pre-wrap break-words">{f.body}</p>
        <FeedbackFacts feedback={f} reporterName={detail.reporterName} reporterHref={reporterHref} mapFeatureName={detail.mapFeatureName} />
      </Shell>
    );
  }

  return (
    <Shell close={closeHref} label={`Feedback: ${f.body.slice(0, 60)}`}>
      {alert}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className={`${chip}`}>{KIND_LABELS[f.kind]}</span>
        <span className={`${chip} text-muted-foreground`}>{STATUS_LABELS[f.status]}</span>
        {f.needsReply && (
          <>
            <NeedsReplyBadge />
            <form action={clearNeedsReplyAction}>
              <Id id={f.id} />
              <Button type="submit" size="xs" variant="ghost">Clear</Button>
            </form>
          </>
        )}
      </div>
      <p className="whitespace-pre-wrap break-words">{f.body}</p>
      <FeedbackFacts feedback={f} reporterName={detail.reporterName} reporterHref={reporterHref} mapFeatureName={detail.mapFeatureName} />
      {f.screenshotKey && <Screenshot feedbackId={f.id} />}
      <StatusControl feedback={f} />
      <Labels feedbackId={f.id} labels={detail.labels} allLabels={allLabels} />

      <Section title="Comments">
        <CommentList comments={detail.comments} />
        <form action={replyToFeedbackAction} className="flex flex-col gap-2">
          <Id id={f.id} />
          <textarea name="body" required maxLength={5000} rows={3} aria-label="Reply" placeholder="Write a reply" className="rounded-md border bg-background px-2 py-1" />
          <label className="flex items-center gap-2"><input type="checkbox" name="teamOnly" /> Team only</label>
          {detail.followerCount > 1 && (
            <p className="text-xs text-muted-foreground">Visible to {detail.followerCount} members who reported this, unless Team only.</p>
          )}
          <div><Button type="submit" size="sm" variant="outline">Reply</Button></div>
        </form>
      </Section>

      <MergedReports reports={merged} comments={detail.mergedComments} />

      <Section title="Linked pull requests">
        {detail.links.length === 0 && <p className="text-muted-foreground">None yet.</p>}
        <ul className="flex flex-col gap-1">
          {detail.links.map((l) => (
            <li key={l.id} className="break-all">
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="underline">{l.url}</a>
            </li>
          ))}
        </ul>
        <form action={addFeedbackLinkAction} className="flex items-center gap-2">
          <Id id={f.id} />
          <input type="url" name="url" required maxLength={2000} placeholder="https://github.com/…/pull/1" aria-label="Pull request link" className={`${input} min-w-0 flex-1`} />
          <Button type="submit" size="sm" variant="outline">Add link</Button>
        </form>
      </Section>

      {mergeOptions.length > 0 && (
        <Section title="Merge into…">
          <form action={mergeFeedbackAction} className="flex flex-col gap-2">
            <Id id={f.id} />
            <label htmlFor="merge-into" className="text-muted-foreground">
              A duplicate? Pick the report to keep. This one closes; its reporter follows the kept one.
            </label>
            <MergePicker id="merge-into" name="intoId" options={mergeOptions} />
            <div><Button type="submit" size="sm" variant="outline">Merge</Button></div>
          </form>
        </Section>
      )}

      <Section title="Activity">
        {detail.activity.length === 0 && <p className="text-muted-foreground">Nothing yet.</p>}
        <ul className="flex flex-col gap-1">
          {detail.activity.map((a) => (
            <li key={a.id} className="break-words text-muted-foreground">
              <span className="text-foreground">{actorName(a, actorNames)}</span>{' '}
              {describeFeedbackActivity(a.kind, a.detail)} · {stockholmTime(a.createdAt)}
            </li>
          ))}
        </ul>
      </Section>
    </Shell>
  );
}
