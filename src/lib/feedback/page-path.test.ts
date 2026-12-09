import { describe, expect, it } from 'vitest';
import { normalizePagePath, PAGE_PATH_MAX } from './page-path';

describe('normalizePagePath', () => {
  it('keeps a same-site path without its query or hash', () => {
    expect(normalizePagePath('/events/x?feedback=1#top')).toBe('/events/x');
    expect(normalizePagePath('/')).toBe('/');
  });

  it('gives the encoded and the decoded form of a non-ASCII path the same value', () => {
    expect(normalizePagePath('/events/alversj%C3%B6-fest')).toBe('/events/alversjö-fest');
    expect(normalizePagePath('/events/alversjö-fest')).toBe('/events/alversjö-fest');
  });

  it('leaves escapes of reserved characters and malformed escapes alone', () => {
    expect(normalizePagePath('/events/a%2Fb')).toBe('/events/a%2Fb');
    expect(normalizePagePath('/events/100%')).toBe('/events/100%');
  });

  it('rejects relative, protocol-relative, backslash, control-character and over-long paths', () => {
    const bad = [null, undefined, '', 'members/x', '//members', '/\\members', 'https://x.org/', '/a%0Ab', '/a\nb',
      '/' + 'a'.repeat(PAGE_PATH_MAX)];
    for (const p of bad) expect(normalizePagePath(p), String(p)).toBeNull();
  });

  it('a percent-encoded slash at the start cannot turn into "//"', () => {
    expect(normalizePagePath('/%2Fmembers')).toBe('/%2Fmembers');
  });
});
