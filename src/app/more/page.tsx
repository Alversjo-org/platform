import Link from 'next/link';
import { signOutAction } from '@/app/actions';
import { AppShell, feedbackAttentionFor, loadProfile } from '@/components/app-shell';
import { FeedbackTrigger } from '@/components/feedback/feedback-trigger';
import { HideNotesRow } from '@/components/feedback/pin-menu-items';
import { Avatar } from '@/components/ui/avatar';
import { menuGroups, type MenuRow } from '@/components/menu-groups';
import { ROLE_LABELS } from '@/lib/roles/labels';
import { isPaidMember, requireUser } from '@/lib/session';

export const dynamic = 'force-dynamic';


function Group({ title, rows, children }: { title: string | null; rows: MenuRow[]; children?: React.ReactNode }) {
  if (rows.length === 0 && !children) return null;
  return (
    <section className="flex flex-col gap-3">
      {title && <h2 className="text-xs font-semibold tracking-[0.08em] text-ink-soft uppercase">{title}</h2>}
      <div className="flex flex-col rounded-[28px] bg-white/75 py-2 shadow-[0_4px_24px_rgb(0_0_0/0.06)]">
        {children}
        {rows.map((r) => (
          <Link key={r.href} href={r.href} className="flex min-h-12 items-center gap-3 px-[18px] py-3">
            <span className="text-base font-semibold text-ink">{r.label}</span>
            <span className="ml-auto truncate text-sm text-ink-soft">{r.hint}</span>
            <span aria-hidden className="text-ink-soft">›</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

/** The phone's Menu page (☰): everything that isn't a tab. Contents: `menuGroups`. */
export default async function MorePage() {
  const user = await requireUser();
  const { name, nickname, image } = await loadProfile(user.id);
  const paid = await isPaidMember(user);
  const feedbackCount = await feedbackAttentionFor(user, paid);
  const roles = user.roles.map((r) => ROLE_LABELS[r]).join(' · ');

  return (
    <AppShell user={user} backdrop={<div aria-hidden className="fixed inset-0 -z-10 bg-[#f3efe6]" />}>
      <div className="mx-auto flex max-w-xl flex-col gap-6">
        <div className="flex items-center gap-4">
          <Avatar image={image} name={name} email={user.email} className="size-14 text-base" />
          <div className="min-w-0">
            <h1 className="truncate font-serif text-[28px] leading-tight font-bold">{nickname || name || <span data-feedback-private>{user.email}</span>}</h1>
            <p className="truncate text-sm text-ink-soft">{roles || <span data-feedback-private>{user.email}</span>}</p>
          </div>
        </div>
        {menuGroups(user, paid, feedbackCount).map((g) => (
          <Group key={g.title ?? 'home'} title={g.title} rows={g.rows}>
            {g.app && <><FeedbackTrigger variant="row" /><HideNotesRow /></>}
          </Group>
        ))}
        <form action={signOutAction}>
          <button type="submit" className="min-h-12 w-full rounded-full border border-ghost-border bg-ghost px-5 text-[15px] font-semibold text-ink">
            Sign out
          </button>
        </form>
      </div>
    </AppShell>
  );
}
