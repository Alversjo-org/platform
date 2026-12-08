import type { FeedbackAnchor } from '@/db/schema';
import { buildQuote, fingerprintAttr, isPickable, sameTagSiblings } from './anchor';

/** How much each way of finding a candidate is trusted before its text is checked. */
const PRIOR = { selector: 0.9, fingerprint: 0.8, quote: 0.7, xpath: 0.6 } as const;
/** How well a candidate's text agrees with the stored quote (or its fingerprint, without one). */
const VERIFY = { exact: 1, similar: 0.6, other: 0.3 } as const;
const SIMILARITY_MIN = 0.8;
const CONFIDENT = 0.7;
const APPROXIMATE = 0.35;

export type ResolvedAnchor = { el: Element; confidence: number; approximate: boolean };

export type ResolveOptions = {
  /** Defaults to {@link isVisible}; tests without layout can inject their own. */
  isVisible?: (el: Element) => boolean;
};

/**
 * Finds the element a pin was anchored to on the page as it is now. Candidates come from the
 * stored selector, the anchor key's scope (same tag), the positional XPath and a search for the
 * quoted text; each scores its prior × how well its text matches, and hidden ones score 0.
 * With a stored anchor key, candidates under a different nearest key are dropped, and a key no
 * longer on the page gives null. Returns null when nothing scores at least {@link APPROXIMATE}.
 */
export function resolveAnchor(doc: Document, a: FeedbackAnchor, options: ResolveOptions = {}): ResolvedAnchor | null {
  const visible = options.isVisible ?? isVisible;
  const scope = anchorScope(doc, a.anchorKey);
  // A stored key whose element is gone means the place itself is gone: guessing elsewhere on the
  // page could pin the note to a look-alike in another card.
  if (a.anchorKey !== null && !scope) return null;
  const candidates: [Element | null, number][] = [
    [querySelector(doc, a.selector), PRIOR.selector],
    ...(scope ? fingerprintMatches(scope, a.fingerprint).map((el) => [el, PRIOR.fingerprint] as [Element, number]) : []),
    [a.xpath ? resolveXPath(doc, a.xpath) : null, PRIOR.xpath],
    ...quoteMatches(scope ?? doc.querySelector('main') ?? doc.body, a.quote).map((el) => [el, PRIOR.quote] as [Element, number]),
  ];

  let best: { el: Element; score: number } | null = null;
  for (const [el, prior] of candidates) {
    if (!el || !isPickable(el) || !inAnchor(el, a.anchorKey)) continue;
    // Strict `>` keeps the earlier, more trusted candidate on a tie.
    const score = prior * verify(el, a) * (visible(el) ? 1 : 0);
    if (!best || score > best.score) best = { el, score };
  }
  if (!best || best.score < APPROXIMATE) return null;
  return { el: best.el, confidence: best.score, approximate: best.score < CONFIDENT };
}

/** Where to draw a pin: the stored click offset within `el`'s box, in page coordinates. */
export function pinPosition(el: Element, offset: FeedbackAnchor['offset']): { x: number; y: number } {
  const rect = el.getBoundingClientRect();
  const view = el.ownerDocument.defaultView;
  return {
    x: rect.left + offset.x * rect.width + (view?.scrollX ?? 0),
    y: rect.top + offset.y * rect.height + (view?.scrollY ?? 0),
  };
}

/**
 * Hidden by CSS (`display: none` on it or an ancestor, `visibility: hidden`) or, where the
 * browser does layout, without any box (`getClientRects()` empty). happy-dom has no layout and
 * returns no rects for anything, so the rect check only applies when `<html>` itself has one.
 */
export function isVisible(el: Element): boolean {
  if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ visibilityProperty: true })) return false;
  const hasLayout = el.ownerDocument.documentElement.getClientRects().length > 0;
  return !hasLayout || el.getClientRects().length > 0;
}

/**
 * Resolves a positional XPath as built by `buildAnchor` (`/html/body/div[2]/p`, with
 * `*[local-name()='svg']` steps for non-HTML elements) by walking it, since not every DOM we run
 * in has `document.evaluate`.
 */
export function resolveXPath(doc: Document, xpath: string): Element | null {
  if (!xpath.startsWith('/')) return null;
  let children: Element[] = doc.documentElement ? [doc.documentElement] : [];
  let node: Element | null = null;
  for (const step of xpath.slice(1).split('/')) {
    const match = /^(?:\*\[local-name\(\)='([^']+)'\]|([A-Za-z][\w.-]*))(?:\[(\d+)\])?$/.exec(step);
    if (!match) return null;
    const [, foreignName, htmlName, position] = match;
    const same = children.filter((c) =>
      htmlName ? c.localName === htmlName && c.namespaceURI === HTML_NS : c.localName === foreignName && c.namespaceURI !== HTML_NS,
    );
    node = same[position ? Number(position) - 1 : 0] ?? null;
    if (!node) return null;
    children = Array.from(node.children);
  }
  return node;
}

const HTML_NS = 'http://www.w3.org/1999/xhtml';

function anchorScope(doc: Document, key: string | null): Element | null {
  if (key === null) return null;
  return Array.from(doc.querySelectorAll('[data-feedback-anchor]')).find((el) => el.getAttribute('data-feedback-anchor') === key) ?? null;
}

/** With a stored key, only elements whose nearest anchor is that key count. */
function inAnchor(el: Element, key: string | null): boolean {
  return key === null || el.closest('[data-feedback-anchor]')?.getAttribute('data-feedback-anchor') === key;
}

function querySelector(doc: Document, selector: string | null): Element | null {
  if (!selector) return null;
  try {
    return doc.querySelector(selector);
  } catch {
    return null;
  }
}

/** Elements in `scope` with the stored tag, the one at the stored sibling index first. */
function fingerprintMatches(scope: Element, fingerprint: FeedbackAnchor['fingerprint']): Element[] {
  const sameTag = Array.from(scope.getElementsByTagName(fingerprint.tag));
  return sameTag.sort((x, y) => Number(atIndex(y, fingerprint)) - Number(atIndex(x, fingerprint)));
}

function atIndex(el: Element, fingerprint: FeedbackAnchor['fingerprint']): boolean {
  return sameTagSiblings(el).indexOf(el) === fingerprint.index;
}

/** The innermost elements in `root` whose quoted text equals the stored quote exactly. */
function quoteMatches(root: Element | null, quote: FeedbackAnchor['quote']): Element[] {
  if (!root || !quote) return [];
  // Cheap filter first: masked text is left out of quotes, so match words rather than the string.
  const words = quote.exact.split(' ');
  const matches = Array.from(root.querySelectorAll('*')).filter((el) => {
    const text = el.textContent ?? '';
    return words.every((w) => text.includes(w)) && buildQuote(el)?.exact === quote.exact;
  });
  return matches.filter((el) => !matches.some((other) => other !== el && el.contains(other)));
}

function verify(el: Element, a: FeedbackAnchor): number {
  if (!a.quote) return verifyFingerprint(el, a.fingerprint);
  const found = buildQuote(el);
  if (!found) return VERIFY.other;
  if (found.exact === a.quote.exact) return VERIFY.exact;
  const contextMatches = (a.quote.prefix !== '' || a.quote.suffix !== '')
    && found.prefix === a.quote.prefix && found.suffix === a.quote.suffix;
  if (contextMatches || similarity(found.exact, a.quote.exact) >= SIMILARITY_MIN) return VERIFY.similar;
  return VERIFY.other;
}

/** For elements without text: tag, role and aria-label must agree; the sibling index or a label makes it exact. */
function verifyFingerprint(el: Element, fingerprint: FeedbackAnchor['fingerprint']): number {
  const same = el.localName === fingerprint.tag
    && fingerprintAttr(el, 'role') === fingerprint.role
    && fingerprintAttr(el, 'aria-label') === fingerprint.ariaLabel;
  if (!same) return VERIFY.other;
  return fingerprint.ariaLabel !== null || atIndex(el, fingerprint) ? VERIFY.exact : VERIFY.similar;
}

/** 1 − Levenshtein distance / length of the longer string. */
function similarity(a: string, b: string): number {
  const longer = Math.max(a.length, b.length);
  if (longer === 0) return 1;
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return 1 - previous[b.length] / longer;
}
