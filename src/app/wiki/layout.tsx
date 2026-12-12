import { Panel } from '@/components/panel';
import { AppShell } from '@/components/app-shell';
import { PageTreeNav } from '@/components/wiki/page-tree-nav';
import { getDb } from '@/db';
import { hasAnyRole, requireUser, WIKI_EDITOR_ROLES } from '@/lib/session';
import { getPageTree } from '@/lib/wiki/page-service';

export const dynamic = 'force-dynamic';

// Members only: the proxy sends logged-out visitors to /login, and requireUser backs that up.
export default async function WikiLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const tree = await getPageTree(await getDb());
  const canEdit = hasAnyRole(user, WIKI_EDITOR_ROLES); // a private editor is asked for consent when they start
  return (
    <AppShell user={user}>
      <div className="grid gap-6 md:grid-cols-[14rem_1fr]">
        <aside><Panel className="p-4 md:p-4"><PageTreeNav tree={tree} canEdit={canEdit} /></Panel></aside>
        <Panel className="min-w-0">{children}</Panel>
      </div>
    </AppShell>
  );
}
