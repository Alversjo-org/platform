import { eq } from 'drizzle-orm';
import Image from 'next/image';
import Link from 'next/link';
import { Suspense } from 'react';
import { signOutAction } from '@/app/actions';
import { getDb, schema } from '@/db';
import { FeedbackDialogProvider } from '@/components/feedback/feedback-dialog';
import { FeedbackTrigger } from '@/components/feedback/feedback-trigger';
import { PagePins } from '@/components/feedback/page-pins';
import { PinMenuItems } from '@/components/feedback/pin-menu-items';
import { DesktopNavLinks, TabBar, type NavItem } from '@/components/nav-links';
import { countFeedbackAttention } from '@/lib/feedback/board';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from 'cn';
import { ROLE_LABELS } from '@/lib/roles/labels';
import { PLATFORM_CONTRIBUTOR_ROLES, hasAnyRole, isMemberAdmin, isPaidMember, isTreasurer, type SessionUser } from '@/lib/session';

export async function loadProfile(userId: string) {
  const db = await getDb();
  const [profile] = await db
    .select({ name: schema.user.name, nickname: schema.user.nickname, image: schema.user.image })
    .from(schema.user)
    .where(eq(schema.user.id, userId));
  return { name: profile?.name ?? '', nickname: profile?.nickname ?? null, image: profile?.image ?? null };
}

/**
 * Desktop nav links, in two groups. `main` holds the pages every paying member uses, most used first,
 * at the left; `staff` holds the role-gated tools, at the right next to the avatar. Unpaid members only
 * get the Manual (the first threshold is a paid membership). Budget stands for all three finance pages.
 */
export function desktopNavItems(user: SessionUser, paid: boolean, feedbackCount = 0): { main: NavItem[]; staff: NavItem[] } {
  const platform = paid && hasAnyRole(user, PLATFORM_CONTRIBUTOR_ROLES);
  return {
    main: [
      ...(paid ? [{ href: '/events', label: 'Events' }, { href: '/map', label: 'Map' }, { href: '/tasks', label: 'Tasks' }, { href: '/wishlist', label: 'Wishlist' }] : []),
      { href: '/wiki', label: 'Manual' },
      ...(paid ? [{ href: '/expenses', label: 'Outlays' }] : []),
      // Everyone paying sees Budget; non-treasurers get an under-construction page there.
      ...(paid || isTreasurer(user) ? [{ href: '/budget', label: 'Budget', also: ['/project-groups', '/fortnox'] }] : []),
    ],
    staff: [
      ...(platform ? [{ href: '/boxes', label: 'Boxes' }, { href: '/feedback', label: 'Feedback board', count: feedbackCount }] : []),
      ...(isMemberAdmin(user) ? [{ href: '/members', label: 'Members' }] : []),
      ...(hasAnyRole(user, ['admin', 'mapper']) ? [{ href: '/map/features', label: 'Edit map' }] : []),
      ...(hasAnyRole(user, ['admin', 'role-admin']) ? [{ href: '/roles', label: 'Roles' }] : []),
    ],
  };
}

/**
 * The feedback board's nav count (New + Needs reply). Only board users (paid, with a platform role)
 * see the board, so nobody else pays for the query.
 */
export async function feedbackAttentionFor(user: SessionUser, paid: boolean): Promise<number> {
  if (!paid || !hasAnyRole(user, PLATFORM_CONTRIBUTOR_ROLES)) return 0;
  return countFeedbackAttention(await getDb());
}

const MENU_TAB: NavItem = { href: '/more', label: 'Menu', menu: true };

/** The phone tab bar: the most used pages, then ☰ for the rest (the Menu page, `/more`). */
export function phoneTabs(paid: boolean): NavItem[] {
  return paid
    ? [{ href: '/events', label: 'Events' }, { href: '/tasks', label: 'Tasks' }, { href: '/wiki', label: 'Manual' }, { href: '/map', label: 'Map' }, MENU_TAB]
    : [{ href: '/wiki', label: 'Manual' }, MENU_TAB];
}

/**
 * The page frame: a backdrop (photo and wash, or plain snow), the floating glass nav on
 * desktop and the tab bar on phones. `theme="dark"` turns the page's tokens to the night
 * palette, whatever the system setting.
 */
export async function AppShell({ user, children, theme = 'light', backdrop, className, tabBar = true }: {
  user: SessionUser;
  children: React.ReactNode;
  theme?: 'light' | 'dark';
  backdrop?: React.ReactNode;
  className?: string;
  /** Off for pages with their own bottom bar on phones (the event page's Sign up). */
  tabBar?: boolean;
}) {
  const { name, nickname, image } = await loadProfile(user.id);
  const paid = await isPaidMember(user);
  const feedbackCount = await feedbackAttentionFor(user, paid);
  // The same rule as canUseFeedbackBoard, from values already loaded.
  const isBoard = paid && hasAnyRole(user, PLATFORM_CONTRIBUTOR_ROLES);
  const displayName = nickname || name || user.email;
  const nav = desktopNavItems(user, paid, feedbackCount);

  return (
    // The running build's git SHA goes with every feedback item ('dev' locally).
    <FeedbackDialogProvider appVersion={process.env.APP_VERSION || 'dev'}>
      <div className={cn('relative flex min-h-svh flex-col text-foreground', theme === 'dark' && 'dark')}>
        {backdrop ?? (
          // Pages without a photo: snow with a soft sun wash at the top.
          <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 bg-snow bg-[radial-gradient(ellipse_at_top,rgb(242_193_78/0.16),transparent_60%)]" />
        )}
        <header className="sticky top-7 z-40 mx-auto mt-7 hidden w-full max-w-[1440px] px-10 md:block">
          <div className="glass flex h-[68px] items-center gap-1 rounded-full p-3">
            <Link href="/" className="flex shrink-0 items-center gap-2.5 pr-[18px]">
              <Image src="/alversjo-logo.png" alt="" width={44} height={44} className="size-11" />
              <span className="font-serif text-[22px] font-bold">Alversjö</span>
            </Link>
            {/* Everyday pages keep their room; the tools group scrolls first when space runs out. */}
            <DesktopNavLinks items={nav.main} className="shrink-0" />
            <div className="min-w-4 flex-1" />
            {nav.staff.length > 0 && (
              <>
                {/* A thin rule, so the role tools read as their own group when the gap is small. */}
                <span aria-hidden className="mx-2 h-7 w-px shrink-0 bg-foreground/15" />
                <DesktopNavLinks items={nav.staff} label="Tools" anchor="nav-tools" />
              </>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger aria-label="Account menu" className="shrink-0 rounded-full">
                <Avatar image={image} name={name} email={user.email} className="size-11 text-sm font-semibold" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <div className="flex items-center gap-2 px-1.5 py-1.5">
                  <Avatar image={image} name={name} email={user.email} className="size-10 text-sm" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{displayName}</p>
                    <p className="truncate text-xs text-muted-foreground" data-feedback-private>{user.email}</p>
                  </div>
                </div>
                {user.roles.length > 0 && (
                  <div className="flex flex-wrap gap-1 px-1.5 py-1">
                    {user.roles.map((r) => <Badge key={r}>{ROLE_LABELS[r]}</Badge>)}
                  </div>
                )}
                <DropdownMenuSeparator />
                <FeedbackTrigger variant="menu" />
                <DropdownMenuItem render={<Link href="/profile" />}>Edit profile</DropdownMenuItem>
                <DropdownMenuItem render={<Link href="/feedback/mine" />}>My feedback</DropdownMenuItem>
                <PinMenuItems isBoard={isBoard} />
                <DropdownMenuItem nativeButton render={<button type="submit" form="sign-out" />} className="w-full">Sign out</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {/* The menu renders in a portal, so its Sign out item submits this form by id. */}
            <form id="sign-out" action={signOutAction} hidden />
          </div>
        </header>
        <main data-feedback-anchor="main" className={cn('mx-auto w-full max-w-[1440px] flex-1 px-4 pt-14 pb-28 md:px-10 md:pt-11 md:pb-16', className)}>
          {children}
        </main>
        {tabBar && <TabBar items={phoneTabs(paid)} />}
      </div>
      {/* Reads ?feedback=<id>, so it needs its own Suspense boundary. */}
      <Suspense fallback={null}><PagePins isBoard={isBoard} /></Suspense>
    </FeedbackDialogProvider>
  );
}
