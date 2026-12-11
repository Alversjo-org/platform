import { describe, expect, it } from 'vitest';
import type { WikiPageTreeNode } from '@/lib/wiki/page-service';
import { defaultOpenIds, findNode, findPath, findPathBySlugCandidates } from '@/lib/wiki/tree';

const n = (slug: string, children: WikiPageTreeNode[] = []): WikiPageTreeNode => ({ id: `id-${slug}`, slug, title: slug, icon: null, children });
const tree = [n('root', [n('a', [n('a1', [n('a1a')])]), n('b')])];
const ids = (...slugs: string[]) => new Set(slugs.map((s) => `id-${s}`));

describe('wiki tree helpers', () => {
  it('findPath returns root to node inclusive', () => {
    expect(findPath(tree, 'a1a')?.map((x) => x.slug)).toEqual(['root', 'a', 'a1', 'a1a']);
  });
  it('findPath returns null for an unknown slug', () => {
    expect(findPath(tree, 'zzz')).toBeNull();
  });
  it('findPathBySlugCandidates matches alternative spellings of an ASCII slug', () => {
    const t = [n('alversjo-talk', [n('child')])];
    expect(findPathBySlugCandidates(t, 'alversjö-talk')?.map((x) => x.slug)).toEqual(['alversjo-talk']);
    expect(findPathBySlugCandidates(t, 'alversj%C3%B6-talk')?.map((x) => x.slug)).toEqual(['alversjo-talk']);
    expect(findPathBySlugCandidates(t, 'child')?.map((x) => x.slug)).toEqual(['alversjo-talk', 'child']);
    expect(findPathBySlugCandidates(t, 'nope')).toBeNull();
  });
  it('defaultOpenIds opens ancestors and top-level nodes', () => {
    expect(defaultOpenIds(tree, 'a1a')).toEqual(ids('root', 'a', 'a1'));
    expect(defaultOpenIds(tree, 'b')).toEqual(ids('root'));
    expect(defaultOpenIds(tree, null)).toEqual(ids('root'));
  });
  it('findNode finds by id', () => {
    expect(findNode(tree, 'id-a1')?.slug).toBe('a1');
    expect(findNode(tree, 'nope')).toBeNull();
  });
});
