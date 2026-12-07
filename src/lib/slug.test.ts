import { describe, expect, it } from 'vitest';
import { slugCandidates, slugify } from './slug';

describe('slugify', () => {
  it('lowercases and dashes words', () => {
    expect(slugify('Midsommar Work Weekend')).toBe('midsommar-work-weekend');
  });
  it('transliterates to ASCII', () => {
    expect(slugify('Midsommarfest på Alversjö!')).toBe('midsommarfest-pa-alversjo');
    expect(slugify('Ærø Straße café')).toBe('aero-strasse-cafe');
  });
  it('falls back to item when nothing is left', () => {
    expect(slugify('🎉!!')).toBe('item');
  });
  it('collapses repeated punctuation and trims leading/trailing dashes', () => {
    expect(slugify('  -- Build day: kitchen & sauna --  ')).toBe('build-day-kitchen-sauna');
  });
});

describe('slugCandidates', () => {
  it('returns raw, decoded and ASCII forms', () => {
    expect(slugCandidates('alversj%C3%B6-talk')).toEqual(['alversj%C3%B6-talk', 'alversjö-talk', 'alversjo-talk']);
  });
  it('does not throw on malformed escapes', () => {
    expect(() => slugCandidates('%E0%A4%A')).not.toThrow();
  });
});
