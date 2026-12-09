import Link from 'next/link';
import { FiltersToggle } from '@/components/tasks/filters-toggle';
import { Button } from '@/components/ui/button';
import type { FeedbackLabel } from '@/lib/feedback/board';
import { feedbackHref, type FeedbackBoardQuery } from '@/lib/feedback/board-url';
import { FEEDBACK_KINDS } from '@/lib/feedback/labels';

const field = 'h-8 rounded-md border bg-background px-2 text-sm';
const tab = 'rounded px-3 py-1';

export function FeedbackViewSwitcher({ query }: { query: FeedbackBoardQuery }) {
  return (
    <nav aria-label="Board view" className="inline-flex rounded-md border p-0.5 text-sm">
      {(['kanban', 'list'] as const).map((view) => {
        const current = query.view === view;
        return (
          <Link
            key={view}
            href={feedbackHref({ ...query, view })}
            aria-current={current ? 'page' : undefined}
            className={`${tab} ${current ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}
          >
            {view === 'kanban' ? 'Kanban' : 'List'}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * The view switcher with a Filters button, as on the task board; kind, label, page, "has screenshot"
 * and reporter fold away behind it. The reporter is picked from a card (its name links here), so the
 * panel only shows and clears it.
 */
export function FeedbackFilters({ query, labels, pagePaths, reporterName }: {
  query: FeedbackBoardQuery;
  labels: FeedbackLabel[];
  /** Page paths to suggest (those on the board now). */
  pagePaths: string[];
  /** The filtered reporter's name, when known. */
  reporterName: string | null;
}) {
  return (
    <form method="get" action="/feedback" role="search" aria-label="Filter feedback" className="flex flex-col gap-3">
      {query.view !== 'kanban' && <input type="hidden" name="view" value={query.view} />}
      {query.reporter && <input type="hidden" name="reporter" value={query.reporter} />}
      <FiltersToggle
        id="feedback-filters"
        count={[query.kind, query.label, query.page, query.shot, query.reporter].filter(Boolean).length}
        search={<><FeedbackViewSwitcher query={query} /><div className="flex-1" /></>}
      >
        <label className="flex flex-col gap-1 text-sm">
          Kind
          <select name="kind" defaultValue={query.kind ?? ''} className={field}>
            <option value="">All kinds</option>
            {FEEDBACK_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Label
          <select name="label" defaultValue={query.label ?? ''} className={field}>
            <option value="">All labels</option>
            {labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <label className="flex min-w-40 flex-col gap-1 text-sm">
          Page
          <input name="page" list="feedback-pages" defaultValue={query.page ?? ''} maxLength={500} placeholder="/events" className={field} />
          <datalist id="feedback-pages">{pagePaths.map((p) => <option key={p} value={p} />)}</datalist>
        </label>
        <label className="flex items-center gap-2 pb-1.5 text-sm">
          <input type="checkbox" name="shot" value="1" defaultChecked={!!query.shot} /> Has screenshot
        </label>
        {query.reporter && (
          <span className="flex items-center gap-1 pb-1.5 text-sm">
            Reporter: {reporterName ?? 'one member'}
            <Link href={feedbackHref({ ...query, reporter: undefined })} aria-label="Clear the reporter filter" className="rounded px-1 text-muted-foreground hover:text-foreground">×</Link>
          </span>
        )}
        <div className="flex w-full gap-2">
          <Button type="submit" size="sm">Filter</Button>
          <Button nativeButton={false} size="sm" variant="ghost" render={<Link href={feedbackHref({ view: query.view })} />}>Clear</Button>
        </div>
      </FiltersToggle>
    </form>
  );
}
