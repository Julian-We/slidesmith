/**
 * Rules for inline text editing (Phase 1) and for the per-slide HTML editor.
 *
 * Editing happens on a preview copy of the deck; these functions decide which elements can be
 * edited and turn the edited markup back into clean HTML for the saved deck.
 */

import { isMathBlock } from './math';

/** Elements that can hold editable text. */
export const TEXT_BLOCK_SELECTOR =
  'h1, h2, h3, h4, h5, h6, p, li, blockquote, td, th, figcaption, dt, dd, div';

/** Block-level content that makes an element a container rather than a text block. */
const BLOCK_DESCENDANT_SELECTOR = `${TEXT_BLOCK_SELECTOR}, ul, ol, dl, table, section, figure, video, iframe, svg, canvas, pre, hr, form, img, audio, object, embed`;

/** Text inside these is never edited inline (use the HTML editor). */
const EXCLUDED_ANCESTOR_SELECTOR =
  'aside.notes, svg, pre, code, script, style, template, [contenteditable="false"], math';

/** Attribute the editor puts on preview elements to find their counterpart in the saved deck. */
export const NODE_ID_ATTR = 'data-ss-node';

/**
 * Leaf text blocks of a slide: they match {@link TEXT_BLOCK_SELECTOR}, contain no block-level
 * descendants, and are not inside notes, SVG, code or nested slides. A `div` additionally needs
 * some text (empty layout boxes are not text blocks).
 */
export function findEditableBlocks(section: Element): Element[] {
  const result: Element[] = [];
  for (const el of Array.from(section.querySelectorAll(TEXT_BLOCK_SELECTOR))) {
    if (el.closest('section') !== section) continue; // belongs to a nested slide
    const excluded = el.parentElement?.closest(EXCLUDED_ANCESTOR_SELECTOR);
    if (excluded && section.contains(excluded)) continue;
    if (el.matches(EXCLUDED_ANCESTOR_SELECTOR)) continue;
    if (el.querySelector(BLOCK_DESCENDANT_SELECTOR)) continue;
    if (isMathBlock(el)) continue; // edited in the math dialog
    // Empty divs are layout boxes, unless they are text placeholders from a template.
    if (
      el.localName === 'div' &&
      !(el.textContent ?? '').trim() &&
      !el.hasAttribute('data-placeholder') &&
      !el.hasAttribute('data-ss-shape-text')
    )
      continue;
    result.push(el);
  }
  return result;
}

const NBSP = ' ';
const INLINE_ARTIFACTS = new Set(['b', 'i', 'strong', 'em', 'u', 'span', 'font']);

/**
 * Clean the content of an element edited with contenteditable and return its inner HTML.
 *
 * - Elements that existed before editing (they carry {@link NODE_ID_ATTR}) get their original
 *   attributes back from `original(id)`, which drops anything reveal.js or the browser added at
 *   runtime (fragment classes, indices, inline styles).
 * - New `<span>`/`<font>` wrappers created by the browser are unwrapped; new empty inline
 *   elements are removed.
 * - A trailing `<br>` placeholder is removed.
 * - Non-breaking spaces the browser inserts while typing (at the start/end of the text, or next to
 *   another space) become normal spaces. A non-breaking space between two other characters,
 *   e.g. `Kitchen&nbsp;Sink`, is kept because it was most likely written on purpose.
 *
 * `el` is not modified.
 */
export function cleanEditedHtml(
  el: Element,
  original: (id: string) => Element | undefined,
): string {
  const root = el.cloneNode(true) as Element;

  for (const node of Array.from(root.querySelectorAll('*'))) {
    const id = node.getAttribute(NODE_ID_ATTR);
    const source = id ? original(id) : undefined;
    if (source) {
      for (const attr of Array.from(node.attributes)) node.removeAttribute(attr.name);
      for (const attr of Array.from(source.attributes)) {
        if (attr.namespaceURI) node.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
        else node.setAttribute(attr.name, attr.value);
      }
      continue;
    }
    node.removeAttribute(NODE_ID_ATTR);
    const name = node.localName;
    if (name === 'span' || name === 'font') {
      node.replaceWith(...Array.from(node.childNodes));
    } else if (INLINE_ARTIFACTS.has(name) && !node.textContent && !node.querySelector('*')) {
      node.remove();
    }
  }

  // Trailing <br> placeholder (ignoring trailing whitespace text).
  let last = root.lastChild;
  while (last && last.nodeType === 3 && !(last as Text).data.trim()) last = last.previousSibling;
  if (last && last.nodeType === 1 && (last as Element).localName === 'br') last.remove();

  normalizeTypedNbsp(root);
  return root.innerHTML;
}

function textNodes(root: Node): Text[] {
  const out: Text[] = [];
  const walk = (n: Node) => {
    for (const child of Array.from(n.childNodes)) {
      if (child.nodeType === 3) out.push(child as Text);
      else if (child.nodeType === 1) walk(child);
    }
  };
  walk(root);
  return out;
}

function normalizeTypedNbsp(root: Element): void {
  const nodes = textNodes(root);
  const full = nodes.map((n) => n.data).join('');
  if (!full.includes(NBSP)) return;
  const chars = full.split('');
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] !== NBSP) continue;
    const prev = i > 0 ? full[i - 1] : undefined;
    const next = i < full.length - 1 ? full[i + 1] : undefined;
    const isSpace = (c: string | undefined) => c === ' ' || c === NBSP || c === '\n' || c === '\t';
    if (prev === undefined || next === undefined || isSpace(prev) || isSpace(next)) chars[i] = ' ';
  }
  let pos = 0;
  for (const node of nodes) {
    const updated = chars.slice(pos, pos + node.data.length).join('');
    if (updated !== node.data) node.data = updated;
    pos += node.data.length;
  }
}

export type SlidesEditResult = { ok: true; sections: Element[] } | { ok: false; error: string };

/**
 * Parse the text of the per-slide HTML editor. It must consist of one or more `<section>`
 * elements (several sections add slides after the edited one); comments and whitespace between
 * them are allowed, anything else is rejected with a message.
 */
export function parseSlidesEdit(html: string, doc: Document): SlidesEditResult {
  const template = doc.createElement('template');
  template.innerHTML = html;
  const sections: Element[] = [];
  for (const node of Array.from(template.content.childNodes)) {
    if (node.nodeType === 8) continue;
    if (node.nodeType === 3) {
      if ((node as Text).data.trim()) {
        return {
          ok: false,
          error: `Text outside a <section>: "${(node as Text).data.trim().slice(0, 40)}"`,
        };
      }
      continue;
    }
    if (node.nodeType === 1 && (node as Element).localName === 'section') {
      sections.push(node as Element);
      continue;
    }
    return {
      ok: false,
      error: `Only <section> elements are allowed at the top level, found <${(node as Element).localName}>`,
    };
  }
  if (sections.length === 0)
    return { ok: false, error: 'The HTML must contain a <section> element.' };
  return { ok: true, sections: sections.map((s) => doc.importNode(s, true)) };
}
