/**
 * Inline SVG import: parse an `.svg` file, sanitize it, give its ids a per-SVG prefix, and inline
 * it into a slide so its groups can be animated.
 *
 * - **Prefix** (`data-ss-svg="svg1"` on the root): ids become `svg1-<original>`, so several SVGs on
 *   one slide can't collide. The same file on another slide reuses the prefix, so its groups keep
 *   matching ids across slides (cross-slide animation). The UI shows the original ids.
 * - **Generated ids**: element children of a group with an id that have none get
 *   `<group>--<n>` (e.g. `svg1-PGCs--1`), so they can be animated one by one.
 * - **Referenced definitions** (gradients, clip paths, markers, `<use>` targets…) get per-copy
 *   ids (`…--c2`) when the same SVG is in the document more than once: references resolve to the
 *   first element with an id, which breaks once reveal.js hides that slide (`display:none`).
 * - **Sanitizing**: no scripts, `<foreignObject>`, event handlers, `javascript:` or external
 *   references (only `#…` and embedded `data:image/…`); everything else (including editor
 *   namespaces such as `affinity:`) is kept. `<style>` rules are scoped to the SVG.
 */

export const SVG_NS = 'http://www.w3.org/2000/svg';
export const XLINK_NS = 'http://www.w3.org/1999/xlink';
export const SVG_PREFIX_ATTR = 'data-ss-svg';
export const SVG_SRC_ATTR = 'data-ss-src';

const REMOVE_ELEMENTS = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'audio',
  'video',
  'handler',
  'listener',
]);
const NON_GRAPHIC = new Set(['defs', 'title', 'desc', 'metadata', 'style', 'script']);
const DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[\w+/=\s]*$/i;
const DANGEROUS_URL = /^\s*(?:javascript|vbscript|data|file):/i;

export type ParsedSvg = { ok: true; svg: Element } | { ok: false; reason: string };

/** Parse SVG source text (an `.svg` file) with an XML DOMParser. */
export function parseSvgSource(text: string, parser: DOMParser): ParsedSvg {
  const xml = parser.parseFromString(text, 'image/svg+xml');
  const root = xml.documentElement;
  if (!root || root.localName === 'parsererror' || xml.getElementsByTagName('parsererror').length) {
    return { ok: false, reason: 'The file is not a well-formed SVG.' };
  }
  if (root.localName !== 'svg' || root.namespaceURI !== SVG_NS) {
    return { ok: false, reason: 'The file is not an SVG image.' };
  }
  return { ok: true, svg: root };
}

// ---- CSS ----

/** Remove `@import`, external `url()` and `expression()` from CSS text. */
export function sanitizeCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@import[^;]*;?/gi, '')
    .replace(/expression\s*\(/gi, 'invalid(')
    .replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (m, _q, target: string) =>
      target.trim().startsWith('#') ? m : 'none',
    );
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Rewrite `url(#old)` references in CSS/attribute text. */
function renameUrlRefs(text: string, map: Map<string, string>): string {
  return text.replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g, (m, q: string, id: string) => {
    const next = map.get(id);
    return next ? `url(${q}#${next}${q})` : m;
  });
}

/** Prefix every selector of a CSS rule list; recurse into @media / @supports. */
function scopeRules(css: string, scope: string, ids: Map<string, string>): string {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open === -1) {
      out += css.slice(i);
      break;
    }
    // Find the matching closing brace.
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}') depth--;
      j++;
    }
    const prelude = css.slice(i, open);
    const body = css.slice(open + 1, j - 1);
    const head = prelude.trim();
    if (/^@(?:media|supports|layer|container)\b/i.test(head)) {
      out += `${prelude}{${scopeRules(body, scope, ids)}}`;
    } else if (head.startsWith('@')) {
      out += `${prelude}{${body}}`; // @font-face, @keyframes, @page: unchanged
    } else {
      const lead = /^\s*/.exec(prelude)![0];
      const selectors = head
        .split(',')
        .map((sel) => {
          const renamed = sel.trim().replace(/#([\w-]+)/g, (m, id: string) => {
            const next = ids.get(id);
            return next ? `#${next}` : m;
          });
          return renamed ? `${scope} ${renamed}` : renamed;
        })
        .join(', ');
      out += `${lead}${selectors} {${body}}`;
    }
    i = j;
  }
  return out;
}

/** Scope an SVG `<style>` block to `svg[data-ss-svg="prefix"]` and apply the id renames. */
export function scopeSvgCss(css: string, prefix: string, ids: Map<string, string>): string {
  return renameUrlRefs(scopeRules(sanitizeCss(css), `[${SVG_PREFIX_ATTR}="${prefix}"]`, ids), ids);
}

// ---- sanitizing ----

function isHrefAttr(attr: Attr): boolean {
  return attr.localName === 'href';
}

/** Remove everything that could run code or load external content; keep the rest. */
export function sanitizeSvg(svg: Element): void {
  for (const el of Array.from(svg.querySelectorAll('*'))) {
    const name = el.localName.toLowerCase();
    if (REMOVE_ELEMENTS.has(name)) {
      el.remove();
      continue;
    }
    if (
      (name === 'animate' || name === 'set') &&
      /href$/i.test(el.getAttribute('attributeName') ?? '')
    ) {
      el.remove();
      continue;
    }
    if (name === 'style') el.textContent = sanitizeCss(el.textContent ?? '');
  }
  for (const el of [svg, ...Array.from(svg.querySelectorAll('*'))]) {
    for (const attr of Array.from(el.attributes)) {
      const value = attr.value;
      const lname = attr.name.toLowerCase();
      if (lname.startsWith('on') || lname === 'xml:base') {
        el.removeAttributeNode(attr);
      } else if (isHrefAttr(attr)) {
        const v = value.trim();
        const ok = v.startsWith('#') || (el.localName === 'image' && DATA_IMAGE.test(v));
        if (!ok) el.removeAttributeNode(attr);
      } else if (lname === 'style') {
        el.setAttribute('style', sanitizeCss(value));
      } else if (DANGEROUS_URL.test(value)) {
        el.removeAttributeNode(attr);
      } else if (/url\(/i.test(value) && sanitizeCss(value) !== value) {
        el.removeAttributeNode(attr);
      }
    }
  }
}

// ---- ids ----

function graphicChildren(el: Element): Element[] {
  return Array.from(el.children).filter((c) => !NON_GRAPHIC.has(c.localName));
}

/** Escape a value for a double-quoted CSS attribute selector. */
function cssString(value: string): string {
  return value.replace(/["\\]/g, '\\$&');
}

/** Ids referenced inside the SVG (`url(#…)`, `href="#…"`, CSS in `<style>`). */
export function referencedIds(svg: Element): Set<string> {
  const ids = new Set<string>();
  const scan = (text: string) => {
    for (const m of text.matchAll(/url\(\s*['"]?#([^'")\s]+)/g)) ids.add(m[1]!);
  };
  for (const el of [svg, ...Array.from(svg.querySelectorAll('*'))]) {
    for (const attr of Array.from(el.attributes)) {
      if (isHrefAttr(attr) && attr.value.trim().startsWith('#'))
        ids.add(attr.value.trim().slice(1));
      else scan(attr.value);
    }
    if (el.localName === 'style') scan(el.textContent ?? '');
  }
  return ids;
}

/** Apply an id rename map to ids and every reference inside the SVG. */
function applyIdMap(svg: Element, map: Map<string, string>, restyle?: (css: string) => string) {
  if (!map.size && !restyle) return;
  for (const el of [svg, ...Array.from(svg.querySelectorAll('*'))]) {
    const id = el.getAttribute('id');
    if (id && map.has(id)) el.setAttribute('id', map.get(id)!);
    for (const attr of Array.from(el.attributes)) {
      if (attr.name === 'id') continue;
      if (isHrefAttr(attr)) {
        const v = attr.value.trim();
        if (v.startsWith('#') && map.has(v.slice(1))) attr.value = `#${map.get(v.slice(1))}`;
      } else if (attr.value.includes('url(')) {
        const next = renameUrlRefs(attr.value, map);
        if (next !== attr.value) attr.value = next;
      }
    }
    if (el.localName === 'style') {
      const css = el.textContent ?? '';
      el.textContent = restyle ? restyle(css) : renameUrlRefs(css, map);
    }
  }
}

/**
 * Prefix all ids (`svg1-…`), generate ids for the children of groups with ids, scope `<style>`
 * rules and mark the root with the prefix.
 */
export function prefixSvgIds(svg: Element, prefix: string): void {
  // Generated ids for unnamed children of named groups (stable: by position).
  for (const g of Array.from(svg.querySelectorAll('g[id]'))) {
    const base = g.getAttribute('id')!;
    graphicChildren(g).forEach((child, i) => {
      if (!child.hasAttribute('id')) child.setAttribute('id', `${base}--${i + 1}`);
    });
  }
  const map = new Map<string, string>();
  for (const el of [svg, ...Array.from(svg.querySelectorAll('[id]'))]) {
    const id = el.getAttribute('id');
    if (id) map.set(id, `${prefix}-${id}`);
  }
  svg.setAttribute(SVG_PREFIX_ATTR, prefix);
  applyIdMap(svg, map, (css) => scopeSvgCss(css, prefix, map));
}

/** Change an inline SVG's prefix (e.g. a copy on the same slide). */
export function reprefixSvg(svg: Element, prefix: string): void {
  const old = svg.getAttribute(SVG_PREFIX_ATTR);
  if (!old || old === prefix) return;
  const map = new Map<string, string>();
  for (const el of [svg, ...Array.from(svg.querySelectorAll('[id]'))]) {
    const id = el.getAttribute('id');
    if (id?.startsWith(`${old}-`)) map.set(id, `${prefix}-${id.slice(old.length + 1)}`);
  }
  svg.setAttribute(SVG_PREFIX_ATTR, prefix);
  const scope = new RegExp(`\\[${SVG_PREFIX_ATTR}="${escapeRegExp(old)}"\\]`, 'g');
  applyIdMap(svg, map, (css) =>
    renameUrlRefs(css, map)
      .replace(scope, `[${SVG_PREFIX_ATTR}="${prefix}"]`)
      .replace(/#([\w-]+)/g, (m, id: string) => (map.has(id) ? `#${map.get(id)}` : m)),
  );
}

/**
 * Give referenced definitions of `svg` per-copy ids when another element in the document has
 * the same id (see the module comment). Call after inserting or duplicating an inline SVG.
 */
export function uniquifySvgDefs(svg: Element, doc: Document = svg.ownerDocument): void {
  const map = new Map<string, string>();
  for (const id of referencedIds(svg)) {
    const own = svg.querySelector(`[id="${cssString(id)}"]`);
    if (!own) continue;
    const clash = Array.from(doc.querySelectorAll(`[id="${cssString(id)}"]`)).some(
      (el) => el !== own,
    );
    if (!clash) continue;
    const base = id.replace(/--c\d+$/, '');
    let n = 2;
    while (
      doc.querySelector(`[id="${cssString(`${base}--c${n}`)}"]`) ||
      [...map.values()].includes(`${base}--c${n}`)
    )
      n++;
    map.set(id, `${base}--c${n}`);
  }
  applyIdMap(svg, map, map.size ? (css) => renameUrlRefs(css, map) : undefined);
}

// ---- inlining ----

/**
 * A file reference that points outside the deck folder (root-relative or absolute path, `file:`
 * URL, or `../`): slidesmith can't read it, and the deck breaks when the folder is moved.
 */
export function isOutsideDeckUrl(src: string): boolean {
  const s = src.trim();
  return /^\/(?!\/)/.test(s) || /^file:/i.test(s) || /^\.\.(?:\/|$)/.test(s);
}

export function isInlineSvg(el: Element | null | undefined): boolean {
  return !!el && el.localName === 'svg' && el.hasAttribute(SVG_PREFIX_ATTR);
}

/** The SVG's prefix for a new copy of `src` on `section` (reused from other slides). */
export function chooseSvgPrefix(
  doc: Document,
  section: Element,
  src: string | null,
  reserved: readonly string[] = [],
): string {
  const all = Array.from(doc.querySelectorAll(`svg[${SVG_PREFIX_ATTR}]`));
  const used = new Set([...all.map((s) => s.getAttribute(SVG_PREFIX_ATTR)), ...reserved]);
  const onSlide = new Set(
    all.filter((s) => s.closest('section') === section).map((s) => s.getAttribute(SVG_PREFIX_ATTR)),
  );
  if (src) {
    const same = all.find(
      (s) => s.getAttribute(SVG_SRC_ATTR) === src && !onSlide.has(s.getAttribute(SVG_PREFIX_ATTR)),
    );
    if (same) return same.getAttribute(SVG_PREFIX_ATTR)!;
  }
  let n = 1;
  while (used.has(`svg${n}`)) n++;
  return `svg${n}`;
}

/** Natural size of an SVG in px: from its viewBox, else its width/height attributes. */
export function svgNaturalSize(svg: Element): { width: number; height: number } {
  const vb = (svg.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const num = (v: string | null) => {
    const m = /^\s*([\d.]+)\s*(px)?\s*$/.exec(v ?? '');
    return m ? Number(m[1]) : NaN;
  };
  const w = num(svg.getAttribute('width'));
  const h = num(svg.getAttribute('height'));
  if (w > 0 && h > 0) return { width: w, height: h };
  if (vb.length === 4 && vb[2]! > 0 && vb[3]! > 0) return { width: vb[2]!, height: vb[3]! };
  return { width: 300, height: 150 };
}

export type ImportedSvg = { ok: true; svg: Element } | { ok: false; reason: string };

/**
 * Parse, sanitize and prefix `text`, and import the SVG into `doc` (not yet inserted). Width and
 * height attributes are removed (the box comes from the inline style); the viewBox is kept (one
 * is added from the size when missing so it scales).
 */
export function importSvg(
  doc: Document,
  text: string,
  parser: DOMParser,
  options: { prefix: string; src: string | null; alt?: string },
): ImportedSvg {
  const parsed = parseSvgSource(text, parser);
  if (!parsed.ok) return parsed;
  const source = parsed.svg;
  sanitizeSvg(source);
  if (!source.hasAttribute('viewBox')) {
    const { width, height } = svgNaturalSize(source);
    source.setAttribute('viewBox', `0 0 ${width} ${height}`);
  }
  prefixSvgIds(source, options.prefix);
  if (options.src) source.setAttribute(SVG_SRC_ATTR, options.src);
  source.removeAttribute('width');
  source.removeAttribute('height');
  if (options.alt) {
    source.setAttribute('role', 'img');
    source.setAttribute('aria-label', options.alt);
  }
  const svg = doc.importNode(source, true) as Element;
  return { ok: true, svg };
}

/** The id as the user knows it (`svg1-PGCs` → `PGCs`). */
export function originalSvgId(svg: Element, id: string): string {
  const prefix = svg.getAttribute(SVG_PREFIX_ATTR);
  return prefix && id.startsWith(`${prefix}-`) ? id.slice(prefix.length + 1) : id;
}

export interface SvgLayer {
  element: Element;
  id: string;
  /** Original id (or the element name for unnamed elements). */
  name: string;
  /** Named groups inside (any depth, nearest first). */
  groups: SvgLayer[];
  /** Element children (for "one by one" and selecting single elements). */
  children: SvgLayer[];
}

function layerOf(svg: Element, el: Element): SvgLayer {
  const id = el.getAttribute('id') ?? '';
  const groups: SvgLayer[] = [];
  const collect = (node: Element) => {
    for (const child of Array.from(node.children)) {
      if (child.localName === 'g' && child.hasAttribute('id') && !/--\d+$/.test(child.id)) {
        groups.push(layerOf(svg, child));
      } else if (!NON_GRAPHIC.has(child.localName)) collect(child);
    }
  };
  collect(el);
  const children =
    el.localName === 'g'
      ? graphicChildren(el)
          .filter((c) => c.hasAttribute('id'))
          .map((c) => ({
            element: c,
            id: c.id,
            name: originalSvgId(svg, c.id),
            groups: [],
            children: [],
          }))
      : [];
  return { element: el, id, name: id ? originalSvgId(svg, id) : el.localName, groups, children };
}

/** The named groups of an inline SVG as a tree (the root itself is the top node). */
export function svgLayerTree(svg: Element): SvgLayer {
  return layerOf(svg, svg);
}
