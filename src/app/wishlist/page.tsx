import Link from 'next/link';
import { Panel } from '@/components/panel';
import { AppShell } from '@/components/app-shell';
import { ConfirmSubmit } from '@/components/events/confirm-submit';
import { Button } from '@/components/ui/button';
import { getDb } from '@/db';
import { listFulfilledPurchaseProjects, listPurchaseProjects } from '@/lib/projects/purchase-service';
import { requirePaidMember } from '@/lib/session';
import { markFulfilledAction, undoFulfilledAction } from './actions';

const day = (d: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Stockholm' }).format(d);

export const dynamic = 'force-dynamic';

export default async function WishlistPage() {
  const user = await requirePaidMember();
  const db = await getDb();
  const [items, fulfilled] = await Promise.all([listPurchaseProjects(db), listFulfilledPurchaseProjects(db)]);
  return (
    <AppShell user={user}>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="font-serif text-[36px] leading-tight font-bold md:text-[52px]">Wishlist</h1>
        <Button nativeButton={false} render={<Link href="/wishlist/new" />}>Add item</Button>
      </div>
      <Panel>
      <p className="mb-4 text-sm text-muted-foreground">Things to get for the land. For problems or ideas about this app, use Feedback in the menu.</p>
      {items.length === 0 && <p className="text-sm text-muted-foreground">Nothing on the wishlist.</p>}
      <ul className="space-y-3">
        {items.map((p) => (
          <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border p-3">
            <div className="min-w-0 flex-1 basis-40">
              <Link href={`/wishlist/${p.slug}`} className="font-medium break-words hover:underline">{p.title}</Link>
              {p.summary && <p className="text-sm break-words text-muted-foreground">{p.summary}</p>}
            </div>
            <ConfirmSubmit
              action={markFulfilledAction} hidden={{ projectId: p.id }} variant="outline"
              label="Got it" title="Got it?" confirmLabel="Got it"
              description={`Mark '${p.title}' as got? It moves to Fulfilled, where you can undo it.`}
            />
          </li>
        ))}
      </ul>
      {fulfilled.length > 0 && (
        <details className="group mt-6">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm font-semibold text-muted-foreground">
            Fulfilled ({fulfilled.length}) <span className="group-open:hidden">↓</span><span className="hidden group-open:inline">↑</span>
          </summary>
          <ul className="mt-2 space-y-3">
            {fulfilled.map(({ project: p, fulfilledAt }) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
                <div className="min-w-0 flex-1 basis-40">
                  <Link href={`/wishlist/${p.slug}`} className="font-medium break-words hover:underline">{p.title}</Link>
                  <p className="text-sm text-muted-foreground">Got <time dateTime={fulfilledAt.toISOString()}>{day(fulfilledAt)}</time></p>
                </div>
                <form action={undoFulfilledAction}>
                  <input type="hidden" name="projectId" value={p.id} />
                  <Button type="submit" variant="outline" className="min-h-11">Undo</Button>
                </form>
              </li>
            ))}
          </ul>
        </details>
      )}
      </Panel>
    </AppShell>
  );
}
