import { describe, expect, it } from 'vitest';
import { normalizeIcon } from './icon';

describe('normalizeIcon', () => {
  it('accepts a single emoji grapheme', () => {
    expect(normalizeIcon('🛖')).toBe('🛖');
    expect(normalizeIcon(' 🐑 ')).toBe('🐑');
    expect(normalizeIcon('🏳️‍🌈')).toBe('🏳️‍🌈');
    expect(normalizeIcon('🇸🇪')).toBe('🇸🇪');
  });
  it('rejects everything else', () => {
    for (const v of ['', 'ab', '🙂🙂', 'a🙂', null, 42]) expect(normalizeIcon(v)).toBeNull();
  });
});
