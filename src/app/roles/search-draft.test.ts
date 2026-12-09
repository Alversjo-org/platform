import { expect, it } from 'vitest';
import { acceptSearchResult, needsSearch } from './search-draft';

it('adopts an external URL and preserves newer typing when an earlier search completes', () => {
  const draft = { value: 'Andrea', submitted: ['An', 'And'] };
  expect(acceptSearchResult(draft, 'An')).toEqual({ value: 'Andrea', submitted: ['And'] });
  expect(acceptSearchResult(draft, '')).toEqual({ value: '', submitted: [] });
});
it('skips an equivalent search but supersedes an in-flight one or resets pagination', () => {
  expect(needsSearch('Anna ', 'Anna', 1, false)).toBe(false);
  expect(needsSearch('Anna', 'Anna', 1, true)).toBe(true);
  expect(needsSearch('Anna', 'Anna', 2, false)).toBe(true);
  expect(needsSearch('', 'Anna', 1, false)).toBe(true);
});
