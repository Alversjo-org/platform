'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Dialog, DialogPopup, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import type { WikiPageTreeNode } from '@/lib/wiki/page-service';
import { defaultOpenIds, findPathBySlugCandidates } from '@/lib/wiki/tree';

const STORAGE_KEY = 'manual-tree-open';
const DEFAULT_ICON = '📄';

/** The slug segment of /wiki/<slug>, as it appears in the URL (maybe percent-encoded or non-ASCII). */
function currentSlugFrom(pathname: string): string | null {
  return pathname.match(/^\/wiki\/([^/]+)/)?.[1] ?? null;
}

// The page whose ancestors were last unfolded on arrival (shared by the phone and desktop copies of the nav).
let revealedFor: string | null = null;

type Saved = { open: string[]; closed: string[] };

const EMPTY: Saved = { open: [], closed: [] };
const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}
// The raw string is the snapshot (stable between changes); the server render sees ''.
function getRaw(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}
function parseSaved(raw: string): Saved {
  try {
    const o = (JSON.parse(raw || '{}') ?? {}) as Partial<Saved>;
    const strings = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : []);
    return { open: strings(o.open), closed: strings(o.closed) };
  } catch {
    return EMPTY;
  }
}
function writeSaved(next: Saved) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // storage unavailable: the fold state just won't persist
  }
  listeners.forEach((l) => l());
}

function Branch({ nodes, open, currentId, onToggle }: {
  nodes: WikiPageTreeNode[];
  open: Set<string>;
  currentId: string | null;
  onToggle: (id: string) => void;
}) {
  return (
    <ul className="space-y-0.5 pl-3 first:pl-0">
      {nodes.map((n) => {
        const hasChildren = n.children.length > 0;
        const isOpen = open.has(n.id);
        const isCurrent = n.id === currentId;
        return (
          <li key={n.id}>
            <div className={`flex items-center gap-1 rounded-md ${isCurrent ? 'bg-muted font-medium' : ''}`}>
              {hasChildren ? (
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-label={`Show sub-pages of ${n.title}`}
                  onClick={() => onToggle(n.id)}
                  className="flex size-6 shrink-0 items-center justify-center rounded text-xs text-muted-foreground hover:text-foreground"
                >
                  <span aria-hidden className={`inline-block transition-transform ${isOpen ? 'rotate-90' : ''}`}>▸</span>
                </button>
              ) : (
                <span className="size-6 shrink-0" aria-hidden />
              )}
              <Link
                href={`/wiki/${n.slug}`}
                aria-current={isCurrent ? 'page' : undefined}
                className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-sm hover:underline"
              >
                <span aria-hidden>{n.icon ?? DEFAULT_ICON}</span>
                <span className="truncate">{n.title}</span>
              </Link>
            </div>
            {hasChildren && isOpen && <Branch nodes={n.children} open={open} currentId={currentId} onToggle={onToggle} />}
          </li>
        );
      })}
    </ul>
  );
}

function NavBody({ tree, canEdit }: { tree: WikiPageTreeNode[]; canEdit: boolean }) {
  const slug = currentSlugFrom(usePathname());
  const path = useMemo(() => (slug ? findPathBySlugCandidates(tree, slug) : null), [tree, slug]);
  const currentId = path?.at(-1)?.id ?? null;
  const ancestorIds = useMemo(() => (path ?? []).slice(0, -1).map((n) => n.id), [path]);
  const raw = useSyncExternalStore(subscribe, getRaw, () => ''); // '' on the server and first render: no hydration mismatch
  const saved = useMemo(() => parseSaved(raw), [raw]);

  // Arriving on a page shows it: unfold its ancestors the user had folded. Afterwards the user's folds win.
  useEffect(() => {
    if (!currentId || revealedFor === currentId) return;
    revealedFor = currentId;
    const now = parseSaved(getRaw());
    if (now.closed.some((id) => ancestorIds.includes(id))) writeSaved({ ...now, closed: now.closed.filter((id) => !ancestorIds.includes(id)) });
  }, [currentId, ancestorIds]);

  // Defaults (top level, current page's ancestors) plus the user's saved folds, which win.
  const open = new Set(defaultOpenIds(tree, path?.at(-1)?.slug ?? null));
  for (const id of saved.open) open.add(id);
  for (const id of saved.closed) open.delete(id);

  function toggle(id: string) {
    const opening = !open.has(id);
    const next: Saved = {
      open: opening ? [...new Set([...saved.open, id])] : saved.open.filter((x) => x !== id),
      closed: opening ? saved.closed.filter((x) => x !== id) : [...new Set([...saved.closed, id])],
    };
    writeSaved(next);
  }

  return (
    <nav aria-label="Manual pages" className="space-y-3">
      <form action="/wiki/search" method="get" className="flex gap-1">
        <input name="q" type="search" placeholder="Search the Manual" aria-label="Search the Manual" className="h-8 w-full min-w-0 rounded-md border bg-background px-2 text-sm" />
      </form>
      {canEdit && (
        <div className="space-y-1">
          <Link href="/wiki/new" className="block text-sm text-muted-foreground hover:text-foreground">+ New page</Link>
          <Link href="/wiki/trash" className="block text-sm text-muted-foreground hover:text-foreground">Trash</Link>
        </div>
      )}
      {tree.length === 0 ? <p className="text-sm text-muted-foreground">No pages yet.</p> : <Branch nodes={tree} open={open} currentId={currentId} onToggle={toggle} />}
    </nav>
  );
}

export function PageTreeNav({ tree, canEdit }: { tree: WikiPageTreeNode[]; canEdit: boolean }) {
  const pathname = usePathname();
  const slug = currentSlugFrom(pathname);
  const current = slug ? findPathBySlugCandidates(tree, slug)?.at(-1) : undefined;
  const [dialogOpen, setDialogOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState(pathname);
  if (openedAt !== pathname) {
    setOpenedAt(pathname);
    setDialogOpen(false); // navigating from the dialog closes it
  }

  return (
    <>
      <div className="md:hidden">
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger className="flex h-9 w-full items-center gap-2 rounded-md border bg-background px-3 text-left text-sm">
            <span className="font-medium">Pages</span>
            {current && (
              <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                <span aria-hidden>{current.icon ?? DEFAULT_ICON}</span>
                <span className="truncate">{current.title}</span>
              </span>
            )}
          </DialogTrigger>
          <DialogPopup>
            <DialogTitle>Pages</DialogTitle>
            <NavBody tree={tree} canEdit={canEdit} />
          </DialogPopup>
        </Dialog>
      </div>
      <div className="hidden md:block">
        <NavBody tree={tree} canEdit={canEdit} />
      </div>
    </>
  );
}
