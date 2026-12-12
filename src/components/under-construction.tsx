import { Panel } from '@/components/panel';
import { AppShell } from '@/components/app-shell';
import type { SessionUser } from '@/lib/session';

/** What everyone but the people building a feature sees in its place. */
export function UnderConstruction({ user, title }: { user: SessionUser; title: string }) {
  return (
    <AppShell user={user} className="md:px-20">
      <h1 className="mb-4 font-serif text-[36px] leading-tight font-bold md:text-[52px]">{title}</h1>
      <Panel><p className="text-muted-foreground">This page is under construction. It will open up when it is ready.</p></Panel>
    </AppShell>
  );
}
