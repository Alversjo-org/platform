'use client';

import { Menu } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from 'cn';

/**
 * `count` shows as a small badge when above 0 (e.g. feedback waiting for the board). `menu` marks the
 * phone's narrow ☰ tab, which lights up on every page without a tab of its own.
 */
export type NavItem = { href: string; label: string; also?: string[]; count?: number; menu?: true };

function isActive(pathname: string, item: NavItem): boolean {
  return [item.href, ...(item.also ?? [])].some((h) => (h === '/' ? pathname === '/' : pathname === h || pathname.startsWith(`${h}/`)));
}

/** The links inside the desktop nav pill. */
export function DesktopNavLinks({ items, label = 'Main', anchor = 'nav', className }: { items: NavItem[]; label?: string; anchor?: string; className?: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} data-feedback-anchor={anchor} className={cn('flex min-w-0 items-center gap-1 overflow-x-auto', className)}>
      {items.map((item) => {
        const active = isActive(pathname, item);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'rounded-full px-3 py-3 text-[15px] xl:px-4 font-medium whitespace-nowrap text-foreground/80 transition-colors hover:bg-accent hover:text-foreground',
              active && 'bg-accent text-foreground',
            )}
          >
            {item.label}
            {(item.count ?? 0) > 0 && (
              <>
                <span aria-hidden className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
                  {item.count}
                </span>
                <span className="sr-only">, {item.count} to look at</span>
              </>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

/** The phone tab bar. Pages that aren't a tab of their own light up the ☰ Menu tab. */
export function TabBar({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  const menuHref = items.find((i) => i.menu)?.href;
  const activeTab = items.find((i) => !i.menu && isActive(pathname, i))?.href ?? menuHref;
  return (
    <nav
      aria-label="Main"
      data-feedback-anchor="tabbar"
      className="glass fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 flex h-16 items-center gap-0.5 rounded-full p-1 md:hidden"
    >
      {items.map((item) => {
        const active = item.href === activeTab;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            aria-label={item.menu ? item.label : undefined}
            className={cn(
              'flex h-14 items-center justify-center rounded-full text-sm text-foreground/80',
              item.menu ? 'w-12 shrink-0' : 'min-w-0 flex-1',
              active && 'bg-accent font-semibold text-foreground',
            )}
          >
            {item.menu ? <Menu aria-hidden className="size-5" /> : item.label}
          </Link>
        );
      })}
    </nav>
  );
}
