import { describe, expect, it } from 'vitest';
import { safeBack, withError } from './card-nav';

const FALLBACK = '/tasks?card=t%201';

describe('safeBack', () => {
  it.each([
    ['/tasks', '/tasks'],
    ['/tasks?card=t1', '/tasks?card=t1'],
    ['/tasks?view=list&place=barn&card=t1&sort=due', '/tasks?view=list&place=barn&card=t1&sort=due'],
    ['/tasks?q=a%26b&card=t1', '/tasks?q=a%26b&card=t1'],
  ])('accepts %s', (back, out) => {
    expect(safeBack(back, 't 1')).toBe(out);
  });

  it.each([
    ['//evil.example'], ['//tasks'], ['/\\evil'], ['https://evil.example/tasks'], ['/tasks/files/abc'], ['/tasksfoo'],
    ['/tasks\nx'], ['/tasks?a=1\r\nSet-Cookie: x'], ['/tasks?a=\u0000'], ['/tasks\\x'], ['tasks?card=t1'], ['/'], [''],
    ['/tasks?' + 'a'.repeat(2000)],
  ])('rejects %j', (back) => {
    expect(safeBack(back, 't 1')).toBe(FALLBACK);
  });

  it('falls back for non-strings and missing values', () => {
    expect(safeBack(null, 't 1')).toBe(FALLBACK);
    expect(safeBack(new File([], 'x'), 't 1')).toBe(FALLBACK);
  });

  it('falls back to /tasks without a taskId', () => {
    expect(safeBack('nope', '')).toBe('/tasks');
  });

  it('accepts exactly 2000 characters', () => {
    const u = '/tasks?' + 'a'.repeat(1993);
    expect(u).toHaveLength(2000);
    expect(safeBack(u, 't')).toBe(u);
  });
});

describe('withError', () => {
  it('appends error to a URL with and without a query', () => {
    expect(withError('/tasks', 'No way')).toBe('/tasks?error=No%20way');
    expect(withError('/tasks?card=t1&view=list', 'No way')).toBe('/tasks?card=t1&view=list&error=No%20way');
  });
  it('replaces an existing error param', () => {
    expect(withError('/tasks?card=t1&error=old&view=list', 'new & better')).toBe('/tasks?card=t1&view=list&error=new%20%26%20better');
    expect(withError('/tasks?error=a&error=b', 'c')).toBe('/tasks?error=c');
  });
});
