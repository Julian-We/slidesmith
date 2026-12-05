/**
 * Phase 5b helpers for inline SVGs: per-slide layer state (cross-slide morphs), motion paths drawn
 * with the pen tool, and "Duplicate with end state".
 *
 * Layer state: a group edited on the canvas for one slide keeps real SVG attributes, so the slide
 * shows it without slidesmith:
 * - `transform` = the computed matrix (measured in the browser: needs the group's bounding box),
 *   the original value in `data-ss-orig-transform` ("" = there was none);
 * - `opacity` = original × layer opacity, the original in `data-ss-orig-opacity`;
 * - a fill colour goes into the inline `style` of every filled shape inside, each shape's original
 *   inline `fill` in `data-ss-orig-fill` ("" = none); a stroke colour likewise into every shape
 *   that has a stroke (`data-ss-orig-stroke`);
 * - `data-ss-state` = the layer state as JSON (read by the svg-anim runtime).
 * Resetting the state restores the original attributes exactly.
 */
import { readStyleProps, writeStyleProps } from './style';
import { insertChildIndented } from './format';
import { isInlineSvg, originalSvgId } from './svg-import';
import { readAnim, animScript } from './svg-anim-model';
import { getFragmentEffect, setFragmentEffect } from './fragments';

export interface LayerState {
  dx: number;
  dy: number;
  scale: number;
  rotate: number;
  opacity: number;
  fill: string | null;
  stroke: string | null;
}

export const NO_LAYER: Readonly<LayerState> = Object.freeze({
  dx: 0,
  dy: 0,
  scale: 1,
  rotate: 0,
  opacity: 1,
  fill: null,
  stroke: null,
});

export const LAYER_STATE_ATTR = 'data-ss-state';
const ORIG_TRANSFORM = 'data-ss-orig-transform';
const ORIG_OPACITY = 'data-ss-orig-opacity';
const ORIG_FILL = 'data-ss-orig-fill';
const ORIG_STROKE = 'data-ss-orig-stroke';
/** Arrowheads of shapes filled with the stroke colour. */
const FILLED_HEAD = '[data-ss-head="fill"]';
export const MOTION_PATH_ATTR = 'data-ss-motion-path';
const SHAPES = 'path, circle, ellipse, rect, polygon, polyline, text, use';
const GEOMETRY = 'path, line, polyline, polygon, circle, ellipse, rect';

const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);

export function isLayerIdentity(l: LayerState): boolean {
  return (
    !l.dx &&
    !l.dy &&
    l.scale === 1 &&
    !l.rotate &&
    l.opacity === 1 &&
    l.fill === null &&
    l.stroke === null
  );
}

/** The element's layer state (identity when it has none). */
export function readLayerState(el: Element): LayerState {
  const raw = el.getAttribute(LAYER_STATE_ATTR);
  if (!raw) return { ...NO_LAYER };
  try {
    const v = JSON.parse(raw) as Partial<LayerState>;
    return {
      dx: num(v.dx, 0),
      dy: num(v.dy, 0),
      scale: num(v.scale, 1),
      rotate: num(v.rotate, 0),
      opacity: num(v.opacity, 1),
      fill: typeof v.fill === 'string' ? v.fill : null,
      stroke: typeof v.stroke === 'string' ? v.stroke : null,
    };
  } catch {
    return { ...NO_LAYER };
  }
}

const round = (n: number, digits = 3) => {
  const k = 10 ** digits;
  return Math.round(n * k) / k;
};

/**
 * The shapes a layer colour applies to (the element itself included), in document order. The
 * editor measures which of them have a stroke in the preview by their index in this list.
 */
export function layerShapes(el: Element): Element[] {
  return [...(el.matches(SHAPES) ? [el] : []), ...Array.from(el.querySelectorAll(SHAPES))];
}

/** Shapes that get the fill colour (stroke-only shapes and arrowheads stay as they are). */
function fillShapes(el: Element): Element[] {
  return layerShapes(el).filter((s) => {
    if (s.matches(FILLED_HEAD)) return false;
    const fill = readStyleProps(s, ['fill']).fill ?? s.getAttribute('fill');
    return s.hasAttribute(ORIG_FILL) || fill?.trim() !== 'none';
  });
}

/** The stroke declared on the shape or inherited from a group (inline style or attribute). */
function declaresStroke(shape: Element): boolean {
  for (let e: Element | null = shape; e && e.localName !== 'svg'; e = e.parentElement) {
    const v = (readStyleProps(e, ['stroke']).stroke ?? e.getAttribute('stroke'))?.trim();
    if (v) return v !== 'none';
  }
  return false;
}

/**
 * Shapes that get the stroke colour: those with a stroke (unstroked shapes don't get an outline).
 * `stroked` = indices into {@link layerShapes} measured in the browser (computed style, so
 * stylesheet rules count); without it, declared strokes are used.
 */
function strokeShapes(el: Element, stroked?: readonly number[]): Element[] {
  const measured = stroked && new Set(stroked);
  return layerShapes(el).filter(
    (s, i) =>
      !s.matches(FILLED_HEAD) &&
      (s.hasAttribute(ORIG_STROKE) || (measured ? measured.has(i) : declaresStroke(s))),
  );
}

/** Put a colour into the shapes' inline style, or restore the originals (`colour` null). */
function writeColour(
  shapes: Element[],
  prop: 'fill' | 'stroke',
  origAttr: string,
  colour: string | null,
) {
  for (const shape of shapes) {
    if (colour) {
      if (!shape.hasAttribute(origAttr)) {
        shape.setAttribute(origAttr, readStyleProps(shape, [prop])[prop] ?? '');
      }
      writeStyleProps(shape, { [prop]: colour });
    } else if (shape.hasAttribute(origAttr)) {
      writeStyleProps(shape, { [prop]: shape.getAttribute(origAttr) || null });
      shape.removeAttribute(origAttr);
    }
  }
}

function restoreAttr(el: Element, name: string, orig: string) {
  if (orig === '') el.removeAttribute(name);
  else el.setAttribute(name, orig);
}

/**
 * Write a layer state onto a group. `transform` is the matrix that shows it (from the svg-anim
 * runtime's `layerTransform`, measured in the preview); ignored for the identity state.
 * `stroked`: indices into {@link layerShapes} of the shapes with a stroke (measured in the preview).
 */
export function writeLayerState(
  el: Element,
  layer: LayerState,
  transform: string,
  stroked?: readonly number[],
): void {
  if (!el.hasAttribute(ORIG_TRANSFORM)) {
    el.setAttribute(ORIG_TRANSFORM, el.getAttribute('transform') ?? '');
  }
  if (!el.hasAttribute(ORIG_OPACITY))
    el.setAttribute(ORIG_OPACITY, el.getAttribute('opacity') ?? '');
  const origTransform = el.getAttribute(ORIG_TRANSFORM)!;
  const origOpacity = el.getAttribute(ORIG_OPACITY)!;
  const geometryChanged = layer.dx || layer.dy || layer.scale !== 1 || layer.rotate;
  if (geometryChanged) el.setAttribute('transform', transform);
  else restoreAttr(el, 'transform', origTransform);
  if (layer.opacity !== 1) {
    const base = origOpacity === '' ? 1 : Number.parseFloat(origOpacity);
    el.setAttribute('opacity', String(round((Number.isFinite(base) ? base : 1) * layer.opacity)));
  } else restoreAttr(el, 'opacity', origOpacity);
  writeColour(fillShapes(el), 'fill', ORIG_FILL, layer.fill);
  writeColour(strokeShapes(el, stroked), 'stroke', ORIG_STROKE, layer.stroke);
  // Filled arrowheads (shapes) are filled with the stroke colour.
  writeColour(
    layerShapes(el).filter((s) => s.matches(FILLED_HEAD)),
    'fill',
    ORIG_STROKE,
    layer.stroke,
  );
  if (isLayerIdentity(layer)) {
    el.removeAttribute(LAYER_STATE_ATTR);
    el.removeAttribute(ORIG_TRANSFORM);
    el.removeAttribute(ORIG_OPACITY);
    return;
  }
  const clean: LayerState = {
    dx: round(layer.dx),
    dy: round(layer.dy),
    scale: round(layer.scale, 4),
    rotate: round(layer.rotate),
    opacity: round(layer.opacity),
    fill: layer.fill,
    stroke: layer.stroke,
  };
  el.setAttribute(LAYER_STATE_ATTR, JSON.stringify(clean));
}

/** Groups of the slide with a layer state. */
export function layeredElements(section: Element): Element[] {
  return Array.from(section.querySelectorAll(`svg [${LAYER_STATE_ATTR}]`)).filter(
    (el) => el.closest('section') === section,
  );
}

// ---- motion paths ----

export interface MotionPath {
  id: string;
  label: string;
  /** Drawn with the pen tool (editable points). */
  drawn: boolean;
}

/** Paths an element of this SVG can follow: drawn paths, then the SVG's own named shapes. */
export function motionPaths(svg: Element): MotionPath[] {
  const drawn: MotionPath[] = [];
  const own: MotionPath[] = [];
  for (const el of Array.from(svg.querySelectorAll(GEOMETRY))) {
    if (!el.id) continue;
    if (el.hasAttribute(MOTION_PATH_ATTR)) {
      drawn.push({ id: el.id, label: `Drawn path ${drawn.length + 1}`, drawn: true });
    } else if (!/--\d+$/.test(el.id)) {
      // Generated ids of group children (`group--n`) would flood the list.
      own.push({ id: el.id, label: originalSvgId(svg, el.id), drawn: false });
    }
  }
  return [...drawn, ...own];
}

/** Add a hidden motion path (root SVG units) to an inline SVG; returns its id. */
export function addMotionPath(svg: Element, d: string): string {
  const prefix = svg.getAttribute('data-ss-svg') ?? 'svg';
  const used = new Set(Array.from(svg.ownerDocument.querySelectorAll('[id]')).map((e) => e.id));
  let n = 1;
  while (used.has(`${prefix}-ss-path-${n}`)) n++;
  const path = svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('id', `${prefix}-ss-path-${n}`);
  path.setAttribute(MOTION_PATH_ATTR, '');
  path.setAttribute('d', d);
  path.setAttribute('fill', 'none');
  path.setAttribute('visibility', 'hidden');
  insertChildIndented(svg, path);
  return path.id;
}

/** Remove drawn motion paths that no step of the slide uses any more. */
export function pruneMotionPaths(section: Element): void {
  const { data, error } = readAnim(section);
  if (error) return;
  const used = new Set(data.steps.map((s) => s.path).filter(Boolean));
  for (const path of Array.from(section.querySelectorAll(`[${MOTION_PATH_ATTR}]`))) {
    if (path.closest('section') === section && !used.has(path.id)) {
      const prev = path.previousSibling;
      if (prev?.nodeType === 3 && !prev.textContent?.trim()) prev.remove();
      path.remove();
    }
  }
}

// ---- end state ----

/**
 * Turn a duplicated slide into the end state of its original: `layers` (by element id) become
 * layer states (`transforms` = their measured matrices, `stroked` = their shapes with a stroke), native SVG fade-outs end hidden, and every
 * SVG step, placeholder and fragment on an SVG goes. Text fragments end visible (their fragment
 * classes are removed), except fade-outs, which keep playing.
 */
export function applyEndState(
  copy: Element,
  layers: Map<string, LayerState>,
  transforms: Map<string, string>,
  stroked?: Map<string, number[]>,
): void {
  const byId = (id: string) =>
    Array.from(copy.querySelectorAll('[id]')).find((e) => e.id === id) ?? null;
  for (const svg of Array.from(copy.querySelectorAll('svg')).filter(isInlineSvg)) {
    for (const el of Array.from(svg.querySelectorAll('.fragment'))) {
      if (getFragmentEffect(el) === 'fade-out' && el.id && !layers.has(el.id)) {
        layers.set(el.id, { ...readLayerState(el), opacity: 0 });
      }
      setFragmentEffect(el, null);
      el.removeAttribute('data-fragment-index');
    }
  }
  for (const [id, layer] of layers) {
    const el = byId(id);
    if (el) {
      const transform = transforms.get(id) ?? el.getAttribute('transform') ?? '';
      writeLayerState(el, layer, transform, stroked?.get(id));
    }
  }
  for (const ph of Array.from(copy.querySelectorAll('[data-svg-step]'))) {
    const prev = ph.previousSibling;
    if (prev?.nodeType === 3 && !prev.textContent?.trim()) prev.remove();
    ph.remove();
  }
  const script = animScript(copy);
  if (script) {
    const prev = script.previousSibling;
    if (prev?.nodeType === 3 && !prev.textContent?.trim()) prev.remove();
    script.remove();
  }
  for (const el of Array.from(copy.querySelectorAll('.fragment'))) {
    if (el.closest('section') !== copy || getFragmentEffect(el) === 'fade-out') continue;
    setFragmentEffect(el, null);
    el.removeAttribute('data-fragment-index');
  }
}
