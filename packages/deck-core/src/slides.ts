/**
 * Slide addressing. A path is `[h]` for a top-level slide (or a vertical stack) and `[h, v]` for a
 * slide inside a vertical stack, matching reveal.js indices.
 */
import { getSlidesContainer } from './deck';

export type SlidePath = [number] | [number, number];

function childSections(parent: Element): Element[] {
  return Array.from(parent.children).filter((el) => el.localName === 'section');
}

export function isStack(section: Element): boolean {
  return childSections(section).length > 0;
}

/** The section at `path`, or null. `[h]` on a stack returns the stack element itself. */
export function getSlideAt(doc: Document, path: readonly number[]): Element | null {
  const container = getSlidesContainer(doc);
  if (!container || path.length === 0 || path.length > 2) return null;
  const top = childSections(container)[path[0]!];
  if (!top || path.length === 1) return top ?? null;
  return childSections(top)[path[1]!] ?? null;
}

/** Path of a section in its document, or null if it is not a slide. */
export function slidePath(section: Element): SlidePath | null {
  const parent = section.parentElement;
  if (!parent || section.localName !== 'section') return null;
  const index = childSections(parent).indexOf(section);
  if (parent.matches('.reveal > .slides')) return [index];
  const grand = parent.parentElement;
  if (parent.localName === 'section' && grand?.matches('.reveal > .slides')) {
    return [childSections(grand).indexOf(parent), index];
  }
  return null;
}

/** The innermost slide section containing `node` (a leaf slide, not a stack). */
export function closestSlide(node: Node): Element | null {
  let el: Element | null = node.nodeType === 1 ? (node as Element) : node.parentElement;
  while (el) {
    if (el.localName === 'section' && slidePath(el)) return el;
    el = el.parentElement;
  }
  return null;
}

/** The text of the slide's first heading (whitespace collapsed), or ''. */
export function slideHeading(section: Element, maxLength = 60): string {
  const text = (section.querySelector('h1, h2, h3, h4, h5, h6')?.textContent ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text;
}

/** Short human-readable title: first heading, else the first text, truncated. */
export function slideTitle(section: Element, maxLength = 60): string {
  const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  const heading = section.querySelector('h1, h2, h3, h4, h5, h6');
  let text = clean(heading?.textContent);
  if (!text) {
    const clone = section.cloneNode(true) as Element;
    clone.querySelectorAll('aside.notes, script, style, template, svg').forEach((n) => n.remove());
    text = clean(clone.textContent);
  }
  if (text.length > maxLength) text = `${text.slice(0, maxLength - 1).trimEnd()}…`;
  return text;
}
