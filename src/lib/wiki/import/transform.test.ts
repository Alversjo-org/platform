import { describe, expect, it } from 'vitest';
import {
  UnresolvedLinkError,
  dropLeadingLinkList,
  markdownToBlocks,
  placeImages,
  UnmappedImageError,
  rewriteLinks,
} from './transform';

const REDIRECTS = { 'Events.md': '/events', 'Work-Weekends.md': '/tasks' };

describe('dropLeadingLinkList', () => {
  it('removes the list but keeps items that link to skipped pages', () => {
    const body = '- [Child](Child.md)\n\n- [Events](Events.md)\n\nHello there.';
    expect(dropLeadingLinkList(body, REDIRECTS)).toBe('- [Events](Events.md)\n\nHello there.');
  });

  it('copes with leading blank lines and tight lists', () => {
    expect(dropLeadingLinkList('\n\n- [A](A.md)\n- [B](B.md)\n\nText', REDIRECTS)).toBe('Text');
  });

  it('leaves a list with prose items unchanged', () => {
    const body = '- [A](A.md)\n- Some prose item\n\nText';
    expect(dropLeadingLinkList(body, REDIRECTS)).toBe(body);
  });

  it('leaves bodies that do not start with a list unchanged', () => {
    expect(dropLeadingLinkList('Intro\n\n- [A](A.md)', REDIRECTS)).toBe('Intro\n\n- [A](A.md)');
  });
});

describe('rewriteLinks', () => {
  const slugs = new Map([['Child.md', 'child'], ['Two Words.md', 'two-words']]);
  it('maps pages and redirects, leaves external links', () => {
    const md = '[a](Child.md) [b](Events.md) [c](Work-Weekends.md) [d](https://example.com/x.md) [e](Two%20Words.md)';
    expect(rewriteLinks(md, slugs, REDIRECTS)).toBe(
      '[a](/wiki/child) [b](/events) [c](/tasks) [d](https://example.com/x.md) [e](/wiki/two-words)',
    );
  });

  it('throws for unknown targets', () => {
    expect(() => rewriteLinks('[x](Nope.md)', slugs, REDIRECTS)).toThrow(UnresolvedLinkError);
  });
});

describe('markdownToBlocks', () => {
  it('parses an image followed by an italic paragraph', async () => {
    const blocks = await markdownToBlocks('![image.png](a.webp)\n\n*Painting by X*');
    expect(blocks[0].type).toBe('image');
    expect(blocks[1].type).toBe('paragraph');
    const content = blocks[1].content as { styles?: { italic?: boolean } }[];
    expect(content[0].styles?.italic).toBe(true);
  });
});

describe('placeImages', () => {
  const make = async () => markdownToBlocks('![image.png](a.webp)\n\n![image.png](b.webp)');
  const urls = new Map([['a.webp', '/u/a'], ['b.webp', '/u/b']]);

  it('sets urls, clears filename captions and applies widths', async () => {
    const { blocks, widthsApplied } = placeImages(await make(), { urlByFile: urls, widths: [1.0, 0.5] });
    const imgs = blocks.filter((b) => b.type === 'image');
    expect(widthsApplied).toBe(true);
    expect(imgs[0]!.props.url).toBe('/u/a');
    expect(imgs[0]!.props.previewWidth).toBeUndefined();
    expect(imgs[1]!.props.url).toBe('/u/b');
    expect(imgs[1]!.props.previewWidth).toBe(365);
    expect(imgs[0]!.props.caption).toBe('');
    expect(imgs[0]!.props.name).toBe('');
  });

  it('applies no widths when counts differ', async () => {
    const { blocks, widthsApplied } = placeImages(await make(), { urlByFile: urls, widths: [1.0] });
    expect(widthsApplied).toBe(false);
    expect(blocks.filter((b) => b.type === 'image').every((b) => b.props.previewWidth === undefined)).toBe(true);
  });

  it('matches a percent-encoded image in a subfolder to its decoded vault path', async () => {
    const blocks = await markdownToBlocks('![x](sub/My%20pic.webp)');
    const { blocks: placed } = placeImages(blocks, { urlByFile: new Map([['sub/My pic.webp', '/u/pic']]), widths: null });
    expect(placed[0]!.props.url).toBe('/u/pic');
  });

  it('throws for a relative image with no uploaded URL, and leaves absolute ones alone', async () => {
    const two = await make();
    expect(() => placeImages(two, { urlByFile: new Map([['a.webp', '/u/a']]), widths: null })).toThrow(UnmappedImageError);
    const external = await markdownToBlocks('![x](https://example.org/x.webp)');
    expect(placeImages(external, { urlByFile: new Map(), widths: null }).blocks[0]!.props.url).toBe('https://example.org/x.webp');
  });
});
