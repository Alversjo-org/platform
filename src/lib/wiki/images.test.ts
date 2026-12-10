import { describe, expect, it } from 'vitest';
import { collectImages } from './images';

describe('collectImages', () => {
  it('collects image blocks depth-first in document order, keeping duplicates', () => {
    const content = [
      { type: 'paragraph', content: [], children: [] },
      { type: 'image', props: { url: '/images/wiki/a.webp', caption: 'Painting' }, children: [] },
      {
        type: 'bulletListItem',
        children: [{ type: 'image', props: { url: '/images/wiki/b.webp', caption: '' } }],
      },
      { type: 'image', props: { url: '/images/wiki/a.webp', caption: 'Painting' } },
      { type: 'image', props: { url: '', caption: 'empty' } },
    ];
    expect(collectImages(content)).toEqual([
      { src: '/images/wiki/a.webp', caption: 'Painting' },
      { src: '/images/wiki/b.webp', caption: null },
      { src: '/images/wiki/a.webp', caption: 'Painting' },
    ]);
  });

  it('returns [] for non-array content', () => {
    expect(collectImages(null)).toEqual([]);
  });
});
