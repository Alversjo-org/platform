// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { collectContext, isOverlayOpen, pinModeLeft, shouldOpenOnKey } from './context';

function fakeWindow(pathname = '/events/x', title = 'Midsummer · Alversjö', userAgent = 'TestBrowser/1.0'): Window {
  return {
    location: { href: `https://members.alversjo.land${pathname}?q=1#h`, pathname, search: '?q=1', hash: '#h' },
    document: { title },
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 2,
    navigator: { userAgent },
  } as unknown as Window;
}

describe('collectContext', () => {
  it('takes the path without query string or hash, plus title, viewport, dpr, user agent and version', () => {
    expect(collectContext(fakeWindow(), 'abc123')).toEqual({
      pagePath: '/events/x',
      pageTitle: 'Midsummer · Alversjö',
      viewportW: 1280,
      viewportH: 800,
      dpr: 2,
      userAgent: 'TestBrowser/1.0',
      appVersion: 'abc123',
    });
  });

  it('sends a non-ASCII path decoded, the form the pins are asked for with', () => {
    expect(collectContext(fakeWindow('/events/alversj%C3%B6-fest'), 'v').pagePath).toBe('/events/alversjö-fest');
  });

  it('clips the title and user agent to what the server accepts', () => {
    const c = collectContext(fakeWindow('/events/x', 't'.repeat(400), 'u'.repeat(600)), 'v');
    expect([c.pageTitle.length, c.userAgent.length]).toEqual([300, 500]);
  });
});

function press(target: Element, init: KeyboardEventInit = {}): KeyboardEvent {
  let seen: KeyboardEvent | null = null;
  target.addEventListener('keydown', (e) => (seen = e as KeyboardEvent), { once: true });
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true, ...init }));
  if (!seen) throw new Error('no event');
  return seen;
}

describe('shouldOpenOnKey', () => {
  afterEach(() => (document.body.innerHTML = ''));

  it('opens on a plain f on the page', () => {
    expect(shouldOpenOnKey(press(document.body))).toBe(true);
  });

  it('ignores other keys and f with a modifier', () => {
    expect(shouldOpenOnKey(press(document.body, { key: 'g' }))).toBe(false);
    expect(shouldOpenOnKey(press(document.body, { ctrlKey: true }))).toBe(false);
    expect(shouldOpenOnKey(press(document.body, { metaKey: true }))).toBe(false);
    expect(shouldOpenOnKey(press(document.body, { altKey: true }))).toBe(false);
    expect(shouldOpenOnKey(press(document.body, { key: 'F', shiftKey: true }))).toBe(false);
  });

  it('ignores f typed into a field or an editable region', () => {
    document.body.innerHTML = `
      <input id="i" /><textarea id="t"></textarea><select id="s"></select>
      <div contenteditable="true"><p id="ce">Draft</p></div>`;
    for (const id of ['i', 't', 's', 'ce']) {
      expect(shouldOpenOnKey(press(document.getElementById(id)!)), id).toBe(false);
    }
  });
});

describe('isOverlayOpen', () => {
  afterEach(() => (document.body.innerHTML = ''));

  it('is true while a dialog or menu is on the page', () => {
    expect(isOverlayOpen(document)).toBe(false);
    document.body.innerHTML = '<div role="dialog"></div>';
    expect(isOverlayOpen(document)).toBe(true);
    document.body.innerHTML = '<div role="menu"></div>';
    expect(isOverlayOpen(document)).toBe(true);
  });
});

describe('pinModeLeft', () => {
  it('is false when pin mode is off or still on its own page', () => {
    expect(pinModeLeft(null, '/events')).toBe(false);
    expect(pinModeLeft('/events', '/events')).toBe(false);
  });

  it('is true once the page pin mode started on is left, so coming Back does not restart it', () => {
    expect(pinModeLeft('/events', '/map')).toBe(true);
  });
});
