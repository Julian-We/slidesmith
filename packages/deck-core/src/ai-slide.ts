/**
 * AI slide edits (Phase 6): what is sent to Claude and how its answer becomes a slide again.
 *
 * Heavy or fragile content (inline SVGs, shapes, data-URI images) is replaced by `<ss-keep>` stubs
 * that carry only the element's box; the AI may move, resize, reorder, re-class or delete a stub,
 * never change its content. Speaker notes, the `ss-anim` block and the SVG step placeholders are
 * left out and re-attached, as are the slide's own `<style>`/`<script>` elements. The answer is validated and sanitized before anything is shown.
 */
import { listSlides } from './deck';
import { formatSlide, lineIndent } from './format';
import { isPositioned } from './layout';
import { pruneAnimSteps, STEP_ATTR } from './svg-anim-model';
import { pruneMotionPaths } from './svg-layers';
import { sanitizeFragment } from './sanitize';
import { isShape, readShape, renderShape, shapeText } from './shapes';
import { slideTitle } from './slides';
import { readStyleProps, writeStyleProps } from './style';
import { SVG_SRC_ATTR, uniquifySvgDefs } from './svg-import';

export const KEEP_TAG = 'ss-keep';
export const FOCUS_ATTR = 'data-ai-focus';

/** Layout declarations a stub carries (and the AI may change). */
const LAYOUT_PROPS = [
  'position',
  'left',
  'top',
  'width',
  'height',
  'transform',
  'z-index',
] as const;

/** Section attributes the AI may set; all others are kept from the original slide. */
const AI_SECTION_ATTR =
  /^(?:class|data-background(?:-[\w-]+)?|data-transition(?:-speed)?|data-auto-animate(?:-[\w-]+)?)$/;

/** Elements removed from AI output (besides `<script>`, see `sanitizeFragment`). */
const DROP = 'style, link, meta, base, iframe, frame, object, embed, form, input, textarea, button';

export interface PreparedSlide {
  html: string;
  /** Stub key → the original element (in the deck). */
  kept: Map<string, Element>;
}

function ownChildren(section: Element, selector: string): Element[] {
  return Array.from(section.querySelectorAll(selector)).filter(
    (el) => el.closest('section') === section,
  );
}

/** Index path from `root` to `el` (for finding the same element in a clone). */
function pathTo(root: Element, el: Element): number[] | null {
  const path: number[] = [];
  let cur: Element | null = el;
  while (cur && cur !== root) {
    const parent: Element | null = cur.parentElement;
    if (!parent) return null;
    path.unshift(Array.from(parent.children).indexOf(cur));
    cur = parent;
  }
  return cur === root ? path : null;
}

function atPath(root: Element, path: number[]): Element | null {
  let cur: Element | null = root;
  for (const i of path) cur = cur?.children[i] ?? null;
  return cur;
}

function describe(el: Element): { kind: string; label: string } {
  if (isShape(el)) {
    const p = readShape(el);
    const text = (shapeText(el)?.textContent ?? '').replace(/\s+/g, ' ').trim();
    return {
      kind: 'shape',
      label: `${p?.type ?? 'shape'}${text ? `: "${text.slice(0, 60)}"` : ''}`,
    };
  }
  if (el.localName === 'svg') {
    const src = el.getAttribute(SVG_SRC_ATTR) ?? '';
    const name = el.getAttribute('aria-label') || src.split('/').pop() || 'SVG figure';
    return { kind: 'svg', label: name };
  }
  return { kind: 'image', label: el.getAttribute('alt') || 'embedded image' };
}

/** Elements replaced by stubs: inline SVGs (not inside shapes), shapes, data-URI images. */
function heavyElements(section: Element): Element[] {
  const all = ownChildren(section, 'svg[data-ss-svg], [data-ss-shape], img[src^="data:"]');
  // Outermost only (a shape contains an SVG).
  return all.filter((el) => !all.some((o) => o !== el && o.contains(el)));
}

/**
 * The slide as sent to the AI: stubs instead of heavy elements, no notes/anim/placeholders,
 * `focus` (a descendant) marked with `data-ai-focus`.
 */
export function prepareSlideForAi(section: Element, focus?: Element | null): PreparedSlide {
  const doc = section.ownerDocument;
  const heavy = heavyElements(section);
  const heavyPaths = heavy.map((el) => pathTo(section, el)!);
  const focusPath = focus && focus !== section ? pathTo(section, focus) : null;
  const clone = section.cloneNode(true) as Element;
  const kept = new Map<string, Element>();
  // Resolve paths in the clone before changing it.
  const cloneHeavy = heavyPaths.map((p) => atPath(clone, p));
  const cloneFocus = focusPath ? atPath(clone, focusPath) : null;
  cloneFocus?.setAttribute(FOCUS_ATTR, '');
  cloneHeavy.forEach((el, i) => {
    if (!el) return;
    const key = `k${i + 1}`;
    const original = heavy[i]!;
    kept.set(key, original);
    const stub = doc.createElement(KEEP_TAG);
    const { kind, label } = describe(original);
    stub.setAttribute('data-k', key);
    stub.setAttribute('data-kind', kind);
    stub.setAttribute('data-label', label);
    const cls = original.getAttribute('class');
    if (cls) stub.setAttribute('class', cls);
    const index = original.getAttribute('data-fragment-index');
    if (index !== null) stub.setAttribute('data-fragment-index', index);
    const box = readStyleProps(original, [...LAYOUT_PROPS]);
    const style = LAYOUT_PROPS.filter((p) => box[p])
      .map((p) => `${p}: ${box[p]}`)
      .join('; ');
    if (style) stub.setAttribute('style', style);
    if (el.hasAttribute(FOCUS_ATTR)) stub.setAttribute(FOCUS_ATTR, '');
    el.replaceWith(stub);
  });
  for (const el of [
    ...ownChildren(clone, 'aside.notes'),
    ...ownChildren(clone, `[${STEP_ATTR}]`),
    ...ownChildren(clone, 'script, style'),
  ]) {
    el.remove();
  }
  clone.removeAttribute('data-notes');
  // Collapse the blank lines left behind.
  const html = clone.outerHTML.replace(/\n(?:[ \t]*\n)+/g, '\n');
  return { html, kept };
}

/** Slide titles of the deck, one per line, the current slide marked with "→". */
export function outlineOf(doc: Document, current?: Element | null): string {
  return listSlides(doc)
    .filter((s) => !s.isStack)
    .map((s, i) => {
      const title = slideTitle(s.element) || '(untitled)';
      return `${s.element === current ? '→' : ' '} ${i + 1}. ${title}`;
    })
    .join('\n');
}

export type AiSlideResult = { ok: true; section: Element } | { ok: false; reason: string };

/** The `<section>…</section>` part of an answer (code fences and chatter around it ignored). */
function extractSection(text: string): string | null {
  const start = text.search(/<section[\s>]/i);
  const end = text.toLowerCase().lastIndexOf('</section>');
  if (start === -1 || end === -1 || end < start) return null;
  return text.slice(start, end + '</section>'.length);
}

/**
 * Turn the AI's answer into a slide (a new, detached `<section>` in the deck's document).
 * `original`: the slide that was edited (null for a new slide). `kept`: from `prepareSlideForAi`.
 * `copy`: kept elements are copies on another slide (new slide): definitions get per-copy ids.
 */
export function restoreFromAi(
  doc: Document,
  answer: string,
  kept: Map<string, Element>,
  original: Element | null,
  opts: { copy?: boolean } = {},
): AiSlideResult {
  const html = extractSection(answer);
  if (!html) return { ok: false, reason: 'The answer contains no <section>.' };
  const tpl = doc.createElement('template');
  // `<ss-keep … />` is not self-closing in HTML: it would swallow what follows.
  tpl.innerHTML = html.replace(
    new RegExp(`<${KEEP_TAG}\\b([^>]*?)\\s*/>`, 'gi'),
    `<${KEEP_TAG}$1></${KEEP_TAG}>`,
  );
  const tops = Array.from(tpl.content.children);
  if (tops.length !== 1 || tops[0]!.localName !== 'section') {
    return { ok: false, reason: 'The answer must be exactly one <section>.' };
  }
  const ai = tops[0]!;
  if (ai.querySelector('section')) {
    return { ok: false, reason: 'The answer contains nested slides (vertical stacks).' };
  }
  sanitizeFragment(ai);
  ai.querySelectorAll(DROP).forEach((el) => el.remove());
  // No external resources: the deck must work offline.
  for (const el of Array.from(ai.querySelectorAll('[src]'))) {
    if (
      /^\s*(?:[a-z][\w+.-]*:|\/\/)/i.test(el.getAttribute('src') ?? '') &&
      !/^\s*data:image\//i.test(el.getAttribute('src') ?? '')
    ) {
      el.remove();
    }
  }
  ai.querySelectorAll(`aside.notes, [${STEP_ATTR}]`).forEach((el) => el.remove());

  // Section attributes: the AI's allowed ones, everything else from the original.
  const section = doc.createElement('section');
  for (const attr of Array.from(original?.attributes ?? [])) {
    if (!AI_SECTION_ATTR.test(attr.name)) section.setAttribute(attr.name, attr.value);
  }
  for (const attr of Array.from(ai.attributes)) {
    if (AI_SECTION_ATTR.test(attr.name)) section.setAttribute(attr.name, attr.value);
  }
  while (ai.firstChild) section.append(ai.firstChild);

  // Stubs → the kept elements, with the stub's box and fragment class.
  const used = new Set<string>();
  for (const stub of Array.from(section.querySelectorAll(KEEP_TAG))) {
    const key = stub.getAttribute('data-k') ?? '';
    const src = kept.get(key);
    if (!src || used.has(key)) {
      stub.remove();
      continue;
    }
    used.add(key);
    const el = src.cloneNode(true) as Element;
    const want = readStyleProps(stub, [...LAYOUT_PROPS]);
    const have = readStyleProps(el, [...LAYOUT_PROPS]);
    const changes: Record<string, string | null> = {};
    for (const p of LAYOUT_PROPS)
      if ((want[p] ?? null) !== (have[p] ?? null)) changes[p] = want[p] ?? null;
    if (Object.keys(changes).length) writeStyleProps(el, changes);
    for (const name of ['class', 'data-fragment-index']) {
      const v = stub.getAttribute(name);
      if (v !== el.getAttribute(name)) {
        if (v === null) el.removeAttribute(name);
        else el.setAttribute(name, v);
      }
    }
    stub.replaceWith(el);
    if (isShape(el) && ('width' in changes || 'height' in changes)) renderShape(el);
    if (opts.copy) {
      for (const svg of [el, ...Array.from(el.querySelectorAll('svg[data-ss-svg]'))]) {
        if (svg.localName === 'svg' && svg.hasAttribute('data-ss-svg')) uniquifySvgDefs(svg, doc);
      }
    }
  }
  section.querySelectorAll(`[${FOCUS_ATTR}]`).forEach((el) => el.removeAttribute(FOCUS_ATTR));
  if (!section.querySelector('*') && !(section.textContent ?? '').trim()) {
    return { ok: false, reason: 'The suggested slide is empty.' };
  }

  // Re-attach what was left out: placeholders, the animation block, notes (original order).
  if (original) {
    // Slide styles and scripts (the animation block included) were not sent: keep them.
    const extras = [
      ...ownChildren(original, 'style'),
      ...ownChildren(original, `[${STEP_ATTR}]`),
      ...ownChildren(original, 'script'),
      ...ownChildren(original, 'aside.notes'),
    ];
    for (const el of extras) section.append(el.cloneNode(true));
    if (original.hasAttribute('data-notes')) {
      section.setAttribute('data-notes', original.getAttribute('data-notes') ?? '');
    }
    pruneAnimSteps(section);
    pruneMotionPaths(section);
  }
  formatSlide(section, original ? lineIndent(original) : '');
  return { ok: true, section };
}

/** True when the slide uses absolute positioning for its content (for the prompt). */
export function isPositionedSlide(section: Element): boolean {
  return Array.from(section.children).some((el) => isPositioned(el));
}
