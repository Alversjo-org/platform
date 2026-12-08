import { expect, it } from 'vitest';
import { directoryHref, parseDirectoryState } from './directory-url';

const parse = (query: string) => parseDirectoryState(new URLSearchParams(query));
it('preserves canonical search, role, paging and detail links', () => {
  for (const suffix of ['', '?q=Alma', '?mode=role', '?mode=role&role=mapper&page=2&member=u26', '?q=A+%26+B&member=id%2F2']) {
    expect(directoryHref(parse(suffix))).toBe('/roles' + suffix);
  }
  expect(directoryHref(parse('?mode=role&q=Alma&role=invalid&error=oops'))).toBe('/roles?mode=role');
  expect(directoryHref(parse('?role=mapper&q=%20%20'))).toBe('/roles');
});
it('defaults invalid and overflowing page numbers to 1', () => {
  for (const raw of ['0', '-1', '1.5', 'Infinity', '1e3', '9007199254740991']) {
    expect(parse('page=' + raw).page).toBe(1);
  }
});
