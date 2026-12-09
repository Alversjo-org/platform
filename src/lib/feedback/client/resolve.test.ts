// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { FeedbackAnchor } from '@/db/schema';
import { buildAnchor } from './anchor';
import { pinPosition, resolveAnchor, resolveXPath } from './resolve';

const click = { clientX: 0, clientY: 0 };

function byId(id: string): Element {
  const el = document.getElementById(id);
  if (!el) throw new Error(`no #${id}`);
  return el;
}

const card = (inner: string) => `
  <main data-feedback-anchor="main">
    <article data-feedback-anchor="event-midsummer">
      <h2>Midsummer</h2>
      ${inner}
    </article>
    <article data-feedback-anchor="event-autumn">
      <h2>Autumn</h2>
      <p>Join us. <button class="rounded px-2">Sign up</button> Free for members.</p>
    </article>
  </main>`;

const original = card(`<p>Join us. <button data-target class="rounded px-2 bg-blue-500">Sign up</button> Free for members.</p>`);

/** Anchor for the element marked `data-target` in `html` (the selector ignores data attributes). */
function anchorIn(html: string): FeedbackAnchor {
  document.body.innerHTML = html;
  return buildAnchor(document.querySelector('[data-target]')!, click);
}

/** Replace the page with `html` and return the element marked `data-expect`. */
function rerender(html: string): Element | null {
  document.body.innerHTML = html;
  return document.querySelector('[data-expect]');
}

describe('resolveAnchor', () => {
  it('finds the same element when nothing changed', () => {
    const anchor = anchorIn(original);
    const expected = document.querySelector('article[data-feedback-anchor="event-midsummer"] button');

    const result = resolveAnchor(document, anchor);

    expect(result?.el).toBe(expected);
    expect(result?.confidence).toBeGreaterThanOrEqual(0.7);
    expect(result?.approximate).toBe(false);
  });

  it('finds the element after its classes change but its text stays', () => {
    const anchor = anchorIn(original);
    const expected = rerender(card(`<p>Join us. <button data-expect class="btn btn-primary">Sign up</button> Free for members.</p>`));

    const result = resolveAnchor(document, anchor);

    expect(result?.el).toBe(expected);
    expect(result?.confidence).toBeGreaterThanOrEqual(0.7);
  });

  it('finds the element after it moved to another parent in the same anchor scope', () => {
    const anchor = anchorIn(original);
    const expected = rerender(card(`
      <p>Join us. Free for members.</p>
      <footer><div><button data-expect class="w-full">Sign up</button></div></footer>`));

    const result = resolveAnchor(document, anchor);

    expect(result?.el).toBe(expected);
    expect(result?.confidence).toBeGreaterThanOrEqual(0.35);
  });

  it('finds a slightly edited element as approximate', () => {
    const anchor = anchorIn(original);
    const expected = rerender(card(`<p>Join us. <button data-expect class="rounded px-2 bg-blue-500">Sign up now</button> Free for members.</p>`));

    const result = resolveAnchor(document, anchor);

    expect(result?.el).toBe(expected);
    expect(result?.approximate).toBe(true);
    expect(result?.confidence).toBeGreaterThanOrEqual(0.35);
    expect(result?.confidence).toBeLessThan(0.7);
  });

  it('returns null when the element is gone', () => {
    const anchor = anchorIn(original);
    rerender(card(`<p>Join us. Registration has closed.</p>`));

    expect(resolveAnchor(document, anchor)).toBeNull();
  });

  it('returns null when the whole anchored card is gone, even if another card has the same button', () => {
    const anchor = anchorIn(original);
    rerender(`
      <main data-feedback-anchor="main">
        <article data-feedback-anchor="event-autumn">
          <h2>Autumn</h2>
          <p>Join us. <button class="rounded px-2 bg-blue-500">Sign up</button> Free for members.</p>
        </article>
      </main>`);

    expect(resolveAnchor(document, anchor)).toBeNull();
  });

  it('ignores a selector match outside the stored anchor scope', () => {
    const anchor = anchorIn(original);
    const expected = rerender(`
      <main data-feedback-anchor="main">
        <article data-feedback-anchor="event-autumn">
          <p>Join us. <button class="rounded px-2 bg-blue-500">Sign up</button> Free for members.</p>
        </article>
        <article data-feedback-anchor="event-midsummer">
          <div><button data-expect class="btn">Sign up</button></div>
        </article>
      </main>`);

    expect(resolveAnchor(document, anchor)?.el).toBe(expected);
  });

  it('never returns a hidden element', () => {
    const anchor = anchorIn(original);
    rerender(card(`<p style="display:none">Join us. <button class="rounded px-2 bg-blue-500">Sign up</button> Free for members.</p>`));

    expect(resolveAnchor(document, anchor)).toBeNull();
  });

  it('accepts an injected visibility check', () => {
    const anchor = anchorIn(original);

    expect(resolveAnchor(document, anchor, { isVisible: () => false })).toBeNull();
  });

  it('falls back to the text quote inside main when there is no anchor key', () => {
    document.body.innerHTML = `<main><p>Opening hours: <strong id="target" class="text-lg">10–18</strong> daily</p></main>`;
    const anchor = { ...buildAnchor(byId('target'), click), selector: null, xpath: null };
    const expected = rerender(`<main><section><p>Opening hours: <b data-expect>10–18</b> daily</p></section></main>`);

    const result = resolveAnchor(document, anchor);

    expect(result?.el).toBe(expected);
    expect(result?.confidence).toBeGreaterThanOrEqual(0.7);
  });

  it('uses the fingerprint to tell apart text-less elements', () => {
    document.body.innerHTML = `<section data-feedback-anchor="tools"><span></span><button id="target" aria-label="Close" class="x-1"></button></section>`;
    const anchor = { ...buildAnchor(byId('target'), click), selector: null, xpath: null };
    const expected = rerender(`<section data-feedback-anchor="tools"><button aria-label="Open"></button><button data-expect aria-label="Close"></button></section>`);

    expect(resolveAnchor(document, anchor)?.el).toBe(expected);
  });
});

describe('resolveXPath', () => {
  it('walks positional steps, including SVG steps', () => {
    document.body.innerHTML = `<div></div><div><p>One</p><p id="two">Two</p><svg><g></g><g><path id="path"></path></g></svg></div>`;

    expect(resolveXPath(document, buildAnchor(byId('two'), click).xpath!)).toBe(byId('two'));
    expect(resolveXPath(document, buildAnchor(byId('path'), click).xpath!)).toBe(byId('path'));
    expect(resolveXPath(document, '/html/body/div[3]/p')).toBeNull();
    expect(resolveXPath(document, 'not an xpath')).toBeNull();
  });
});

describe('pinPosition', () => {
  it('turns the stored offset into page coordinates', () => {
    document.body.innerHTML = `<button id="b">Go</button>`;
    const el = byId('b');
    el.getBoundingClientRect = () => ({ left: 100, top: 50, width: 200, height: 20 }) as DOMRect;
    window.scrollTo(0, 0);

    expect(pinPosition(el, { x: 0.25, y: 0.5 })).toEqual({ x: 150 + window.scrollX, y: 60 + window.scrollY });
  });
});
