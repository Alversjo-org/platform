import { AppShell } from '@/components/app-shell';
import { ConfirmSubmit } from '@/components/events/confirm-submit';
import { Pill } from '@/components/pill';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { getDb } from '@/db';
import type { FeedbackStatus } from '@/db/schema';
import { KIND_LABELS, STATUS_LABELS } from '@/lib/feedback/labels';
import { listMyFeedback, type MyFeedbackItem, type VisibleComment } from '@/lib/feedback/service';
import { requireUser } from '@/lib/session';
import { commentOnMyFeedbackAction, withdrawFeedbackAction } from '../actions';

export const dynamic = 'force-dynamic';

const day = (d: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Stockholm' }).format(d);

const STATUS_TONE: Record<FeedbackStatus, 'plain' | 'good' | 'sun' | 'muted'> = {
  new: 'muted', planned: 'plain', doing: 'sun', done: 'good', wont_do: 'muted',
};

const firstLine = (body: string) => body.split('\n').find((l) => l.trim() !== '')?.trim() ?? '';
/** Everything after the first non-empty line, so the first line is not shown twice. */
const rest = (body: string) => {
  const lines = body.split('\n');
  const i = lines.findIndex((l) => l.trim() !== '');
  return lines.slice(i + 1).join('\n').trim();
};

/** Any signed-in member: their own feedback and the replies to it. */
export default async function MyFeedbackPage({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  const user = await requireUser();
  const { error } = await searchParams;
  const items = await listMyFeedback(await getDb(), user.id);
  return (
    <AppShell user={user}>
      <h1 className="mb-4 text-xl font-semibold">My feedback</h1>
      {typeof error === 'string' && error && <p role="alert" className="mb-4 text-sm text-destructive">{error}</p>}
      {items.length === 0 && (
        <p className="text-sm text-muted-foreground">Nothing yet. Use Feedback in the menu to tell us what’s wrong or what you’d like.</p>
      )}
      <ul className="space-y-3">
        {items.map((item) => <MyFeedbackCard key={item.id} item={item} />)}
      </ul>
    </AppShell>
  );
}

function MyFeedbackCard({ item }: { item: MyFeedbackItem }) {
  return (
    <li className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={STATUS_TONE[item.effectiveStatus]}>{STATUS_LABELS[item.effectiveStatus]}</Pill>
        <span className="text-sm font-medium">{KIND_LABELS[item.kind]}</span>
        <span className="text-xs break-all text-muted-foreground">
          {item.pagePath} · <time dateTime={item.createdAt.toISOString()}>{day(item.createdAt)}</time>
        </span>
      </div>
      <p className="font-medium break-words">{firstLine(item.body)}</p>
      {rest(item.body) && <p className="text-sm break-words whitespace-pre-wrap text-ink-soft">{rest(item.body)}</p>}
      {item.merged && <p className="text-sm text-muted-foreground">Merged with a similar report</p>}
      {item.effectiveStatus === 'wont_do' && item.wontDoReason && (
        <p className="text-sm break-words whitespace-pre-wrap"><span className="font-semibold">Why not: </span>{item.wontDoReason}</p>
      )}
      {item.hasScreenshot && (
        <a href={`/feedback/screenshots/${item.id}`} target="_blank" rel="noreferrer" className="block w-fit">
          {/* eslint-disable-next-line @next/next/no-img-element -- served by an authenticated route, not /images */}
          <img src={`/feedback/screenshots/${item.id}`} alt="Your screenshot" loading="lazy" className="max-h-40 rounded border" />
        </a>
      )}
      {item.replies.length > 0 && (
        <ul className="space-y-2">
          {item.replies.map((r) => <Reply key={r.id} reply={r} />)}
        </ul>
      )}
      <NotFoundPlaceSection />
      <form action={commentOnMyFeedbackAction} className="space-y-2">
        <input type="hidden" name="feedbackId" value={item.id} />
        <Textarea name="body" required maxLength={5000} rows={2} aria-label="Add a comment" placeholder="Add a comment" />
        <Button type="submit" variant="outline" className="min-h-11">Comment</Button>
      </form>
      {item.status === 'new' && !item.merged && (
        <ConfirmSubmit
          action={withdrawFeedbackAction} hidden={{ feedbackId: item.id }} variant="outline"
          label="Withdraw" title="Withdraw this feedback?" confirmLabel="Withdraw"
          description="The team will no longer see it. This can’t be undone."
        />
      )}
    </li>
  );
}

function Reply({ reply }: { reply: VisibleComment }) {
  return (
    <li className="rounded-md bg-forest/5 p-2 text-sm">
      <p className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="font-semibold text-ink">{reply.fromTeam ? (reply.authorName ?? 'A member') : 'You'}</span>
        {reply.fromTeam && <Pill tone="plain">Team</Pill>}
        <time dateTime={reply.createdAt.toISOString()}>{day(reply.createdAt)}</time>
      </p>
      <p className="break-words whitespace-pre-wrap">{reply.body}</p>
    </li>
  );
}

/** Task 16 adds "Couldn't find its place" here. Renders nothing until then. */
function NotFoundPlaceSection() {
  return null;
}
