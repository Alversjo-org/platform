// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { pickPoint, pickTarget } from './pick';

function byId(id: string): Element {
  const el = document.getElementById(id);
  if (!el) throw new Error(`no #${id}`);
  return el;
}

describe('pickTarget', () => {
  it('picks a plain element itself', () => {
    document.body.innerHTML = `<article><h2 id="title">Midsummer</h2></article>`;
    expect(pickTarget(byId('title'))).toBe(byId('title'));
  });

  it('walks up from text or an icon inside a button or link to that button or link', () => {
    document.body.innerHTML = `
      <button id="signup"><svg id="icon"><path id="path"></path></svg><span id="label">Sign up</span></button>
      <a id="link" href="/events"><span id="inner">Events</span></a>`;
    expect(pickTarget(byId('label'))).toBe(byId('signup'));
    expect(pickTarget(byId('path'))).toBe(byId('signup'));
    expect(pickTarget(byId('inner'))).toBe(byId('link'));
  });

  it('walks up from inside a decorative icon to the element holding it', () => {
    document.body.innerHTML = `<p id="row"><svg id="icon"><path id="path"></path></svg> Saturday</p>`;
    expect(pickTarget(byId('path'))).toBe(byId('row'));
  });

  it('refuses private areas and anything inside them', () => {
    document.body.innerHTML = `<section><div data-feedback-private id="bank"><span id="iban">SE12 3456</span></div></section>`;
    expect(pickTarget(byId('bank'))).toBeNull();
    expect(pickTarget(byId('iban'))).toBeNull();
  });

  it('refuses the feedback UI itself', () => {
    document.body.innerHTML = `<div data-feedback-ui><button id="cancel">Cancel</button></div>`;
    expect(pickTarget(byId('cancel'))).toBeNull();
  });

  it('refuses the page itself and nothing', () => {
    expect(pickTarget(document.body)).toBeNull();
    expect(pickTarget(document.documentElement)).toBeNull();
    expect(pickTarget(null)).toBeNull();
  });
});

describe('pickPoint', () => {
  const box = (el: Element) => {
    el.getBoundingClientRect = () => ({ left: 100, top: 40, width: 200, height: 20, right: 300, bottom: 60, x: 100, y: 40, toJSON: () => ({}) });
    return el;
  };

  it('uses the pointer position of a mouse click', () => {
    document.body.innerHTML = `<button id="b">Go</button>`;
    expect(pickPoint({ detail: 1, clientX: 120, clientY: 45 }, box(byId('b')))).toEqual({ x: 120, y: 45 });
  });

  it('uses the element centre for a keyboard click (Enter or Space reports 0,0)', () => {
    document.body.innerHTML = `<button id="b">Go</button>`;
    expect(pickPoint({ detail: 0, clientX: 0, clientY: 0 }, box(byId('b')))).toEqual({ x: 200, y: 50 });
  });
});
