// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { buildAnchor, isPickable } from './anchor';

const click = { clientX: 0, clientY: 0 };

function byId(id: string): Element {
  const el = document.getElementById(id);
  if (!el) throw new Error(`no #${id}`);
  return el;
}

describe('buildAnchor', () => {
  it('describes a button inside an anchored card', () => {
    document.body.innerHTML = `
      <main data-feedback-anchor="main">
        <article data-feedback-anchor="event-midsummer">
          <h2>Midsummer</h2>
          <p>Join us. <button id="signup" class="signup">Sign up</button> Free for members.</p>
        </article>
      </main>`;
    const button = byId('signup');

    const anchor = buildAnchor(button, click);

    expect(anchor.anchorKey).toBe('event-midsummer');
    expect(anchor.selector).not.toBeNull();
    expect(document.querySelector(anchor.selector!)).toBe(button);
    expect(anchor.quote).toEqual({ exact: 'Sign up', prefix: 'Join us.', suffix: 'Free for members.' });
    expect(anchor.fingerprint).toEqual({ tag: 'button', role: null, ariaLabel: null, index: 0 });
    expect(anchor.label).toBe('button "Sign up"');
    expect(anchor.offset.x).toBeGreaterThanOrEqual(0);
    expect(anchor.offset.x).toBeLessThanOrEqual(1);
    expect(anchor.offset.y).toBeGreaterThanOrEqual(0);
    expect(anchor.offset.y).toBeLessThanOrEqual(1);
  });

  // happy-dom has no document.evaluate, so the path is checked as a string.
  it('builds a positional XPath', () => {
    document.body.innerHTML = `<div></div><div><p>One</p><p id="two">Two</p></div>`;
    const el = byId('two');

    const { xpath } = buildAnchor(el, click);

    expect(xpath).toBe('/html/body/div[2]/p[2]');
  });

  it('never quotes text from private or masked neighbours', () => {
    document.body.innerHTML = `
      <section>
        <span data-feedback-private>IBAN SE12 3456</span>
        <a id="link" href="/events">Events</a>
        <div contenteditable="true">draft secret</div>
        <textarea>typed secret</textarea>
      </section>`;

    const { quote, label } = buildAnchor(byId('link'), click);

    expect(quote).toEqual({ exact: 'Events', prefix: '', suffix: '' });
    expect(label).toBe('link "Events"');
  });

  it('strips private text inside the element itself', () => {
    document.body.innerHTML = `<div id="box">Account <span data-feedback-private>SE12 3456</span> saved</div>`;

    const { quote, label } = buildAnchor(byId('box'), click);

    expect(quote?.exact).toBe('Account saved');
    expect(label).toBe('div "Account saved"');
  });

  it('puts spaces between the texts of separate elements in the label, not in the quote', () => {
    document.body.innerHTML = `<a id="card" href="/e"><div><span>NOV</span><span>29</span></div><h3>Sauna and cold plunge</h3><p>Bring a towel</p></a>`;

    const { quote, label } = buildAnchor(byId('card'), click);

    expect(label).toBe('link "NOV 29 Sauna and cold plunge Bring a to…"');
    // The quote is what re-finding compares against: unchanged.
    expect(quote?.exact).toBe('NOV29Sauna and cold plungeBring a towel');
  });

  it('keeps text split only by React (same element) together in the label', () => {
    const p = document.createElement('p');
    p.id = 'p';
    p.append('Anna', '’s note');
    document.body.replaceChildren(p);

    expect(buildAnchor(byId('p'), click).label).toBe('p "Anna’s note"');
  });

  it('has no quote for form fields or text inside an editor', () => {
    document.body.innerHTML = `
      <label>Name <input id="name" value="secret" /></label>
      <div contenteditable="true"><p id="draft">draft secret</p></div>`;

    expect(buildAnchor(byId('name'), click).quote).toBeNull();
    expect(buildAnchor(byId('name'), click).label).toBe('input');
    expect(buildAnchor(byId('draft'), click).quote).toBeNull();
    expect(buildAnchor(byId('draft'), click).label).toBe('p');
  });

  it('has no quote or text label for an element without text', () => {
    document.body.innerHTML = `<div><div id="empty"></div></div>`;

    const anchor = buildAnchor(byId('empty'), click);

    expect(anchor.quote).toBeNull();
    expect(anchor.label).toBe('div');
    expect(anchor.anchorKey).toBeNull();
  });

  it('limits the quote to 200 characters and the label text to 40', () => {
    const long = 'word '.repeat(60).trim();
    document.body.innerHTML = `<p id="p">${long}</p>`;

    const { quote, label } = buildAnchor(byId('p'), click);

    expect(quote?.exact).toHaveLength(200);
    expect(label).toBe(`p "${long.slice(0, 39)}…"`);
  });

  it('keeps generated class names out of the selector', () => {
    document.body.innerHTML = `
      <ul><li><span class="css-1x2y3z _hash item-ab12cd3">A</span></li><li><span class="css-9z8y7x">B</span></li></ul>`;
    const el = document.querySelector('.css-1x2y3z')!;

    const { selector } = buildAnchor(el, click);

    expect(selector).not.toBeNull();
    expect(selector).not.toMatch(/css-|_hash|item-ab12cd3/);
    expect(document.querySelector(selector!)).toBe(el);
  });

  it('records role, aria-label and position among same-tag siblings', () => {
    document.body.innerHTML = `<nav><a href="/a">A</a><span>x</span><a id="b" href="/b" role="tab" aria-label="Board">B</a></nav>`;

    const anchor = buildAnchor(byId('b'), click);

    expect(anchor.fingerprint).toEqual({ tag: 'a', role: 'tab', ariaLabel: 'Board', index: 1 });
    expect(anchor.label).toBe('tab "Board"');
  });

  it('stays within the server limits: long attributes are clipped, an over-long selector is dropped', () => {
    const long = 'x'.repeat(300);
    document.body.innerHTML = `<div data-feedback-anchor="${long}"><button id="b" role="${long}" aria-label="${long}"></button></div>`;

    const anchor = buildAnchor(byId('b'), click);

    expect(anchor.anchorKey).toBeNull();
    expect([anchor.fingerprint.role?.length, anchor.fingerprint.ariaLabel?.length]).toEqual([200, 200]);
    expect(anchor.label.length).toBeLessThanOrEqual(120);
  });

  it('stores the click as a fraction of the element box, clamped to 0–1', () => {
    document.body.innerHTML = `<button id="b">Go</button>`;
    const el = byId('b');
    el.getBoundingClientRect = () => ({ left: 100, top: 50, width: 200, height: 20 }) as DOMRect;

    expect(buildAnchor(el, { clientX: 150, clientY: 55 }).offset).toEqual({ x: 0.25, y: 0.25 });
    expect(buildAnchor(el, { clientX: 400, clientY: 0 }).offset).toEqual({ x: 1, y: 0 });
  });
});

describe('isPickable', () => {
  it('rejects html, body, private areas and the feedback UI', () => {
    document.body.innerHTML = `
      <div data-feedback-private><p id="secret">x</p></div>
      <div data-feedback-ui><button id="ui">Send</button></div>
      <p id="ok">Fine</p>
      <input id="field" />`;

    expect(isPickable(document.documentElement)).toBe(false);
    expect(isPickable(document.body)).toBe(false);
    expect(isPickable(byId('secret'))).toBe(false);
    expect(isPickable(byId('ui'))).toBe(false);
    expect(isPickable(byId('ok'))).toBe(true);
    expect(isPickable(byId('field'))).toBe(true);
  });
});
