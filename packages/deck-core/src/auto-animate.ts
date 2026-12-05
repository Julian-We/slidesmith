/**
 * Auto-animate between consecutive slides. reveal.js animates from slide A to slide B when both
 * have `data-auto-animate` (and B has no `data-auto-animate-restart`). slidesmith's toggle
 * "Auto-animate from previous slide" on B manages the attributes of A and B so that other pairs
 * (the slide before A, the slide after B) keep their behaviour.
 */
import { listSlides } from './deck';
import { positionableChildren } from './layout';

const ATTR = 'data-auto-animate';
const RESTART = 'data-auto-animate-restart';

/** Leaf slides in presentation order. */
function leafSlides(doc: Document): Element[] {
  return listSlides(doc)
    .filter((s) => !s.isStack)
    .map((s) => s.element);
}

function neighbours(section: Element): { prev: Element | null; next: Element | null } {
  const slides = leafSlides(section.ownerDocument);
  const i = slides.indexOf(section);
  return { prev: i > 0 ? slides[i - 1]! : null, next: i >= 0 ? (slides[i + 1] ?? null) : null };
}

function animatesFrom(slide: Element, prev: Element | null): boolean {
  return (
    !!prev && slide.hasAttribute(ATTR) && prev.hasAttribute(ATTR) && !slide.hasAttribute(RESTART)
  );
}

/** True when the slide auto-animates from the slide before it. */
export function isAutoAnimateFromPrevious(section: Element): boolean {
  return animatesFrom(section, neighbours(section).prev);
}

/** Can the toggle be used (there is a previous slide)? */
export function canAutoAnimate(section: Element): boolean {
  return neighbours(section).prev !== null;
}

/** Key reveal.js would match two elements by (roughly), or null. */
function matchKey(el: Element): string | null {
  const name = el.localName;
  // Inline SVGs (same file → same id prefix): reveal.js would otherwise fade the whole figure in.
  const prefix = name === 'svg' ? el.getAttribute('data-ss-svg') : null;
  if (prefix) return `svg:${prefix}`;
  // Shapes: by their SVG's prefix (kept when a slide is duplicated).
  if (name === 'div' && el.hasAttribute('data-ss-shape')) {
    const shapePrefix = el.querySelector(':scope > svg[data-ss-svg]')?.getAttribute('data-ss-svg');
    return shapePrefix ? `shape:${shapePrefix}` : null;
  }
  if (name === 'img' || name === 'video' || name === 'iframe') {
    const src = el.getAttribute('src');
    return src ? `${name}:${src}` : null;
  }
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  return text ? `${name}:${text}` : null;
}

function freeDataId(doc: Document): string {
  const used = new Set(
    Array.from(doc.querySelectorAll('[data-id]')).map((e) => e.getAttribute('data-id')),
  );
  let n = 1;
  while (used.has(`ss-aa-${n}`)) n++;
  return `ss-aa-${n}`;
}

/**
 * Give matching top-level elements of `prev` and `slide` a shared `data-id`, so the pairing
 * survives later edits (e.g. changed text). Existing `data-id`s are reused.
 */
export function pairAutoAnimateElements(prev: Element, slide: Element): void {
  const doc = slide.ownerDocument;
  const prevKids = positionableChildren(prev);
  const taken = new Set(
    positionableChildren(slide)
      .map((e) => e.getAttribute('data-id'))
      .filter((v): v is string => !!v),
  );
  const matchedPrev = new Set(
    prevKids.filter((e) => e.hasAttribute('data-id') && taken.has(e.getAttribute('data-id')!)),
  );
  for (const el of positionableChildren(slide)) {
    if (el.hasAttribute('data-id')) continue;
    const key = matchKey(el);
    const partner = key && prevKids.find((p) => !matchedPrev.has(p) && matchKey(p) === key);
    if (!partner) continue;
    let id = partner.getAttribute('data-id');
    if (id && taken.has(id)) continue; // that id already pairs with another element
    if (!id) {
      id = freeDataId(doc);
      partner.setAttribute('data-id', id);
    }
    el.setAttribute('data-id', id);
    taken.add(id);
    matchedPrev.add(partner);
  }
}

/** Turn "auto-animate from previous slide" on or off for `section`. Returns false if not possible. */
export function setAutoAnimateFromPrevious(section: Element, on: boolean): boolean {
  const { prev, next } = neighbours(section);
  if (!prev) return false;
  if (on === isAutoAnimateFromPrevious(section)) return true;
  if (on) {
    if (!prev.hasAttribute(ATTR)) {
      // prev now gets the attribute: keep it from animating from *its* previous slide.
      const before = neighbours(prev).prev;
      prev.setAttribute(ATTR, '');
      if (before?.hasAttribute(ATTR)) prev.setAttribute(RESTART, '');
    }
    section.setAttribute(ATTR, '');
    section.removeAttribute(RESTART);
    pairAutoAnimateElements(prev, section);
    return true;
  }
  // Off: section keeps the attribute (with restart) if the next slide animates from it.
  if (next && animatesFrom(next, section)) section.setAttribute(RESTART, '');
  else {
    section.removeAttribute(ATTR);
    section.removeAttribute(RESTART);
  }
  // prev keeps its attribute only if it animates from its own previous slide.
  if (!animatesFrom(prev, neighbours(prev).prev)) {
    prev.removeAttribute(ATTR);
    prev.removeAttribute(RESTART);
  }
  return true;
}
