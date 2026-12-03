/**
 * Readable HTML for slides: indentation-aware insertion of new elements, and the "Format" command
 * of the HTML editor. Whitespace is only added or changed between block-level elements (and
 * between a slide's top-level children), never inside text blocks, `<pre>`, `<svg>`, scripts or
 * code, so the rendered slide doesn't change.
 */

function isWhitespaceText(node: Node | null): node is Text {
  return !!node && node.nodeType === 3 && !(node.textContent ?? '').trim();
}

/** The whitespace at the start of `el`'s line (from the text node before it), or ''. */
export function lineIndent(el: Element): string {
  const prev = el.previousSibling;
  if (prev?.nodeType === 3) {
    const m = /\n([ \t]*)$/.exec(prev.textContent ?? '');
    if (m) return m[1]!;
  }
  return '';
}

/**
 * Insert `node` into `parent` before `ref` (null = at the end), on its own line. Uses the
 * whitespace already used between the children; for a parent without it (e.g. an empty
 * `<section></section>`), the parent's indentation + 2 spaces, and closes on its own line.
 */
export function insertChildIndented(parent: Element, node: Node, ref: Node | null = null): void {
  const doc = parent.ownerDocument;
  const firstEl = parent.firstElementChild;
  const existing =
    firstEl && isWhitespaceText(firstEl.previousSibling)
      ? firstEl.previousSibling.textContent!
      : null;
  const childWs = existing ?? `\n${lineIndent(parent)}  `;
  if (ref) {
    parent.insertBefore(node, ref);
    parent.insertBefore(doc.createTextNode(childWs), ref);
    return;
  }
  // At the end: after the last non-whitespace child, keep the closing whitespace after it.
  let tail: Node | null = parent.lastChild;
  while (
    tail &&
    isWhitespaceText(tail) &&
    tail.previousSibling &&
    isWhitespaceText(tail.previousSibling)
  ) {
    tail = tail.previousSibling;
  }
  if (tail && isWhitespaceText(tail)) {
    parent.insertBefore(doc.createTextNode(childWs), tail);
    parent.insertBefore(node, tail);
  } else {
    parent.append(doc.createTextNode(childWs), node, doc.createTextNode(`\n${lineIndent(parent)}`));
  }
}

const BLOCK = new Set(
  'address article aside blockquote details dialog dd div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li main nav ol p pre section table tbody thead tfoot tr td th ul canvas video audio iframe script style template noscript'.split(
    ' ',
  ),
);
/** Never formatted inside. */
const PRESERVE = new Set(['pre', 'textarea', 'script', 'style', 'svg', 'math', 'code', 'template']);

function canFormat(el: Element, isSlide: boolean): boolean {
  if (PRESERVE.has(el.localName)) return false;
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === 3) {
      if ((node.textContent ?? '').trim()) return false;
    } else if (node.nodeType === 1) {
      if (!isSlide && !BLOCK.has((node as Element).localName)) return false;
    }
  }
  return el.childNodes.length > 0;
}

function formatElement(el: Element, indent: string, isSlide: boolean): void {
  if (!canFormat(el, isSlide)) return;
  const doc = el.ownerDocument;
  const kids = Array.from(el.childNodes).filter((n) => !isWhitespaceText(n));
  el.replaceChildren();
  for (const kid of kids) {
    el.append(doc.createTextNode(`\n${indent}  `), kid);
    if (kid.nodeType === 1) {
      const child = kid as Element;
      formatElement(child, `${indent}  `, child.localName === 'section');
    }
  }
  el.append(doc.createTextNode(`\n${indent}`));
}

/**
 * Format a slide `<section>` in place: one element per line, nested block containers (lists,
 * layout divs, nested slides) indented by two spaces from `indent` (the slide's own indentation).
 */
export function formatSlide(section: Element, indent = ''): void {
  formatElement(section, indent, true);
}
