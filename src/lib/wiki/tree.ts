import { slugCandidates } from '@/lib/slug';
import type { WikiPageTreeNode } from '@/lib/wiki/page-service';

/** Root-to-node path (inclusive) for the page with this slug, or null. */
export function findPath(tree: WikiPageTreeNode[], slug: string, trail: WikiPageTreeNode[] = []): WikiPageTreeNode[] | null {
  for (const n of tree) {
    const here = [...trail, n];
    if (n.slug === slug) return here;
    const hit = findPath(n.children, slug, here);
    if (hit) return hit;
  }
  return null;
}

/** Like findPath, for a slug as it arrives in a URL (raw, percent-decoded or non-ASCII spelling). */
export function findPathBySlugCandidates(tree: WikiPageTreeNode[], rawSlug: string): WikiPageTreeNode[] | null {
  for (const candidate of slugCandidates(rawSlug)) {
    const hit = findPath(tree, candidate);
    if (hit) return hit;
  }
  return null;
}

export function findNode(tree: WikiPageTreeNode[], id: string): WikiPageTreeNode | null {
  for (const n of tree) {
    if (n.id === id) return n;
    const hit = findNode(n.children, id);
    if (hit) return hit;
  }
  return null;
}

/** Ids to show unfolded: every top-level node plus the ancestors of the current page. */
export function defaultOpenIds(tree: WikiPageTreeNode[], currentSlug: string | null): Set<string> {
  const open = new Set(tree.map((n) => n.id));
  const path = currentSlug ? findPath(tree, currentSlug) : null;
  if (path) for (const n of path.slice(0, -1)) open.add(n.id);
  return open;
}
