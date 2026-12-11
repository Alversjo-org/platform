import Link from 'next/link';
import type { WikiPageTreeNode } from '@/lib/wiki/page-service';

/** Bordered cards linking to a page's direct sub-pages, like the Coda manual. Renders nothing when there are none. */
export function SubPageCards({ items }: { items: WikiPageTreeNode[] }) {
  if (items.length === 0) return null;
  return (
    <nav aria-label="Sub-pages" className="mb-6 flex flex-wrap gap-2">
      {items.map((c) => (
        <Link key={c.id} href={`/wiki/${c.slug}`} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-muted">
          <span aria-hidden>{c.icon ?? '📄'}</span>
          <span>{c.title}</span>
        </Link>
      ))}
    </nav>
  );
}
