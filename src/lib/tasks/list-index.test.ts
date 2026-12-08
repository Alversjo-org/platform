import { expect, it } from 'vitest';
import { listIndexAt } from './list-index';

it('listIndexAt picks the list mostly in view, clamped', () => {
  // Phone list at 85% of 390 = 331.5 px, gap 12.
  expect(listIndexAt(0, 331.5, 12, 3)).toBe(0);
  expect(listIndexAt(343.5, 331.5, 12, 3)).toBe(1);
  expect(listIndexAt(500, 331.5, 12, 3)).toBe(1);
  expect(listIndexAt(560, 331.5, 12, 3)).toBe(2);
  expect(listIndexAt(5000, 331.5, 12, 3)).toBe(2);
  expect(listIndexAt(-20, 331.5, 12, 3)).toBe(0);
});
