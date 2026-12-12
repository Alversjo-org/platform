import { describe, expect, it } from 'vitest';
import { PHOTOS } from '@/components/backdrop';
import { pagePhoto } from '@/components/page-photos';

describe('pagePhoto', () => {
  it('picks a photo by the first part of the path', () => {
    expect(pagePhoto('/tasks')).toBe('bridge');
    expect(pagePhoto('/boxes/abc123')).toBe('containers');
    expect(pagePhoto('/wiki/some/page')).toBe('foggyBison');
    expect(pagePhoto('/map/features/new')).toBe('bison');
    expect(pagePhoto('/expenses/review')).toBe('frostyGate');
  });

  it('falls back to a default photo for pages it does not know', () => {
    expect(pagePhoto('/something-new')).toBe('gateKeepers');
    expect(pagePhoto('/')).toBe('gateKeepers');
  });

  it('only names photos that exist', () => {
    for (const path of ['/tasks', '/boxes', '/wiki', '/map', '/areas', '/wishlist', '/expenses', '/profile',
      '/feedback', '/roles', '/members', '/budget', '/project-groups', '/more', '/consent', '/events/new', '/x']) {
      expect(PHOTOS[pagePhoto(path)]).toBeDefined();
    }
  });
});
