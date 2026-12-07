import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MAP_TAB_HREF, ViewSwitcher } from './view-switcher';

/** Each rendered link as { text, href, current }. */
function links(html: string) {
  return [...html.matchAll(/<a ([^>]*)>([^<]*)<\/a>/g)].map(([, attrs, text]) => ({
    text,
    href: /href="([^"]*)"/.exec(attrs)?.[1].replaceAll('&amp;', '&'),
    current: /aria-current="page"/.test(attrs),
  }));
}

describe('ViewSwitcher', () => {
  it('marks the current board view and links Map to the site map with the Tasks layer', () => {
    const html = renderToStaticMarkup(createElement(ViewSwitcher, { filters: { view: 'list', group: 'status', mine: true } }));
    expect(MAP_TAB_HREF).toBe('/map?layers=tasks');
    expect(links(html)).toEqual([
      { text: 'Kanban', href: '/tasks?mine=1', current: false },
      { text: 'List', href: '/tasks?view=list&mine=1', current: true },
      { text: 'Map', href: '/map?layers=tasks', current: false },
    ]);
  });
});
