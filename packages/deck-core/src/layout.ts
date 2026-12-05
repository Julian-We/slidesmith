/**
 * Free positioning on the slide canvas. Coordinates are canvas pixels (1920×1080 by default),
 * stored as inline `position:absolute; left/top/width[/height]`, rotation as
 * `transform: rotate(Ndeg)` and stacking as `z-index`.
 */
import { rekeyScale } from './scale';
import { readStyleProps, writeStyleProps } from './style';
import { chooseSvgPrefix, isInlineSvg, reprefixSvg, uniquifySvgDefs } from './svg-import';
import { isShape, renderShape } from './shapes';

export interface Box {
  left: number;
  top: number;
  width: number;
  /** Only media (and elements that already have an inline height) store a height. */
  height?: number | null;
  /** Degrees, clockwise. */
  rotation?: number;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const NOT_POSITIONABLE = new Set(['script', 'style', 'template', 'section', 'link', 'meta', 'br']);
const MEDIA = new Set([
  'img',
  'svg',
  'video',
  'canvas',
  'iframe',
  'picture',
  'object',
  'embed',
  'audio',
]);

/** Top-level elements of a slide that can be selected and positioned. */
export function positionableChildren(section: Element): Element[] {
  return Array.from(section.children).filter(
    (el) =>
      !NOT_POSITIONABLE.has(el.localName) &&
      !(el.localName === 'aside' && el.classList.contains('notes')) &&
      !el.hasAttribute('data-svg-step'),
  );
}

export function isPositioned(el: Element): boolean {
  return readStyleProps(el, ['position']).position === 'absolute';
}

/** True when every positionable element of the slide is absolutely positioned. */
export function isFreeLayout(section: Element): boolean {
  return positionableChildren(section).every(isPositioned);
}

/** Media keep their height when resized; text boxes grow with their text. */
export function hasFixedHeight(el: Element): boolean {
  return MEDIA.has(el.localName) || readStyleProps(el, ['height']).height !== undefined;
}

export function isMedia(el: Element): boolean {
  return MEDIA.has(el.localName);
}

const px = (n: number) => `${Math.round(n)}px`;

/**
 * reveal.js themes limit media to `max-width/max-height: 95%` of the slide `<section>`, which
 * (with `center: false`) is only as tall as its flow content — 0 px once every element is
 * positioned. Media with a stored size opt out, so they render at exactly that size.
 */
export const MEDIA_UNCLAMPED = { 'max-width': 'none', 'max-height': 'none' } as const;

function parsePx(value: string | undefined): number | null {
  if (value === undefined) return null;
  const m = /^(-?[\d.]+)px$/.exec(value.trim());
  return m ? Number(m[1]) : null;
}

/** The stored box of a positioned element (null values for anything not stored in px). */
export function readBox(el: Element): {
  left: number | null;
  top: number | null;
  width: number | null;
  height: number | null;
  rotation: number;
} {
  const s = readStyleProps(el, ['left', 'top', 'width', 'height', 'transform']);
  return {
    left: parsePx(s.left),
    top: parsePx(s.top),
    width: parsePx(s.width),
    height: parsePx(s.height),
    rotation: readRotation(s.transform),
  };
}

const ROTATE = /rotate\(\s*(-?[\d.]+)deg\s*\)/;

function readRotation(transform: string | undefined): number {
  const m = transform ? ROTATE.exec(transform) : null;
  return m ? Number(m[1]) : 0;
}

/** Set the rotation, keeping any other transform functions in the inline style. */
export function setRotation(el: Element, degrees: number): void {
  const current = readStyleProps(el, ['transform']).transform ?? '';
  const deg = Math.round(degrees * 10) / 10;
  const rotate = deg ? `rotate(${deg}deg)` : '';
  let next: string;
  if (ROTATE.test(current)) next = current.replace(ROTATE, rotate);
  else next = [current === 'none' ? '' : current, rotate].filter(Boolean).join(' ');
  next = next.replace(/\s+/g, ' ').trim();
  if (next === current.trim()) return;
  writeStyleProps(el, { transform: next || null });
}

/** Position an element on the canvas. */
export function setBox(el: Element, box: Box): void {
  const props: Record<string, string | null> = {
    position: 'absolute',
    left: px(box.left),
    top: px(box.top),
    width: px(box.width),
  };
  if (box.height !== undefined) props.height = box.height === null ? null : px(box.height);
  if (isMedia(el)) Object.assign(props, MEDIA_UNCLAMPED);
  writeStyleProps(el, props);
  if (box.rotation !== undefined) setRotation(el, box.rotation);
  // Shapes regenerate their geometry for the new size (strokes and radii keep their size).
  if (isShape(el)) renderShape(el);
}

/**
 * Pin every not-yet-positioned element of a slide at its measured box, so switching the slide to
 * free layout moves nothing. `boxes` holds the rendered boxes (canvas px) by element.
 */
export function freezeSlide(section: Element, boxes: Map<Element, Box>): void {
  for (const el of positionableChildren(section)) {
    if (isPositioned(el)) {
      // Once nothing is in flow the slide is 0 px tall: lift the theme's percentage size limit
      // on media positioned before (otherwise they collapse).
      if (isMedia(el)) writeStyleProps(el, MEDIA_UNCLAMPED);
      continue;
    }
    const box = boxes.get(el);
    if (box) setBox(el, { ...box, height: hasFixedHeight(el) ? box.height : undefined });
  }
}

// ---- stacking order ----

function zOf(el: Element): number {
  const z = Number.parseInt(readStyleProps(el, ['z-index'])['z-index'] ?? '', 10);
  return Number.isFinite(z) ? z : 0;
}

/** Positioned siblings in paint order (z-index, then DOM order). */
export function paintOrder(section: Element): Element[] {
  const els = positionableChildren(section).filter(isPositioned);
  return els
    .map((el, i) => ({ el, i, z: zOf(el) }))
    .sort((a, b) => a.z - b.z || a.i - b.i)
    .map((x) => x.el);
}

export type ZOrderOp = 'forward' | 'backward' | 'front' | 'back';

/**
 * Change the stacking order of `targets` (positioned children of one slide) by rewriting
 * `z-index` values 1…n of the positioned siblings. DOM order is never changed.
 * Returns false if nothing changed.
 */
export function changeZOrder(section: Element, targets: Element[], op: ZOrderOp): boolean {
  const order = paintOrder(section);
  const selected = new Set(targets.filter((t) => order.includes(t)));
  if (!selected.size) return false;
  let next = [...order];
  if (op === 'front')
    next = [...order.filter((e) => !selected.has(e)), ...order.filter((e) => selected.has(e))];
  else if (op === 'back')
    next = [...order.filter((e) => selected.has(e)), ...order.filter((e) => !selected.has(e))];
  else if (op === 'forward') {
    for (let i = next.length - 2; i >= 0; i--) {
      if (selected.has(next[i]!) && !selected.has(next[i + 1]!))
        [next[i], next[i + 1]] = [next[i + 1]!, next[i]!];
    }
  } else {
    for (let i = 1; i < next.length; i++) {
      if (selected.has(next[i]!) && !selected.has(next[i - 1]!))
        [next[i], next[i - 1]] = [next[i - 1]!, next[i]!];
    }
  }
  if (next.every((e, i) => e === order[i])) return false;
  next.forEach((el, i) => {
    if (zOf(el) !== i + 1 || readStyleProps(el, ['z-index'])['z-index'] === undefined) {
      writeStyleProps(el, { 'z-index': String(i + 1) });
    }
  });
  return true;
}

/**
 * Set the stacking order of a slide's positioned children: `bottomToTop` lists them from the
 * back to the front (z-index 1…n). Elements not listed keep their place below the listed ones.
 */
export function setZOrder(section: Element, bottomToTop: Element[]): boolean {
  const current = paintOrder(section);
  const listed = new Set(bottomToTop);
  const next = [
    ...current.filter((e) => !listed.has(e)),
    ...bottomToTop.filter((e) => current.includes(e)),
  ];
  if (
    next.every((e, i) => e === current[i]) &&
    next.every((e) => readStyleProps(e, ['z-index'])['z-index'] !== undefined)
  ) {
    return false;
  }
  let changed = false;
  next.forEach((el, i) => {
    if (zOf(el) !== i + 1 || readStyleProps(el, ['z-index'])['z-index'] === undefined) {
      writeStyleProps(el, { 'z-index': String(i + 1) });
      changed = true;
    }
  });
  return changed;
}

// ---- duplicating ----

/** A document-unique id based on `id` (`title` → `title-2`, `title-2` → `title-3`). */
export function uniqueId(
  doc: Document,
  id: string,
  taken: (candidate: string) => boolean = () => false,
): string {
  const base = id.replace(/-\d+$/, '');
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!doc.getElementById(candidate) && !taken(candidate)) return candidate;
  }
}

/**
 * Give every `id` inside `root` (including root) a new unique id. With `dataIdScope`, `data-id`
 * values that already exist in that scope are renamed too (duplicating on the same slide).
 */
export function renameIds(
  root: Element,
  doc: Document,
  dataIdScope?: Element,
  options: { keepSvgIds?: boolean } = {},
): void {
  // Ids inside inline SVGs keep their prefix on duplicated slides (cross-slide animation).
  const els = [root, ...Array.from(root.querySelectorAll('*'))].filter(
    (el) => !options.keepSvgIds || !el.closest('svg[data-ss-svg]'),
  );
  const used = new Set<string>();
  for (const el of els) {
    const id = el.getAttribute('id');
    if (id) {
      const next = uniqueId(doc, id, (c) => used.has(c));
      used.add(next);
      el.setAttribute('id', next);
    }
    const dataId = el.getAttribute('data-id');
    if (dataId && dataIdScope) {
      const existing = new Set(
        Array.from(dataIdScope.querySelectorAll('[data-id]')).map((e) => e.getAttribute('data-id')),
      );
      const base = dataId.replace(/-\d+$/, '');
      let n = 2;
      while (existing.has(`${base}-${n}`) || used.has(`data-id:${base}-${n}`)) n++;
      used.add(`data-id:${base}-${n}`);
      el.setAttribute('data-id', `${base}-${n}`);
    }
  }
}

export const DUPLICATE_OFFSET = 40;

/** Duplicate an element on its slide (after the original, offset if positioned). */
export function duplicateElement(el: Element): Element {
  const doc = el.ownerDocument;
  const copy = el.cloneNode(true) as Element;
  const slide = el.closest('section');
  if (isInlineSvg(copy) && slide) {
    // A second copy on the same slide: a new prefix for all of its ids.
    reprefixSvg(copy, chooseSvgPrefix(doc, slide, null));
  } else {
    // Inline SVGs inside the copy (shapes) get new prefixes; other ids are renamed.
    const nested = Array.from(copy.querySelectorAll('svg[data-ss-svg]'));
    if (slide) {
      // The copy isn't in the document yet: reserve the prefixes already chosen for it.
      const taken: string[] = [];
      for (const svg of nested) {
        const prefix = chooseSvgPrefix(doc, slide, null, taken);
        taken.push(prefix);
        reprefixSvg(svg, prefix);
      }
    }
    // The nested SVGs' ids are new already (and must keep their prefix form).
    renameIds(copy, doc, slide ?? undefined, { keepSvgIds: nested.length > 0 });
  }
  el.after(copy);
  // A copied calibration gets its own key (scale bars stay linked to the original).
  rekeyScale(copy);
  for (const svg of [copy, ...Array.from(copy.querySelectorAll('svg[data-ss-svg]'))]) {
    if (isInlineSvg(svg)) uniquifySvgDefs(svg, doc);
  }
  if (isPositioned(copy)) {
    const b = readBox(copy);
    if (b.left !== null && b.top !== null && b.width !== null) {
      setBox(copy, {
        left: b.left + DUPLICATE_OFFSET,
        top: b.top + DUPLICATE_OFFSET,
        width: b.width,
      });
    }
  }
  // Place the copy directly above the original.
  const section = el.parentElement;
  if (section && readStyleProps(el, ['z-index'])['z-index'] !== undefined) {
    const order = paintOrder(section).filter((e) => e !== copy);
    const at = order.indexOf(el);
    order.splice(at + 1, 0, copy);
    order.forEach((e, i) => writeStyleProps(e, { 'z-index': String(i + 1) }));
  }
  return copy;
}

// ---- alignment ----

export type AlignEdge = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

/**
 * New positions for `rects` aligned to `reference` (the canvas, or the selection's bounds).
 * Returns rects with only left/top changed.
 */
export function alignRects(rects: Rect[], edge: AlignEdge, reference: Rect): Rect[] {
  return rects.map((r) => {
    const next = { ...r };
    if (edge === 'left') next.left = reference.left;
    if (edge === 'right') next.left = reference.left + reference.width - r.width;
    if (edge === 'hcenter') next.left = reference.left + (reference.width - r.width) / 2;
    if (edge === 'top') next.top = reference.top;
    if (edge === 'bottom') next.top = reference.top + reference.height - r.height;
    if (edge === 'vcenter') next.top = reference.top + (reference.height - r.height) / 2;
    next.left = Math.round(next.left);
    next.top = Math.round(next.top);
    return next;
  });
}

export function boundsOf(rects: Rect[]): Rect {
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  const right = Math.max(...rects.map((r) => r.left + r.width));
  const bottom = Math.max(...rects.map((r) => r.top + r.height));
  return { left, top, width: right - left, height: bottom - top };
}
