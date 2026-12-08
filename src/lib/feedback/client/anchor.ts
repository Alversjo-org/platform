import { finder } from '@medv/finder';
import type { FeedbackAnchor } from '@/db/schema';
import { ANCHOR_LIMITS } from '../limits';
import { isMasked, maskedElements } from './mask';

const QUOTE_MAX = ANCHOR_LIMITS.quoteExact;
const CONTEXT_CHARS = 32;
const LABEL_TEXT_MAX = 40;

/** Pin mode can't pick the page itself, private areas or the feedback UI. */
export function isPickable(el: Element): boolean {
  if (el === el.ownerDocument.documentElement || el === el.ownerDocument.body) return false;
  return el.closest('[data-feedback-private], [data-feedback-ui]') === null;
}

/** Everything a pin stores to find `el` again later. `click` is where the member clicked. */
export function buildAnchor(el: Element, click: { clientX: number; clientY: number }): FeedbackAnchor {
  const quote = buildQuote(el);
  const fingerprint = buildFingerprint(el);
  return {
    anchorKey: within(el.closest('[data-feedback-anchor]')?.getAttribute('data-feedback-anchor') ?? null, ANCHOR_LIMITS.anchorKey),
    selector: within(buildSelector(el), ANCHOR_LIMITS.selector),
    xpath: within(buildXPath(el), ANCHOR_LIMITS.xpath),
    quote,
    fingerprint,
    offset: buildOffset(el, click),
    label: buildLabel(el, fingerprint, quote ? labelText(el) : '').slice(0, ANCHOR_LIMITS.label),
  };
}

/** A locator over the server's limit is useless cut short: drop it (the other locators still find the element). */
function within(value: string | null, max: number): string | null {
  return value !== null && value.length <= max ? value : null;
}

function buildSelector(el: Element): string | null {
  try {
    return finder(el, {
      className: (c) => !/^(css-|_|[a-z]+-[0-9a-f]{5,})/.test(c) && !c.includes(':'),
      seedMinLength: 2,
    });
  } catch {
    return null;
  }
}

/** Positional XPath from the root, e.g. `/html/body/div[2]/p`. */
function buildXPath(el: Element): string | null {
  const steps: string[] = [];
  for (let node: Element | null = el; node; node = node.parentElement) {
    const name = node.namespaceURI === 'http://www.w3.org/1999/xhtml' ? node.localName : `*[local-name()='${node.localName}']`;
    const same = sameTagSiblings(node);
    steps.unshift(same.length > 1 ? `${name}[${same.indexOf(node) + 1}]` : name);
  }
  return steps.length ? `/${steps.join('/')}` : null;
}

export function sameTagSiblings(el: Element): Element[] {
  const siblings = el.parentElement ? Array.from(el.parentElement.children) : [el];
  return siblings.filter((s) => s.localName === el.localName && s.namespaceURI === el.namespaceURI);
}

/** An attribute as the fingerprint stores it (clipped to the server's limit); compare re-found elements the same way. */
export function fingerprintAttr(el: Element, name: 'role' | 'aria-label'): string | null {
  return el.getAttribute(name)?.slice(0, ANCHOR_LIMITS.fingerprint) ?? null;
}

function buildFingerprint(el: Element): FeedbackAnchor['fingerprint'] {
  return {
    tag: el.localName.slice(0, ANCHOR_LIMITS.fingerprint),
    role: fingerprintAttr(el, 'role'),
    ariaLabel: fingerprintAttr(el, 'aria-label'),
    index: sameTagSiblings(el).indexOf(el),
  };
}

/**
 * The element's own text plus a little of its parent's text on either side. Text inside masked
 * elements (private areas, form fields, editors, the feedback UI) is left out entirely.
 */
export function buildQuote(el: Element): FeedbackAnchor['quote'] {
  // A form field has no text of its own; anything inside a masked element is private.
  if (isMasked(el)) return null;
  const scope = el.parentElement ?? el;
  let before = '';
  let exact = '';
  let after = '';
  for (const text of visibleTextNodes(scope)) {
    const value = text.data;
    if (el.contains(text)) exact += value;
    else if (el.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_PRECEDING) before += value;
    else after += value;
  }
  exact = collapse(exact);
  if (!exact) return null;
  return {
    exact: exact.slice(0, QUOTE_MAX),
    prefix: collapse(before).slice(-CONTEXT_CHARS).trimStart(),
    suffix: collapse(after).slice(0, CONTEXT_CHARS).trimEnd(),
  };
}

/** Text nodes under `root`, skipping masked subtrees and script/style content. */
function visibleTextNodes(root: Element): Text[] {
  const masked = maskedElements(root);
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const result: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || parent.closest('script, style, noscript, template')) continue;
    if (masked.some((m) => m.contains(node))) continue;
    result.push(node as Text);
  }
  return result;
}

/**
 * The element's visible text for its label: like the quote, but texts of separate elements are
 * joined with a space ("NOV 29 Sauna", not "NOV29Sauna"). Text nodes sharing a parent (React
 * splits `{name}’s` into two) stay together. The quote keeps plain concatenation: re-finding
 * compares it against the page.
 */
function labelText(el: Element): string {
  let text = '';
  let parent: Element | null = null;
  for (const node of visibleTextNodes(el)) {
    text += (parent && node.parentElement !== parent ? ' ' : '') + node.data;
    parent = node.parentElement;
  }
  return collapse(text);
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function buildOffset(el: Element, click: { clientX: number; clientY: number }): FeedbackAnchor['offset'] {
  const rect = el.getBoundingClientRect();
  return {
    x: fraction(click.clientX - rect.left, rect.width),
    y: fraction(click.clientY - rect.top, rect.height),
  };
}

function fraction(distance: number, size: number): number {
  if (!(size > 0)) return 0.5;
  return Math.min(1, Math.max(0, distance / size));
}

/** A short description such as `button "Sign up"`, `link "Events"` or `div`. */
function buildLabel(el: Element, fingerprint: FeedbackAnchor['fingerprint'], text: string): string {
  const kind = fingerprint.role ?? implicitRole(el) ?? fingerprint.tag;
  const name = collapse(fingerprint.ariaLabel ?? '') || text;
  if (!name) return kind;
  const short = name.length > LABEL_TEXT_MAX ? `${name.slice(0, LABEL_TEXT_MAX - 1)}…` : name;
  return `${kind} "${short}"`;
}

function implicitRole(el: Element): string | null {
  if (el.localName === 'a' && el.hasAttribute('href')) return 'link';
  if (el.localName === 'button') return 'button';
  return null;
}
