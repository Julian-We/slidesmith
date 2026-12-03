import { insertChildIndented } from './format';

/**
 * Speaker notes: `<aside class="notes">` inside a slide (edited as HTML), or a `data-notes`
 * attribute on the `<section>` (edited as plain text). reveal.js joins several asides; slidesmith
 * edits a slide's notes only when there is at most one.
 */

export type SlideNotes =
  | { kind: 'none' }
  | { kind: 'aside'; element: Element }
  | { kind: 'attribute'; text: string }
  | { kind: 'multiple' };

function ownAsides(section: Element): Element[] {
  return Array.from(section.querySelectorAll('aside.notes')).filter(
    (el) => el.closest('section') === section,
  );
}

export function findNotes(section: Element): SlideNotes {
  if (section.hasAttribute('data-notes')) {
    return { kind: 'attribute', text: section.getAttribute('data-notes') ?? '' };
  }
  const asides = ownAsides(section);
  if (asides.length === 0) return { kind: 'none' };
  if (asides.length > 1) return { kind: 'multiple' };
  return { kind: 'aside', element: asides[0]! };
}

function isBlank(html: string, doc: Document): boolean {
  const tpl = doc.createElement('template');
  tpl.innerHTML = html;
  return !(tpl.content.textContent ?? '').trim() && !tpl.content.querySelector('img, svg, video');
}

function isWhitespace(node: Node | null): node is Text {
  return !!node && node.nodeType === 3 && !(node.textContent ?? '').trim();
}

/**
 * Set the notes of a slide from HTML. Creates the aside at the end of the slide when needed and
 * removes it again when the notes become empty (unless it has attributes besides `class`).
 * Slides with a `data-notes` attribute get the text content; slides with several asides are left
 * unchanged (returns false).
 */
export function setNotesHtml(section: Element, html: string): boolean {
  const doc = section.ownerDocument;
  const notes = findNotes(section);
  const blank = isBlank(html, doc);
  if (notes.kind === 'multiple') return false;
  if (notes.kind === 'attribute') {
    const tpl = doc.createElement('template');
    tpl.innerHTML = html;
    section.setAttribute('data-notes', blank ? '' : (tpl.content.textContent ?? ''));
    return true;
  }
  if (notes.kind === 'aside') {
    const aside = notes.element;
    const plain =
      aside.attributes.length === 1 && (aside.getAttribute('class') ?? '').trim() === 'notes';
    if (blank && plain) {
      if (isWhitespace(aside.previousSibling)) aside.previousSibling.remove();
      aside.remove();
    } else {
      aside.innerHTML = blank ? '' : html;
    }
    return true;
  }
  if (blank) return true;
  const aside = doc.createElement('aside');
  aside.setAttribute('class', 'notes');
  aside.innerHTML = html;
  insertChildIndented(section, aside);
  return true;
}
