/**
 * Shapes (Phase 5c): one positioned `<div data-ss-shape='{…}'>` per shape, holding an inline
 * `<svg data-ss-svg="svgN">` (animatable with the svg-anim system) and optional HTML text:
 *
 *   <div data-ss-shape='{"v":1,"type":"rect","radius":16}' style="position: absolute; left…; width: 400px; height: 200px">
 *     <svg data-ss-svg="svg3" viewBox="0 0 400 200" style="position: absolute; inset: 0; …; overflow: visible">
 *       <g id="svg3-shape" style="fill: var(--r-link-color, #2a76dd); stroke: none; stroke-width: 4"><path d="…"/></g>
 *     </svg>
 *     <div data-ss-shape-text style="position: absolute; inset: 0; display: flex; …">Label</div>
 *   </div>
 *
 * The geometry is parametric: {@link renderShape} regenerates it from the parameters (JSON in
 * `data-ss-shape`) and the box, so strokes, corner radii and arrowheads keep their size when the
 * shape is resized (1 SVG unit = 1 canvas px). Paths (pen, freehand, converted shapes) are scaled.
 * Only `M/L/C/Z` path data is written. Arrowheads are paths in the same group (no `<marker>`, whose
 * `url(#…)` references break across slides): filled heads (`data-ss-head="fill"`) are filled with
 * the stroke colour, stroked heads (`data-ss-head="stroke"`) inherit the stroke.
 */
import { readStyleProps, writeStyleProps } from './style';
import {
  anchorBounds,
  corner,
  mapAnchors,
  parsePath,
  pathData,
  type Anchor,
  type Pt,
} from './path-data';
import {
  blockArrowAnchors,
  braceAnchors,
  bubbleAnchors,
  nearestOnBox,
  sketchRingAnchors,
  type BlockArrowKind,
  type BraceKind,
  type Direction,
  bendPoint,
  closedAnchors,
  ellipseAnchors,
  fitToBox,
  head,
  lineCurve,
  norm,
  polygonPoints,
  roundedRect,
} from './shape-geometry';

export const SHAPE_ATTR = 'data-ss-shape';
export const SHAPE_TEXT_ATTR = 'data-ss-shape-text';
export const HEAD_ATTR = 'data-ss-head';
const SVG_NS = 'http://www.w3.org/2000/svg';

export const SHAPE_TYPES = [
  'rect',
  'squircle',
  'ellipse',
  'triangle',
  'polygon',
  'star',
  'line',
  'path',
  // annotations (5c-2)
  'brace',
  'label',
  'bubble',
  'highlight',
  'ring',
  'block-arrow',
  'scalebar',
] as const;
export type ShapeType = (typeof SHAPE_TYPES)[number];

export const HEAD_TYPES = ['none', 'triangle', 'open', 'circle', 'bar'] as const;
export type HeadType = (typeof HEAD_TYPES)[number];

export const DASH_TYPES = ['solid', 'dashed', 'dotted'] as const;
export type DashType = (typeof DASH_TYPES)[number];

export interface ShapeParams {
  v: 1;
  type: ShapeType;
  /** rect, squircle: corner radius (px). */
  radius?: number;
  /** squircle: 0…1, how far the corner curve reaches into the edges. */
  smoothing?: number;
  /** triangle: horizontal position of the apex, 0…1. */
  apex?: number;
  /** polygon: number of sides. */
  sides?: number;
  /** star: number of points. */
  points?: number;
  /** star: inner radius as a fraction of the outer one. */
  inner?: number;
  /** line: end points in box coordinates. */
  from?: [number, number];
  to?: [number, number];
  /** line: offset of the curve's control point from the middle, perpendicular to the line (px). */
  bend?: number;
  /** line: arrowheads. */
  start?: HeadType;
  end?: HeadType;
  /** line: arrowhead length as a multiple of the stroke width. */
  head?: number;
  /** path: closed (filled area) or open. */
  closed?: boolean;
  /** stroke dash pattern (scaled with the stroke width). */
  dash?: DashType;
  /** brace: curly/square/round; block-arrow: single/double/chevron. */
  kind?: string;
  /** brace: the side the tip points to. */
  dir?: Direction;
  /** brace: position of the curly tip along the length, 0.1…0.9. */
  tipAt?: number;
  /** label: the point the leader line points at; bubble: the tail's tip (box coordinates). */
  target?: [number, number];
  /** label: end marker of the leader line. */
  marker?: HeadType;
  /** label: frame around the text. */
  frame?: LabelFrame;
  /** bubble: width of the tail at its base (px). */
  tail?: number;
  /** ring: hand-drawn look, generated from `seed`. */
  sketch?: boolean;
  seed?: number;
  /** block-arrow: shaft thickness as a fraction of the height; head length (px). */
  shaft?: number;
  headLen?: number;
  /** scalebar: the length it stands for, its unit, label position, linked calibration key. */
  value?: number;
  unit?: string;
  labelPos?: LabelPos;
  ref?: string;
}

export const BRACE_KINDS = ['curly', 'square', 'round'] as const;
export const BLOCK_KINDS = ['single', 'double', 'chevron'] as const;
export const DIRECTIONS = ['left', 'right', 'up', 'down'] as const;
export const LABEL_FRAMES = ['none', 'outline', 'filled'] as const;
export type LabelFrame = (typeof LABEL_FRAMES)[number];
export const LABEL_POSITIONS = ['below', 'above', 'none'] as const;
export type LabelPos = (typeof LABEL_POSITIONS)[number];
/** The generated label of a scale bar ("50 µm"; not editable text). */
export const SCALE_LABEL_ATTR = 'data-ss-scale-label';
/** Leader line of a label callout (a path in the shape's group). */
export const LEADER_ATTR = 'data-ss-leader';

/** Theme colours (reveal.js theme variables, white theme values as fallback). */
export const THEME_COLOURS = [
  { name: 'Text', value: 'var(--r-main-color, #222)' },
  { name: 'Heading', value: 'var(--r-heading-color, #222)' },
  { name: 'Accent', value: 'var(--r-link-color, #2a76dd)' },
  { name: 'Background', value: 'var(--r-background-color, #fff)' },
] as const;

/** Okabe–Ito palette (colour-blind safe) plus white. */
export const FIXED_COLOURS = [
  '#000000',
  '#e69f00',
  '#56b4e9',
  '#009e73',
  '#f0e442',
  '#0072b2',
  '#d55e00',
  '#cc79a7',
  '#ffffff',
] as const;

const TEXT_COLOUR = THEME_COLOURS[0].value;
const ACCENT = THEME_COLOURS[2].value;
const ON_ACCENT = THEME_COLOURS[3].value;
const HIGHLIGHT_COLOUR = '#f0e442';
const RING_COLOUR = '#d55e00';
export const DEFAULT_STROKE_WIDTH = 4;
export const DEFAULT_HEAD = 4;
/** Lines get this much room around their end points in their box (px). */
export const LINE_PAD = 16;

/** Presets offered when inserting (toolbar). */
export const SHAPE_PRESETS = [
  { id: 'rect', label: 'Rectangle', params: { v: 1, type: 'rect', radius: 0 } },
  { id: 'rounded', label: 'Rounded rectangle', params: { v: 1, type: 'rect', radius: 24 } },
  { id: 'squircle', label: 'Squircle', params: { v: 1, type: 'squircle', smoothing: 0.6 } },
  { id: 'ellipse', label: 'Ellipse', params: { v: 1, type: 'ellipse' } },
  { id: 'triangle', label: 'Triangle', params: { v: 1, type: 'triangle', apex: 0.5 } },
  { id: 'polygon', label: 'Polygon', params: { v: 1, type: 'polygon', sides: 6 } },
  { id: 'star', label: 'Star', params: { v: 1, type: 'star', points: 5, inner: 0.45 } },
  { id: 'line', label: 'Line', params: { v: 1, type: 'line', start: 'none', end: 'none' } },
  { id: 'arrow', label: 'Arrow', params: { v: 1, type: 'line', start: 'none', end: 'triangle' } },
  {
    id: 'curved-arrow',
    label: 'Curved arrow',
    // bend: relative to the line's length (made absolute on insert)
    params: { v: 1, type: 'line', start: 'none', end: 'triangle', bend: -0.25 },
  },
  // annotations (5c-2)
  {
    id: 'brace',
    label: 'Curly brace',
    group: 'annotate',
    params: { v: 1, type: 'brace', kind: 'curly' },
  },
  {
    id: 'bracket',
    label: 'Square bracket',
    group: 'annotate',
    params: { v: 1, type: 'brace', kind: 'square' },
  },
  {
    id: 'label',
    label: 'Label callout',
    group: 'annotate',
    params: { v: 1, type: 'label', marker: 'circle', frame: 'none' },
  },
  {
    id: 'bubble',
    label: 'Speech bubble',
    group: 'annotate',
    params: { v: 1, type: 'bubble', radius: 24, tail: 48 },
  },
  { id: 'ring', label: 'Ring', group: 'annotate', params: { v: 1, type: 'ring' } },
  {
    id: 'sketch-ring',
    label: 'Hand-drawn ring',
    group: 'annotate',
    params: { v: 1, type: 'ring', sketch: true },
  },
  {
    id: 'block-arrow',
    label: 'Block arrow',
    group: 'annotate',
    params: { v: 1, type: 'block-arrow', kind: 'single', shaft: 0.5 },
  },
  {
    id: 'double-arrow',
    label: 'Double block arrow',
    group: 'annotate',
    params: { v: 1, type: 'block-arrow', kind: 'double', shaft: 0.5 },
  },
  {
    id: 'chevron',
    label: 'Chevron',
    group: 'annotate',
    params: { v: 1, type: 'block-arrow', kind: 'chevron' },
  },
  {
    id: 'scalebar',
    label: 'Scale bar',
    group: 'annotate',
    params: { v: 1, type: 'scalebar', value: 50, unit: 'µm', labelPos: 'below' },
  },
] as const satisfies readonly {
  id: string;
  label: string;
  group?: 'annotate';
  params: ShapeParams;
}[];
export type ShapePresetId = (typeof SHAPE_PRESETS)[number]['id'];

// ---- reading / writing ----

export function isShape(el: Element | null | undefined): boolean {
  return !!el && el.localName === 'div' && el.hasAttribute(SHAPE_ATTR);
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isPair = (x: unknown): x is [number, number] =>
  Array.isArray(x) && x.length === 2 && isNum(x[0]) && isNum(x[1]);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** The shape's parameters (validated, unknown keys dropped), or null for a non-shape. */
export function readShape(el: Element): ShapeParams | null {
  if (!isShape(el)) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(el.getAttribute(SHAPE_ATTR) ?? '') as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!raw || !SHAPE_TYPES.includes(raw.type as ShapeType)) return null;
  const p: ShapeParams = { v: 1, type: raw.type as ShapeType };
  if (isNum(raw.radius)) p.radius = Math.max(0, raw.radius);
  if (isNum(raw.smoothing)) p.smoothing = clamp(raw.smoothing, 0, 1);
  if (isNum(raw.apex)) p.apex = clamp(raw.apex, 0, 1);
  if (isNum(raw.sides)) p.sides = clamp(Math.round(raw.sides), 3, 24);
  if (isNum(raw.points)) p.points = clamp(Math.round(raw.points), 3, 24);
  if (isNum(raw.inner)) p.inner = clamp(raw.inner, 0.05, 0.95);
  if (isPair(raw.from)) p.from = raw.from;
  if (isPair(raw.to)) p.to = raw.to;
  if (isNum(raw.bend)) p.bend = raw.bend;
  if (HEAD_TYPES.includes(raw.start as HeadType)) p.start = raw.start as HeadType;
  if (HEAD_TYPES.includes(raw.end as HeadType)) p.end = raw.end as HeadType;
  if (isNum(raw.head)) p.head = clamp(raw.head, 1, 20);
  if (typeof raw.closed === 'boolean') p.closed = raw.closed;
  if (DASH_TYPES.includes(raw.dash as DashType)) p.dash = raw.dash as DashType;
  const kinds: readonly string[] =
    p.type === 'brace' ? BRACE_KINDS : p.type === 'block-arrow' ? BLOCK_KINDS : [];
  if (kinds.includes(raw.kind as string)) p.kind = raw.kind as string;
  if (DIRECTIONS.includes(raw.dir as Direction)) p.dir = raw.dir as Direction;
  if (isNum(raw.tipAt)) p.tipAt = clamp(raw.tipAt, 0.1, 0.9);
  if (isPair(raw.target)) p.target = raw.target;
  if (HEAD_TYPES.includes(raw.marker as HeadType)) p.marker = raw.marker as HeadType;
  if (LABEL_FRAMES.includes(raw.frame as LabelFrame)) p.frame = raw.frame as LabelFrame;
  if (isNum(raw.tail)) p.tail = clamp(raw.tail, 4, 400);
  if (typeof raw.sketch === 'boolean') p.sketch = raw.sketch;
  if (isNum(raw.seed)) p.seed = Math.round(raw.seed);
  if (isNum(raw.shaft)) p.shaft = clamp(raw.shaft, 0.05, 1);
  if (isNum(raw.headLen)) p.headLen = Math.max(1, raw.headLen);
  if (isNum(raw.value) && raw.value > 0) p.value = raw.value;
  if (typeof raw.unit === 'string' && raw.unit.length <= 12) p.unit = raw.unit;
  if (LABEL_POSITIONS.includes(raw.labelPos as LabelPos)) p.labelPos = raw.labelPos as LabelPos;
  if (typeof raw.ref === 'string' && /^[\w-]{1,32}$/.test(raw.ref)) p.ref = raw.ref;
  return p;
}

const round = (n: number) => Math.round(n * 100) / 100 || 0;

function writeParams(el: Element, p: ShapeParams) {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined) continue;
    clean[k] = typeof v === 'number' ? round(v) : Array.isArray(v) ? v.map(round) : v;
  }
  el.setAttribute(SHAPE_ATTR, JSON.stringify(clean));
}

/** Is the shape an area (can be filled) rather than a line? */
export function isClosedShape(p: ShapeParams): boolean {
  switch (p.type) {
    case 'path':
      return !!p.closed;
    case 'ring':
      return !p.sketch;
    case 'line':
    case 'brace':
    case 'label':
    case 'highlight':
      return false;
    default:
      return true;
  }
}

/** Can the shape hold text (inside, or next to it for braces)? */
export function shapeHasText(p: ShapeParams): boolean {
  if (p.type === 'scalebar') return false; // generated label
  return isClosedShape(p) || p.type === 'label' || p.type === 'brace';
}

/** Is the shape's text placed outside the shape (braces)? */
export function isOutsideText(p: ShapeParams): boolean {
  return p.type === 'brace';
}

/** Can the shape be turned into an editable path? */
export function canConvertToPath(p: ShapeParams): boolean {
  return !['path', 'line', 'label', 'highlight', 'scalebar'].includes(p.type);
}

export function shapeSvg(el: Element): Element | null {
  return Array.from(el.children).find((c) => c.localName === 'svg') ?? null;
}

/** The group with the shape's style (animation target). */
export function shapeGroup(el: Element): Element | null {
  const svg = shapeSvg(el);
  return svg ? (Array.from(svg.children).find((c) => c.localName === 'g') ?? null) : null;
}

export function shapeText(el: Element): Element | null {
  return Array.from(el.children).find((c) => c.hasAttribute(SHAPE_TEXT_ATTR)) ?? null;
}

function bodyPath(g: Element): Element | null {
  return (
    Array.from(g.children).find((c) => c.localName === 'path' && !c.hasAttribute(HEAD_ATTR)) ?? null
  );
}

const parsePx = (v: string | undefined) => {
  const m = v ? /^(-?[\d.]+)px$/.exec(v.trim()) : null;
  return m ? Number(m[1]) : null;
};

function boxSize(el: Element): { w: number; h: number } | null {
  const s = readStyleProps(el, ['width', 'height']);
  const w = parsePx(s.width);
  const h = parsePx(s.height);
  return w !== null && h !== null ? { w: Math.max(1, w), h: Math.max(1, h) } : null;
}

function viewBoxSize(svg: Element): { w: number; h: number } | null {
  const v = (svg.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  return v.length === 4 && v.every(Number.isFinite) && v[2]! > 0 && v[3]! > 0
    ? { w: v[2]!, h: v[3]! }
    : null;
}

// ---- style ----

export interface ShapeStyle {
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
  opacity: number;
  dash: DashType;
}

const NONE = (v: string | undefined | null) => !v || v.trim() === 'none';

export function readShapeStyle(el: Element): ShapeStyle {
  const g = shapeGroup(el);
  const p = readShape(el);
  const s = g ? readStyleProps(g, ['fill', 'stroke', 'stroke-width', 'opacity']) : {};
  const width = Number.parseFloat(s['stroke-width'] ?? '');
  const opacity = Number.parseFloat(s.opacity ?? '');
  return {
    fill: NONE(s.fill) ? null : s.fill!,
    stroke: NONE(s.stroke) ? null : s.stroke!,
    strokeWidth: Number.isFinite(width) ? width : DEFAULT_STROKE_WIDTH,
    opacity: Number.isFinite(opacity) ? opacity : 1,
    dash: p?.dash ?? 'solid',
  };
}

function dashProps(dash: DashType, width: number): Record<string, string | null> {
  const w = Math.max(width, 0.5);
  if (dash === 'dashed')
    return { 'stroke-dasharray': `${round(w * 3)} ${round(w * 2)}`, 'stroke-linecap': null };
  if (dash === 'dotted')
    return { 'stroke-dasharray': `0 ${round(w * 2)}`, 'stroke-linecap': 'round' };
  return { 'stroke-dasharray': null, 'stroke-linecap': null };
}

/** Change the style of shapes (fill/stroke null = none); arrowheads follow the stroke. */
export function setShapeStyle(els: Element[], patch: Partial<ShapeStyle>): void {
  for (const el of els) {
    const g = shapeGroup(el);
    const p = readShape(el);
    if (!g || !p) continue;
    const cur = readShapeStyle(el);
    const next = { ...cur, ...patch };
    if (patch.dash !== undefined)
      writeParams(el, { ...p, dash: next.dash === 'solid' ? undefined : next.dash });
    const props: Record<string, string | null> = {};
    if ('fill' in patch) props.fill = next.fill ?? 'none';
    if ('stroke' in patch) props.stroke = next.stroke ?? 'none';
    if ('strokeWidth' in patch)
      props['stroke-width'] = String(round(Math.max(0, next.strokeWidth)));
    if ('opacity' in patch) props.opacity = next.opacity === 1 ? null : String(round(next.opacity));
    if ('dash' in patch || 'strokeWidth' in patch)
      Object.assign(props, dashProps(next.dash, next.strokeWidth));
    writeStyleProps(g, props);
    // Head size and the shortening under the head depend on the stroke width; head colour on the stroke.
    if ('strokeWidth' in patch || 'stroke' in patch) renderShape(el);
    // A scale bar's label has the bar's colour.
    else if ('fill' in patch && p.type === 'scalebar') syncScaleLabel(el, p);
  }
}

export interface ShapeGeometry {
  body: string;
  heads: { d: string; filled: boolean }[];
  /** Leader line of a label callout. */
  leader?: string;
  /** Inline fill of the body path (label frame); undefined = leave it, null = remove it. */
  bodyFill?: string | null;
}

/** Default end points of a line in a w × h box: corner to corner inside the padding. */
function lineEnds(p: ShapeParams, w: number, h: number): { from: Pt; to: Pt } {
  const from = p.from ? { x: p.from[0], y: p.from[1] } : { x: LINE_PAD, y: h - LINE_PAD };
  const to = p.to ? { x: p.to[0], y: p.to[1] } : { x: w - LINE_PAD, y: LINE_PAD };
  return { from, to };
}

export function shapeGeometry(
  p: ShapeParams,
  w: number,
  h: number,
  strokeWidth: number,
): ShapeGeometry {
  switch (p.type) {
    case 'rect':
      return { body: pathData(roundedRect(w, h, p.radius ?? 0, 0), true), heads: [] };
    case 'squircle':
      return {
        body: pathData(
          roundedRect(w, h, p.radius ?? Math.min(w, h) * 0.22, p.smoothing ?? 0.6),
          true,
        ),
        heads: [],
      };
    case 'ellipse':
      return { body: pathData(ellipseAnchors(w / 2, h / 2, w / 2, h / 2), true), heads: [] };
    case 'triangle':
      return {
        body: pathData(
          closedAnchors([
            { x: (p.apex ?? 0.5) * w, y: 0 },
            { x: w, y: h },
            { x: 0, y: h },
          ]),
          true,
        ),
        heads: [],
      };
    case 'polygon':
      return {
        body: pathData(closedAnchors(fitToBox(polygonPoints(p.sides ?? 6), w, h)), true),
        heads: [],
      };
    case 'star':
      return {
        body: pathData(
          closedAnchors(fitToBox(polygonPoints(p.points ?? 5, p.inner ?? 0.45), w, h)),
          true,
        ),
        heads: [],
      };
    case 'line': {
      const { from, to } = lineEnds(p, w, h);
      let [p0, c1, c2, p3] = lineCurve(from, to, p.bend ?? 0);
      const len = (p.head ?? DEFAULT_HEAD) * Math.max(strokeWidth, 1);
      const heads: ShapeGeometry['heads'] = [];
      const atEnd = head(p.end ?? 'none', p3, norm({ x: p3.x - c2.x, y: p3.y - c2.y }), len);
      const atStart = head(p.start ?? 'none', p0, norm({ x: p0.x - c1.x, y: p0.y - c1.y }), len);
      if (atEnd) {
        heads.push(atEnd);
        const u = norm({ x: p3.x - c2.x, y: p3.y - c2.y });
        p3 = { x: p3.x - u.x * atEnd.cut, y: p3.y - u.y * atEnd.cut };
        c2 = { x: c2.x - u.x * atEnd.cut, y: c2.y - u.y * atEnd.cut };
      }
      if (atStart) {
        heads.push(atStart);
        const u = norm({ x: p0.x - c1.x, y: p0.y - c1.y });
        p0 = { x: p0.x - u.x * atStart.cut, y: p0.y - u.y * atStart.cut };
        c1 = { x: c1.x - u.x * atStart.cut, y: c1.y - u.y * atStart.cut };
      }
      const straight = !(p.bend ?? 0);
      const body = straight
        ? pathData([corner(p0), corner(p3)])
        : pathData([
            { ...p0, in: { ...p0 }, out: c1 },
            { ...p3, in: c2, out: { ...p3 } },
          ]);
      return { body, heads: heads.map(({ d, filled }) => ({ d, filled })) };
    }
    case 'path':
    case 'highlight':
      return { body: '', heads: [] };
    case 'brace':
      return {
        body: pathData(
          braceAnchors(
            (p.kind as BraceKind | undefined) ?? 'curly',
            p.dir ?? 'left',
            w,
            h,
            p.tipAt,
          ),
        ),
        heads: [],
      };
    case 'bubble':
      return {
        body: pathData(
          bubbleAnchors(w, h, p.radius ?? 24, p.tail ?? 48, ptOf(p.target, defaultTip(w, h))),
          true,
        ),
        heads: [],
      };
    case 'ring':
      return {
        body: p.sketch
          ? pathData(sketchRingAnchors(w, h, p.seed ?? 1))
          : pathData(ellipseAnchors(w / 2, h / 2, w / 2, h / 2), true),
        heads: [],
      };
    case 'block-arrow':
      return {
        body: pathData(
          blockArrowAnchors(
            (p.kind as BlockArrowKind | undefined) ?? 'single',
            w,
            h,
            p.shaft,
            p.headLen,
          ),
          true,
        ),
        heads: [],
      };
    case 'scalebar':
      return { body: pathData(roundedRect(w, h, 0, 0), true), heads: [] };
    case 'label': {
      const frame = p.frame ?? 'none';
      const body = frame === 'none' ? '' : pathData(roundedRect(w, h, Math.min(8, h / 2), 0), true);
      const target = ptOf(p.target, { x: -80, y: h + 80 });
      const start = nearestOnBox(w, h, target);
      const heads: ShapeGeometry['heads'] = [];
      let leader = '';
      if (start) {
        const u = norm({ x: target.x - start.x, y: target.y - start.y });
        const len = (p.head ?? DEFAULT_HEAD) * Math.max(strokeWidth, 1);
        const hd = head(p.marker ?? 'circle', target, u, len);
        const tip = hd ? { x: target.x - u.x * hd.cut, y: target.y - u.y * hd.cut } : target;
        if (hd) heads.push({ d: hd.d, filled: hd.filled });
        leader = pathData([corner(start), corner(tip)]);
      }
      return {
        body,
        heads,
        leader,
        bodyFill: frame === 'filled' ? THEME_COLOURS[3].value : null,
      };
    }
  }
}

const ptOf = (pair: [number, number] | undefined, fallback: Pt): Pt =>
  pair ? { x: pair[0], y: pair[1] } : fallback;

/** Default tip of a bubble's tail: below its lower left part. */
function defaultTip(w: number, h: number): Pt {
  return { x: w * 0.25, y: h + Math.min(80, Math.max(24, h * 0.5)) };
}

/**
 * A point (box coordinates) after a resize from oldW × oldH to w × h: inside, it scales; outside,
 * it keeps its distance from the nearest edge (tails and leader targets stay outside).
 */
function followBox(p: [number, number], oldW: number, oldH: number, w: number, h: number) {
  const f = (c: number, o: number, n: number) => (c < 0 ? c : c > o ? c + (n - o) : (c * n) / o);
  return [f(p[0], oldW, w), f(p[1], oldH, h)] as [number, number];
}

// ---- rendering ----

function svgChild(parent: Element, name: string, attrs: Record<string, string>): Element {
  const el = parent.ownerDocument.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  parent.append(el);
  return el;
}

/**
 * Regenerate the shape's SVG from its parameters and box (inline `width`/`height`): viewBox, body
 * path and arrowheads. Paths are scaled from the previous viewBox; lines' end points too.
 */
export function renderShape(el: Element): void {
  const p = readShape(el);
  const svg = shapeSvg(el);
  const g = shapeGroup(el);
  const size = boxSize(el);
  if (!p || !svg || !g || !size) return;
  const old = viewBoxSize(svg);
  const { w, h } = size;
  const sx = old ? w / old.w : 1;
  const sy = old ? h / old.h : 1;
  const resized = Math.abs(sx - 1) > 1e-9 || Math.abs(sy - 1) > 1e-9;
  let body = bodyPath(g);
  if (!body) body = svgChild(g, 'path', { d: '' });
  const style = readShapeStyle(el);
  if (p.type === 'path' || p.type === 'highlight') {
    const parsed = parsePath(body.getAttribute('d') ?? '');
    if (parsed && resized) {
      const scaled = mapAnchors(parsed.anchors, (q) => ({ x: q.x * sx, y: q.y * sy }));
      body.setAttribute('d', pathData(scaled, parsed.closed));
    }
  } else {
    if (p.type === 'line' && resized && p.from && p.to) {
      p.from = [p.from[0] * sx, p.from[1] * sy];
      p.to = [p.to[0] * sx, p.to[1] * sy];
      writeParams(el, p);
    }
    if ((p.type === 'label' || p.type === 'bubble') && resized && p.target && old) {
      p.target = followBox(p.target, old.w, old.h, w, h);
      writeParams(el, p);
    }
    const geo = shapeGeometry(p, w, h, style.strokeWidth);
    body.setAttribute('d', geo.body);
    if (geo.bodyFill !== undefined) setOwnColour(body, 'fill', geo.bodyFill);
    for (const old of Array.from(g.querySelectorAll(`[${HEAD_ATTR}], [${LEADER_ATTR}]`))) {
      old.remove();
    }
    if (geo.leader) {
      const leader = svgChild(g, 'path', { d: geo.leader });
      leader.setAttribute(LEADER_ATTR, '');
    }
    // A per-slide layer stroke colour (svg-layers) also colours new heads.
    const layerStroke = layerStrokeOf(g);
    for (const hd of geo.heads) {
      const path = svgChild(g, 'path', { d: hd.d });
      path.setAttribute(HEAD_ATTR, hd.filled ? 'fill' : 'stroke');
      path.setAttribute(
        'style',
        hd.filled
          ? `fill: ${style.stroke ?? 'none'}; stroke: none`
          : 'fill: none; stroke-dasharray: none; stroke-linejoin: miter',
      );
      if (layerStroke) {
        const prop = hd.filled ? 'fill' : 'stroke';
        path.setAttribute('data-ss-orig-stroke', readStyleProps(path, [prop])[prop] ?? '');
        writeStyleProps(path, { [prop]: layerStroke });
      }
    }
  }
  svg.setAttribute('viewBox', `0 0 ${round(w)} ${round(h)}`);
  const text = shapeText(el);
  if (text && isOutsideText(p)) writeStyleProps(text, outsideTextProps(p));
  if (p.type === 'scalebar') syncScaleLabel(el, p);
}

/**
 * Set an element's own inline colour, or its remembered original while a per-slide layer state
 * overrides it (`data-ss-orig-*`, svg-layers).
 */
function setOwnColour(el: Element, prop: 'fill' | 'stroke', value: string | null) {
  const orig = `data-ss-orig-${prop}`;
  if (el.hasAttribute(orig)) el.setAttribute(orig, value ?? '');
  else writeStyleProps(el, { [prop]: value });
}

/** Position of a brace's text: outside, next to the tip. */
function outsideTextProps(p: ShapeParams): Record<string, string | null> {
  const t = `${round((p.kind ?? 'curly') === 'curly' ? (p.tipAt ?? 0.5) * 100 : 50)}%`;
  const base = {
    inset: null,
    left: null,
    right: null,
    top: null,
    bottom: null,
    transform: null,
    'white-space': 'nowrap',
  };
  switch (p.dir ?? 'left') {
    case 'right':
      return { ...base, left: '100%', top: t, transform: 'translateY(-50%)' };
    case 'up':
      return { ...base, bottom: '100%', left: t, transform: 'translateX(-50%)' };
    case 'down':
      return { ...base, top: '100%', left: t, transform: 'translateX(-50%)' };
    default:
      return { ...base, right: '100%', top: t, transform: 'translateY(-50%)' };
  }
}

/** "50 µm" (value with at most 3 significant digits, non-breaking space). */
export function scaleLabelText(value: number, unit: string): string {
  const v = Number(value.toPrecision(3));
  return unit ? `${v}\u00a0${unit}` : String(v);
}

/** Create, update or remove a scale bar's generated label. */
function syncScaleLabel(el: Element, p: ShapeParams) {
  let label = Array.from(el.children).find((c) => c.hasAttribute(SCALE_LABEL_ATTR)) ?? null;
  const pos = p.labelPos ?? 'below';
  if (pos === 'none') {
    label?.remove();
    return;
  }
  if (!label) {
    label = el.ownerDocument.createElement('div');
    label.setAttribute(SCALE_LABEL_ATTR, '');
    label.setAttribute(
      'style',
      `position: absolute; left: 50%; transform: translateX(-50%); white-space: nowrap; font-size: 0.75em; line-height: 1.2; color: ${TEXT_COLOUR}`,
    );
    el.append(label);
  }
  writeStyleProps(
    label,
    pos === 'above'
      ? { top: null, bottom: '100%', 'padding-top': null, 'padding-bottom': '0.15em' }
      : { bottom: null, top: '100%', 'padding-bottom': null, 'padding-top': '0.15em' },
  );
  // Same colour as the bar (its fill); the theme text colour when the bar has none.
  const g = shapeGroup(el);
  const fill = g ? readStyleProps(g, ['fill']).fill : undefined;
  const colour = fill && fill !== 'none' ? fill : TEXT_COLOUR;
  if (readStyleProps(label, ['color']).color !== colour) writeStyleProps(label, { color: colour });
  const text = scaleLabelText(p.value ?? 50, p.unit ?? 'µm');
  if (label.textContent !== text) label.textContent = text;
}

/** The stroke colour of the group's per-slide layer state (`data-ss-state`), if any. */
function layerStrokeOf(g: Element): string | null {
  try {
    const v = JSON.parse(g.getAttribute('data-ss-state') ?? 'null') as { stroke?: unknown } | null;
    return typeof v?.stroke === 'string' ? v.stroke : null;
  } catch {
    return null;
  }
}

/** Change parameters (merged) and re-render. */
export function setShapeParams(el: Element, patch: Partial<ShapeParams>): void {
  const p = readShape(el);
  if (!p) return;
  writeParams(el, { ...p, ...patch, type: patch.type ?? p.type, v: 1 });
  renderShape(el);
}

// ---- creation ----

export interface ShapeBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

const TEXT_STYLE = (color: string) =>
  `position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; text-align: center; padding: 0.4em; color: ${color}`;

/** The default style of a new shape's group. */
function defaultGroupStyle(p: ShapeParams): string {
  const w = DEFAULT_STROKE_WIDTH;
  const lines = 'stroke-linejoin: round; stroke-linecap: round';
  switch (p.type) {
    case 'ring':
      return `fill: none; stroke: ${RING_COLOUR}; stroke-width: 6; ${lines}`;
    case 'highlight':
      return `fill: none; stroke: ${HIGHLIGHT_COLOUR}; stroke-width: 28; opacity: 0.45; ${lines}`;
    case 'label':
      return `fill: none; stroke: ${TEXT_COLOUR}; stroke-width: 3; ${lines}`;
    case 'scalebar':
      return `fill: ${TEXT_COLOUR}; stroke: none; stroke-width: ${w}`;
    default:
      return isClosedShape(p)
        ? `fill: ${ACCENT}; stroke: none; stroke-width: ${w}; stroke-linejoin: round`
        : `fill: none; stroke: ${TEXT_COLOUR}; stroke-width: ${w}; ${lines}`;
  }
}

/**
 * A new shape element (not inserted). `prefix` = its SVG id prefix (`chooseSvgPrefix`). Closed
 * shapes are filled with the theme accent; lines and open paths are stroked in the text colour.
 * `d` = path data for `path` shapes (box coordinates).
 */
export function createShape(
  doc: Document,
  params: ShapeParams,
  box: ShapeBox,
  prefix: string,
  d = '',
): Element {
  const el = doc.createElement('div');
  const p: ShapeParams = { ...params, v: 1 };
  writeParams(el, p);
  const w = Math.max(1, Math.round(box.width));
  const h = Math.max(1, Math.round(box.height));
  el.setAttribute(
    'style',
    `position: absolute; left: ${Math.round(box.left)}px; top: ${Math.round(box.top)}px; width: ${w}px; height: ${h}px;`,
  );
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('data-ss-svg', prefix);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute(
    'style',
    `position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible${
      p.type === 'highlight' ? '; mix-blend-mode: multiply' : ''
    }`,
  );
  el.append(svg);
  const g = svgChild(svg, 'g', { id: `${prefix}-shape`, style: defaultGroupStyle(p) });
  svgChild(g, 'path', { d });
  renderShape(el);
  return el;
}

/**
 * A path shape from anchors in canvas coordinates (pen, freehand): the box is their bounds
 * (lines get at least 1 px).
 */
export function createPathShape(
  doc: Document,
  anchors: Anchor[],
  closed: boolean,
  prefix: string,
): Element {
  const b = anchorBounds(anchors);
  const box = { left: b.x, top: b.y, width: Math.max(1, b.w), height: Math.max(1, b.h) };
  const local = mapAnchors(anchors, (q) => ({
    x: q.x - Math.round(b.x),
    y: q.y - Math.round(b.y),
  }));
  const el = createShape(doc, { v: 1, type: 'path', closed }, box, prefix, pathData(local, closed));
  if (closed) {
    // A closed path keeps the stroke style of a drawing; fill it by choice.
    const g = shapeGroup(el)!;
    writeStyleProps(g, { 'stroke-linecap': 'round' });
  }
  return el;
}

/**
 * A highlighter stroke from anchors in canvas coordinates: like a path shape, with room for the
 * wide stroke around the centre line.
 */
export function createHighlightShape(doc: Document, anchors: Anchor[], prefix: string): Element {
  const pad = 14;
  const b = anchorBounds(anchors);
  const left = Math.round(b.x - pad);
  const top = Math.round(b.y - pad);
  const box = { left, top, width: Math.round(b.w + 2 * pad), height: Math.round(b.h + 2 * pad) };
  const local = mapAnchors(anchors, (q) => ({ x: q.x - left, y: q.y - top }));
  return createShape(doc, { v: 1, type: 'highlight' }, box, prefix, pathData(local));
}

/** Box (canvas px) and box-relative end points for a line between two canvas points. */
export function lineBox(
  from: Pt,
  to: Pt,
  bend = 0,
): { box: ShapeBox; from: [number, number]; to: [number, number] } {
  const mid = bendPoint(from, to, bend);
  const xs = [from.x, to.x, mid.x];
  const ys = [from.y, to.y, mid.y];
  const left = Math.round(Math.min(...xs) - LINE_PAD);
  const top = Math.round(Math.min(...ys) - LINE_PAD);
  const width = Math.round(Math.max(...xs) + LINE_PAD) - left;
  const height = Math.round(Math.max(...ys) + LINE_PAD) - top;
  return {
    box: { left, top, width, height },
    from: [round(from.x - left), round(from.y - top)],
    to: [round(to.x - left), round(to.y - top)],
  };
}

/** A line's end points in canvas coordinates (box + params). */
export function lineEndsOnCanvas(el: Element): { from: Pt; to: Pt; bend: number } | null {
  const p = readShape(el);
  const s = readStyleProps(el, ['left', 'top']);
  const size = boxSize(el);
  const left = parsePx(s.left);
  const top = parsePx(s.top);
  if (!p || p.type !== 'line' || !size || left === null || top === null) return null;
  const { from, to } = lineEnds(p, size.w, size.h);
  return {
    from: { x: left + from.x, y: top + from.y },
    to: { x: left + to.x, y: top + to.y },
    bend: p.bend ?? 0,
  };
}

/** Move a line's end points / bend (canvas coordinates): new box and parameters. */
export function setLineEnds(el: Element, from: Pt, to: Pt, bend: number): void {
  const p = readShape(el);
  if (!p || p.type !== 'line') return;
  const { box, from: f, to: t } = lineBox(from, to, bend);
  writeStyleProps(el, {
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
  });
  writeParams(el, { ...p, from: f, to: t, bend: round(bend) || undefined });
  // The viewBox follows the box without scaling the new end points.
  shapeSvg(el)?.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
  renderShape(el);
}

/**
 * A shape from a toolbar preset. Areas fill `box`; lines go from `line.from` to `line.to` (canvas
 * px; the preset's bend is relative to the length).
 */
export function createFromPreset(
  doc: Document,
  id: ShapePresetId,
  box: ShapeBox,
  prefix: string,
  line?: { from: Pt; to: Pt },
): Element {
  const preset = SHAPE_PRESETS.find((p) => p.id === id) ?? SHAPE_PRESETS[0];
  const params: ShapeParams = { ...preset.params };
  if (params.type === 'line') {
    const from = line?.from ?? { x: box.left, y: box.top + box.height / 2 };
    const to = line?.to ?? { x: box.left + box.width, y: box.top + box.height / 2 };
    const bend = (params.bend ?? 0) * Math.hypot(to.x - from.x, to.y - from.y);
    const lb = lineBox(from, to, bend);
    return createShape(
      doc,
      { ...params, from: lb.from, to: lb.to, bend: bend || undefined },
      lb.box,
      prefix,
    );
  }
  if (params.type === 'squircle')
    params.radius = Math.round(Math.min(box.width, box.height) * 0.22);
  const b = { ...box };
  switch (params.type) {
    case 'brace':
      params.dir = box.height >= box.width ? 'left' : 'down';
      break;
    case 'ring':
      if (params.sketch) params.seed = 1 + Math.floor(Math.random() * 1e6);
      break;
    case 'block-arrow':
      params.headLen = Math.round(
        Math.min(box.height * (params.kind === 'chevron' ? 0.5 : 0.9), box.width * 0.4),
      );
      break;
    case 'scalebar':
      b.height = box.height <= 40 ? Math.max(2, box.height) : 8;
      break;
    case 'label': {
      // `line.from` = the point the leader points at (canvas px).
      const t = line?.from ?? { x: box.left - 120, y: box.top + box.height + 100 };
      params.target = [round(t.x - box.left), round(t.y - box.top)];
      break;
    }
  }
  const el = createShape(doc, params, b, prefix);
  if (params.type === 'label') ensureShapeText(el).setAttribute('data-placeholder', 'Label');
  return el;
}

/**
 * New path data for a path shape (box coordinates, e.g. after point editing): the box is fitted
 * to the path's bounds, so points dragged outside it stay inside.
 */
export function setShapePath(el: Element, d: string): void {
  const p = readShape(el);
  const parsed = parsePath(d);
  const g = shapeGroup(el);
  const body = g && bodyPath(g);
  const s = readStyleProps(el, ['left', 'top']);
  const left = parsePx(s.left);
  const top = parsePx(s.top);
  if (!p || p.type !== 'path' || !parsed || !body || left === null || top === null) return;
  const b = anchorBounds(parsed.anchors);
  const dx = Math.round(b.x);
  const dy = Math.round(b.y);
  const w = Math.max(1, Math.round(b.w));
  const h = Math.max(1, Math.round(b.h));
  const local = mapAnchors(parsed.anchors, (q) => ({ x: q.x - dx, y: q.y - dy }));
  body.setAttribute('d', pathData(local, parsed.closed));
  writeStyleProps(el, {
    left: `${left + dx}px`,
    top: `${top + dy}px`,
    width: `${w}px`,
    height: `${h}px`,
  });
  shapeSvg(el)?.setAttribute('viewBox', `0 0 ${w} ${h}`);
  if (p.closed !== parsed.closed) writeParams(el, { ...p, closed: parsed.closed });
}

/** Turn a parametric closed shape into an editable path (same look). */
export function convertToPath(el: Element): boolean {
  const p = readShape(el);
  const g = shapeGroup(el);
  const body = g && bodyPath(g);
  const parsed = body && parsePath(body.getAttribute('d') ?? '');
  if (!p || !canConvertToPath(p) || !parsed) return false;
  writeParams(el, { v: 1, type: 'path', closed: parsed.closed, dash: p.dash });
  return true;
}

// ---- text ----

export type HAlign = 'left' | 'center' | 'right';
export type VAlign = 'top' | 'middle' | 'bottom';

const H_FLEX: Record<HAlign, string> = { left: 'flex-start', center: 'center', right: 'flex-end' };
const V_FLEX: Record<VAlign, string> = { top: 'flex-start', middle: 'center', bottom: 'flex-end' };

/** The shape's text element, created (empty) if missing. */
export function ensureShapeText(el: Element): Element {
  const existing = shapeText(el);
  if (existing) return existing;
  const text = el.ownerDocument.createElement('div');
  text.setAttribute(SHAPE_TEXT_ATTR, '');
  const p = readShape(el);
  const filled = !!p && isClosedShape(p) && readShapeStyle(el).fill !== null;
  text.setAttribute('style', TEXT_STYLE(filled ? ON_ACCENT : TEXT_COLOUR));
  if (p && isOutsideText(p)) {
    writeStyleProps(text, { ...outsideTextProps(p), padding: '0.2em 0.4em' });
  }
  el.append(text);
  return text;
}

/** Remove the text element when it is empty. */
export function pruneShapeText(el: Element): void {
  if (readShape(el)?.type === 'label') return; // a label callout always keeps its text
  const text = shapeText(el);
  if (text && !(text.textContent ?? '').trim() && !text.querySelector('img, svg, math'))
    text.remove();
}

export interface ShapeTextStyle {
  color: string | null;
  h: HAlign;
  v: VAlign;
}

export function readShapeTextStyle(el: Element): ShapeTextStyle {
  const text = shapeText(el);
  const s = text ? readStyleProps(text, ['color', 'justify-content', 'align-items']) : {};
  const h =
    (Object.keys(H_FLEX) as HAlign[]).find((k) => H_FLEX[k] === s['justify-content']) ?? 'center';
  const v =
    (Object.keys(V_FLEX) as VAlign[]).find((k) => V_FLEX[k] === s['align-items']) ?? 'middle';
  return { color: s.color ?? null, h, v };
}

export function setShapeTextStyle(el: Element, patch: Partial<ShapeTextStyle>): void {
  const text = ensureShapeText(el);
  const props: Record<string, string | null> = {};
  if (patch.color !== undefined) props.color = patch.color;
  if (patch.h) {
    props['justify-content'] = H_FLEX[patch.h];
    props['text-align'] = patch.h;
  }
  if (patch.v) props['align-items'] = V_FLEX[patch.v];
  writeStyleProps(text, props);
}
