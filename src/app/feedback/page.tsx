import { inArray } from 'drizzle-orm';
import Link from 'next/link';
import { Panel } from '@/components/panel';
import { AppShell } from '@/components/app-shell';
import { FeedbackCardBody } from '@/components/feedback/board/feedback-card-body';
import { FeedbackCardPanel, type MergedReport } from '@/components/feedback/board/feedback-card-panel';
import { FeedbackFilters } from '@/components/feedback/board/feedback-filters';
import { FeedbackKanban } from '@/components/feedback/board/feedback-kanban';
import { FeedbackList } from '@/components/feedback/board/feedback-list';
import { Button } from '@/components/ui/button';
import { getDb, schema } from '@/db';
import { requireFeedbackBoard } from '@/lib/feedback/access';
import { getFeedbackBoard } from '@/lib/feedback/board';
import { feedbackHref, parseFeedbackQuery, toBoardFilters } from '@/lib/feedback/board-url';
import { KIND_LABELS } from '@/lib/feedback/labels';
import { getFeedbackForBoard } from '@/lib/feedback/service';
import { visibleName } from '@/lib/members/privacy';
import { isPublicMember } from '@/lib/session';
import { setFeedbackStatusAction } from './actions';

export const dynamic = 'force-dynamic';

const OPEN = new Set(['new', 'planned', 'doing']);

/** The feedback board: paid members with a platform role only (everyone else gets a 404). */
export default async function FeedbackBoardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireFeedbackBoard();
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const query = parseFeedbackQuery(sp);
  const filters = toBoardFilters(query);
  const filtered = Object.keys(filters).length > 0;
  const cardId = one(sp.card)?.trim() || null;
  const error = one(sp.error);

  const db = await getDb();
  const [board, canWrite, detail] = await Promise.all([
    getFeedbackBoard(db, filters),
    isPublicMember(user.id),
    cardId ? getFeedbackForBoard(db, cardId) : Promise.resolve(null),
  ]);
  const { cards, wontDo, labels } = board;

  // Only when a card is open: what it needs beyond the board (merged-in items, merge targets, activity names).
  const [merged, everything] = detail ? await Promise.all([
    Promise.all(detail.mergedIds.map((id) => getFeedbackForBoard(db, id))),
    // Merge targets come from the whole board, not just the filtered view.
    filtered ? getFeedbackBoard(db, {}) : Promise.resolve(board),
  ]) : [[], board];
  const mergedReports: MergedReport[] = merged.filter((m) => m !== null).map((m) => ({ feedback: m.feedback, reporterName: m.reporterName }));
  const mergeOptions = detail ? everything.cards
    .filter((c) => c.id !== detail.feedback.id && OPEN.has(c.status))
    .map((c) => ({ id: c.id, label: `${KIND_LABELS[c.kind]}: ${c.bodyPreview.split('\n')[0].slice(0, 80)} (${c.reporterName})` })) : [];
  const actorIds = [...new Set((detail?.activity ?? []).map((a) => a.actorUserId).filter((id): id is string => !!id))];
  const actors = actorIds.length
    ? await db.select({ id: schema.user.id, name: schema.user.name, nickname: schema.user.nickname, isPublicMember: schema.user.isPublicMember })
      .from(schema.user).where(inArray(schema.user.id, actorIds))
    : [];
  // As elsewhere on the board: name or nickname, never the email.
  const actorNames = Object.fromEntries(actors.map((a) => [a.id, visibleName({ id: a.id, roles: [] }, { ...a, email: '' })]));

  const hrefs = Object.fromEntries([...cards, ...wontDo].map((c) => [c.id, feedbackHref(query, c.id)]));
  const closeHref = feedbackHref(query);
  const pagePaths = [...new Set([...cards, ...wontDo].map((c) => c.pagePath))].sort();
  const reporterName = query.reporter ? [...cards, ...wontDo][0]?.reporterName ?? null : null;

  return (
    <AppShell user={user}>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="font-serif text-[36px] leading-tight font-bold md:text-[52px]">Feedback</h1>
      </div>
      <Panel>
      {!canWrite && (
        <p className="-mt-2 mb-4 text-sm text-muted-foreground">You&apos;ll be asked to show your name the first time you change something here.</p>
      )}
      {!cardId && error && (
        <p role="alert" className="mb-4 rounded-md border border-destructive/50 bg-destructive/10 p-2 text-sm text-destructive">{error}</p>
      )}
      <div className="mb-4">
        <FeedbackFilters query={query} labels={labels} pagePaths={pagePaths} reporterName={reporterName} />
      </div>
      {query.view === 'kanban' ? <FeedbackKanban cards={cards} hrefs={hrefs} /> : <FeedbackList cards={cards} hrefs={hrefs} />}
      {cards.length === 0 && wontDo.length === 0 && filtered && (
        <p className="mt-4 text-sm">
          Nothing matches these filters. <Link href={feedbackHref({ view: query.view })} className="underline">Show everything</Link>
        </p>
      )}

      <details className="mt-8 rounded-xl border p-3">
        <summary className="cursor-pointer font-medium">Won’t do <span className="text-sm font-normal text-muted-foreground">({wontDo.length})</span></summary>
        {wontDo.length === 0 && <p className="mt-2 text-sm text-muted-foreground">Nothing here.</p>}
        <ul className="mt-3 flex flex-col gap-2">
          {wontDo.map((c) => (
            <li key={c.id} className="flex items-start gap-3">
              <div className="min-w-0 flex-1"><FeedbackCardBody card={c} href={hrefs[c.id]} /></div>
              <form action={setFeedbackStatusAction}>
                <input type="hidden" name="feedbackId" value={c.id} />
                <input type="hidden" name="status" value="new" />
                <Button type="submit" size="sm" variant="outline">Restore</Button>
              </form>
            </li>
          ))}
        </ul>
      </details>
      </Panel>

      {cardId && (
        <FeedbackCardPanel
          detail={detail}
          merged={mergedReports}
          allLabels={labels}
          mergeOptions={mergeOptions}
          actorNames={actorNames}
          closeHref={closeHref}
          reporterHref={detail ? feedbackHref({ view: query.view, reporter: detail.feedback.reporterUserId }) : closeHref}
          error={error}
        />
      )}
    </AppShell>
  );
}
