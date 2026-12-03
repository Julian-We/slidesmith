/**
 * Parse and serialize reveal.js decks without losing content.
 *
 * The deck's DOM is the single source of truth: callers edit the parsed Document in place and
 * serialize it back. Nothing is regenerated from an internal model, so markup slidesmith does not
 * understand (custom elements, attributes, scripts, comments, foreign SVG namespaces) survives.
 *
 * Only standard DOM APIs are used, so the same code runs in the browser (native DOMParser) and in
 * Node (jsdom's DOMParser, which is backed by the spec-compliant parse5 parser).
 */

/** Minimal DOMParser shape, so callers can pass `new DOMParser()` or jsdom's `window.DOMParser`. */
export interface DomParserLike {
  parseFromString(source: string, type: 'text/html'): Document;
}

export function parseDeck(html: string, parser: DomParserLike): Document {
  return parser.parseFromString(html, 'text/html');
}

/**
 * Serialize a whole document: doctype, any top-level comments, and the `<html>` element.
 *
 * Two parser quirks would otherwise change content on every save:
 * - Whitespace after `</html>` is moved into `<body>` by the parser, so nothing (not even a
 *   newline) is written after the `<html>` element except top-level comments, glued directly.
 * - The parser drops one leading newline inside `<pre>`, `<textarea>` and `<listing>`, but the
 *   serializer does not write it back. Without compensation, each save would eat one newline.
 */
export function serializeDeck(doc: Document): string {
  const restore = protectLeadingNewlines(doc);
  try {
    let out = '';
    let afterHtml = false;
    for (const node of Array.from(doc.childNodes)) {
      let chunk: string | null = null;
      switch (node.nodeType) {
        case 10: // DOCUMENT_TYPE_NODE
          chunk = serializeDoctype(node as DocumentType);
          break;
        case 8: // COMMENT_NODE
          chunk = `<!--${(node as Comment).data}-->`;
          break;
        case 1: // ELEMENT_NODE
          chunk = (node as Element).outerHTML;
          break;
        default:
          // Text and processing instructions cannot be direct children of an HTML Document.
          break;
      }
      if (chunk === null) continue;
      out += out && !afterHtml ? `\n${chunk}` : chunk;
      if (node.nodeType === 1) afterHtml = true;
    }
    return out;
  } finally {
    restore();
  }
}

const NEWLINE_EATING_ELEMENTS = new Set(['pre', 'textarea', 'listing']);
const HTML_NS = 'http://www.w3.org/1999/xhtml';

/**
 * Temporarily prepend "\n" to the first text child of `<pre>`/`<textarea>`/`<listing>` when it
 * already starts with a newline, so the serialized output re-parses to the same text.
 * Returns a function that undoes the change.
 */
function protectLeadingNewlines(start: ParentNode, includeSelf = false): () => void {
  const touched: Text[] = [];
  const protect = (el: Element) => {
    if (el.namespaceURI !== HTML_NS || !NEWLINE_EATING_ELEMENTS.has(el.localName)) return;
    const first = el.firstChild;
    if (first && first.nodeType === 3 && (first as Text).data.startsWith('\n')) {
      (first as Text).data = `\n${(first as Text).data}`;
      touched.push(first as Text);
    }
  };
  const visit = (root: ParentNode) => {
    for (const el of Array.from(root.querySelectorAll('pre, textarea, listing, template'))) {
      if (el.localName === 'template' && el.namespaceURI === HTML_NS) {
        visit((el as HTMLTemplateElement).content);
        continue;
      }
      protect(el);
    }
  };
  if ((start as Node).nodeType === 1) {
    // Only the root's own start tag eats a newline when re-parsed as part of outerHTML; assigning
    // `innerHTML` to a <pre> does not, so the root is protected only for outerHTML.
    if (includeSelf) protect(start as Element);
    if ((start as Element).localName === 'template') visit((start as HTMLTemplateElement).content);
  }
  visit(start);
  return () => {
    for (const text of touched) text.data = text.data.slice(1);
  };
}

/**
 * `el.innerHTML`, but safe to assign back with `innerHTML =` without losing a leading newline in
 * `<pre>`/`<textarea>` (see {@link serializeDeck}). Use for snapshots and the HTML editor.
 */
export function innerHtmlOf(el: Element): string {
  const restore = protectLeadingNewlines(el);
  try {
    return el.innerHTML;
  } finally {
    restore();
  }
}

/** `el.outerHTML` with the same leading-newline protection as {@link innerHtmlOf}. */
export function outerHtmlOf(el: Element): string {
  const restore = protectLeadingNewlines(el, true);
  try {
    return el.outerHTML;
  } finally {
    restore();
  }
}

function serializeDoctype(dt: DocumentType): string {
  let s = `<!DOCTYPE ${dt.name}`;
  if (dt.publicId) s += ` PUBLIC "${dt.publicId}"`;
  if (dt.systemId) s += dt.publicId ? ` "${dt.systemId}"` : ` SYSTEM "${dt.systemId}"`;
  return `${s}>`;
}

/** A slide in the deck: horizontal index `h`, vertical index `v` (0 for top-level slides). */
export interface SlideRef {
  h: number;
  v: number;
  /** `[h]` for top-level slides and stacks, `[h, v]` inside a vertical stack. */
  path: [number] | [number, number];
  element: HTMLElement;
  /** True for a horizontal `<section>` that only groups vertical slides. */
  isStack: boolean;
}

/** The `.reveal .slides` container, or null if the document is not a reveal deck. */
export function getSlidesContainer(doc: Document): HTMLElement | null {
  return doc.querySelector<HTMLElement>('.reveal > .slides');
}

/**
 * List slides in presentation order. A horizontal section containing nested sections is a
 * vertical stack: it is listed with `isStack: true`, followed by its vertical slides.
 */
export function listSlides(doc: Document): SlideRef[] {
  const container = getSlidesContainer(doc);
  if (!container) return [];
  const result: SlideRef[] = [];
  childSections(container).forEach((section, h) => {
    const vertical = childSections(section);
    if (vertical.length === 0) {
      result.push({ h, v: 0, path: [h], element: section, isStack: false });
      return;
    }
    result.push({ h, v: 0, path: [h], element: section, isStack: true });
    vertical.forEach((child, v) =>
      result.push({ h, v, path: [h, v], element: child, isStack: false }),
    );
  });
  return result;
}

function childSections(parent: Element): HTMLElement[] {
  return Array.from(parent.children).filter((el): el is HTMLElement => el.localName === 'section');
}
