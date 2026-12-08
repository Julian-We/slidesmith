/**
 * Plays a slide's SVG animation steps with the Web Animations API.
 *
 * Each element always has a "hold" animation showing its current state (fill: forwards). Playing
 * a run adds the run's animations on top; when they finish, everything is replaced by holds of the
 * new states. Going back plays the same animations reversed. Transforms are explicit `matrix()`
 * values in the element's parent space (`translate · rotate · scale` around the bounding-box centre,
 * times the element's own transform), because a CSS transform replaces the SVG `transform`
 * attribute. Glow uses an SVG filter (CSS drop-shadow doesn't render on SVG groups in WebKit),
 * added on demand and removed by {@link SlideAnimator.reset}.
 *
 * Groups edited per slide (cross-slide morphs) keep their original transform/opacity/fill in
 * `data-ss-orig-*` attributes and their layer state in `data-ss-state`; every state here is
 * composed onto that layer state and computed from the original. Path steps are sampled into
 * keyframes (root SVG units). Loops run on top (`composite: 'add'` for transforms; blink replaces
 * the opacity) and are re-created after every hold change so they stay on top, keeping their phase.
 */
import { baseTransform, parentCtm } from './geometry';
import {
  applyToPoint,
  fromDomMatrix,
  invert,
  multiply,
  rotate,
  scale,
  toCss,
  translate,
  type Matrix,
  type Point,
} from './matrix';
import {
  DIM,
  INITIAL,
  NO_LAYER,
  compose,
  get,
  runTimings,
  runs as runsOf,
  sequence,
  toLayer,
  type LayerState,
  type PathDelta,
  type Resolver,
  type Run,
  type States,
  type Step,
  type VisualState,
} from './state';

const SVG_NS = 'http://www.w3.org/2000/svg';
const NON_GRAPHIC = new Set([
  'defs',
  'title',
  'desc',
  'metadata',
  'style',
  'script',
  'linearGradient',
  'radialGradient',
  'clipPath',
  'mask',
  'filter',
  'marker',
  'pattern',
  'symbol',
]);
const SHAPES = 'path, circle, ellipse, rect, polygon, polyline, line, text, use, image';
const STYLE_ID = 'ss-svg-anim-style';

type El = SVGGraphicsElement;
type Box = { x: number; y: number; width: number; height: number };

interface Info {
  /** The element's original transform (before any per-slide layer edit). */
  base: Matrix;
  /** Bounding-box centre in the parent's user space (original transform applied). */
  center: Point;
  /** Bounding-box centre in the element's own user space (for loops). */
  localCenter: Point;
  /** Root SVG user space → parent user space. */
  toParent: Matrix;
  /** Root units → the element's own units (for loop distances). */
  rootToLocal: number;
  opacity: number;
  layer: LayerState;
  shapes: { el: SVGElement; fill: string; stroke: string }[];
  glow?: { filter: SVGFilterElement; flood: SVGElement; previous: string | null };
}

const PATH_SAMPLES = 64;

interface Flags {
  transform: boolean;
  opacity: boolean;
  color: boolean;
  glow: boolean;
}

/** Make CSS transforms on SVG elements use SVG `transform` semantics (once per document). */
export function injectStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = 'svg[data-ss-svg] * { transform-box: view-box; transform-origin: 0 0; }';
  (doc.head ?? doc.documentElement).append(style);
}

export function readSteps(section: Element): Step[] {
  const script = Array.from(section.children).find(
    (el) => el.localName === 'script' && el.classList.contains('ss-anim'),
  );
  if (!script) return [];
  try {
    const data = JSON.parse(script.textContent ?? '') as { version?: number; steps?: Step[] };
    return data.version === 1 && Array.isArray(data.steps) ? data.steps : [];
  } catch {
    return [];
  }
}

/** The per-slide layer state of a group (`data-ss-state`), or none. */
export function readLayer(el: Element): LayerState {
  const raw = el.getAttribute('data-ss-state');
  if (!raw) return { ...NO_LAYER };
  try {
    const v = JSON.parse(raw) as Partial<LayerState>;
    const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
    return {
      dx: num(v.dx, 0),
      dy: num(v.dy, 0),
      scale: num(v.scale, 1),
      rotate: num(v.rotate, 0),
      opacity: num(v.opacity, 1),
      fill: typeof v.fill === 'string' ? resolveColour(el, v.fill) : null,
      stroke: typeof v.stroke === 'string' ? resolveColour(el, v.stroke) : null,
    };
  } catch {
    return { ...NO_LAYER };
  }
}

/**
 * Theme colours (`var(--r-…, fallback)`) as computed colours: keyframes get plain values (not
 * every browser resolves `var()` in Web Animations keyframes).
 */
function resolveColour(el: Element, value: string): string {
  if (!value.includes('var(')) return value;
  const svg = (el as SVGElement).ownerSVGElement ?? el.closest('svg');
  const view = el.ownerDocument.defaultView;
  if (!svg || !view) return value;
  const probe = el.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'g');
  probe.setAttribute('style', `fill: ${value}`);
  svg.append(probe);
  const fill = view.getComputedStyle(probe).fill;
  probe.remove();
  return fill && !fill.includes('var(') ? fill : value;
}

const isLayerIdentity = (l: LayerState) =>
  !l.dx &&
  !l.dy &&
  l.scale === 1 &&
  !l.rotate &&
  l.opacity === 1 &&
  l.fill === null &&
  l.stroke === null;

/** A transform attribute value as a matrix (measured with a temporary element). */
function parseTransform(svg: SVGSVGElement, value: string): Matrix {
  if (!value.trim()) return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const probe = svg.ownerDocument.createElementNS(SVG_NS, 'g') as SVGGElement;
  probe.setAttribute('transform', value);
  const m = baseTransform(probe);
  return m;
}

function graphicChildren(el: Element): El[] {
  return Array.from(el.children).filter((c) => !NON_GRAPHIC.has(c.localName)) as El[];
}

/** Root SVG user space → viewport (measured with a temporary group, so preserveAspectRatio counts). */
function rootToViewport(svg: SVGSVGElement): Matrix {
  const probe = svg.ownerDocument.createElementNS(SVG_NS, 'g') as SVGGElement;
  svg.append(probe);
  const ctm = probe.getCTM();
  probe.remove();
  return ctm ? fromDomMatrix(ctm) : { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
}

/** The transform for state `s` (already composed with the layer). */
function transformFor(info: Info, s: VisualState): Matrix {
  const d = info.toParent;
  const dx = d.a * s.dx + d.c * s.dy;
  const dy = d.b * s.dx + d.d * s.dy;
  const c = info.center;
  const m = multiply(
    translate(c.x + dx, c.y + dy),
    multiply(rotate(s.rotate), multiply(scale(s.scale * s.pop), translate(-c.x, -c.y))),
  );
  return multiply(m, info.base);
}

/** Measure an element for animation (rendered geometry, original values, layer state). */
export function measureElement(el: El): Info {
  const svg = el.ownerSVGElement;
  let base: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  let center: Point = { x: 0, y: 0 };
  let localCenter: Point = { x: 0, y: 0 };
  let toParent: Matrix = base;
  let rootToLocal = 1;
  try {
    const orig = el.getAttribute('data-ss-orig-transform');
    base = orig !== null && svg ? parseTransform(svg, orig) : baseTransform(el);
    const box = el.getBBox();
    localCenter = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    center = applyToPoint(base, localCenter);
    if (svg) {
      const root = rootToViewport(svg);
      toParent = multiply(invert(parentCtm(el)), root);
      const own = multiply(parentCtm(el), base);
      const det = (m: Matrix) => Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
      rootToLocal = det(root) / det(own);
    }
  } catch {
    // not rendered: identity
  }
  const view = el.ownerDocument.defaultView!;
  const origOpacity = el.getAttribute('data-ss-orig-opacity');
  const opacity =
    origOpacity !== null
      ? Number.parseFloat(origOpacity || '1') || 1
      : Number.parseFloat(view.getComputedStyle(el).opacity) || 1;
  const shapes = [
    ...(el.matches(SHAPES) ? [el] : []),
    ...(Array.from(el.querySelectorAll(SHAPES)) as SVGElement[]),
  ].map((sh) => {
    // A per-slide colour (layer state) sits in the inline style: measure the original underneath.
    const original = (prop: 'fill' | 'stroke') => {
      const orig = sh.getAttribute(`data-ss-orig-${prop}`);
      if (orig === null) return view.getComputedStyle(sh)[prop];
      const s = (sh as SVGElement).style;
      const value = s.getPropertyValue(prop);
      const priority = s.getPropertyPriority(prop);
      if (orig) s.setProperty(prop, orig);
      else s.removeProperty(prop);
      const measured = view.getComputedStyle(sh)[prop];
      s.setProperty(prop, value, priority);
      return measured;
    };
    return { el: sh, fill: original('fill'), stroke: original('stroke') };
  });
  return {
    base,
    center,
    localCenter,
    toParent,
    rootToLocal,
    opacity,
    layer: readLayer(el),
    shapes,
  };
}

/** The `transform` attribute value that shows a layer state (for the editor). */
export function layerTransform(el: El, layer: LayerState): string {
  const info = measureElement(el);
  const m = transformFor(info, compose(layer, INITIAL));
  const r = (n: number) => Math.round(n * 1e4) / 1e4;
  return `matrix(${r(m.a)},${r(m.b)},${r(m.c)},${r(m.d)},${r(m.e)},${r(m.f)})`;
}

/** Points of a path in root SVG units, evenly by length, with the direction (degrees). */
function samplePath(path: SVGGeometryElement, svg: SVGSVGElement): (Point & { angle: number })[] {
  const toRoot = multiply(invert(rootToViewport(svg)), fromDomMatrix(path.getCTM()!));
  const length = path.getTotalLength();
  const pts: Point[] = [];
  for (let i = 0; i < PATH_SAMPLES; i++) {
    const p = path.getPointAtLength((length * i) / (PATH_SAMPLES - 1));
    pts.push(applyToPoint(toRoot, { x: p.x, y: p.y }));
  }
  let last = 0;
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)]!;
    const b = pts[Math.min(pts.length - 1, i + 1)]!;
    if (a.x !== b.x || a.y !== b.y) last = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    return { ...p, angle: last };
  });
}

const same = (a: VisualState, b: VisualState) =>
  a.dx === b.dx &&
  a.dy === b.dy &&
  a.scale === b.scale &&
  a.pop === b.pop &&
  a.rotate === b.rotate &&
  a.opacity === b.opacity &&
  a.dim === b.dim &&
  a.glow === b.glow &&
  a.glowColor === b.glowColor &&
  a.fill === b.fill &&
  a.stroke === b.stroke;

export class SlideAnimator {
  readonly steps: Step[];
  readonly runs: Run[];
  private readonly seq: States<El>[];
  private readonly elements: El[];
  private readonly flags = new Map<El, Flags>();
  private readonly info = new Map<El, Info>();
  private readonly anims = new Map<Element, Animation[]>();
  private token = 0;
  private pending: Animation[] = [];
  private readonly paths = new Map<string, (Point & { angle: number })[] | null>();
  /** Running loops by step index. */
  private loops = new Map<number, Animation[]>();
  /** Number of steps currently applied. */
  position = 0;

  constructor(readonly section: Element) {
    this.steps = readSteps(section);
    this.runs = runsOf(this.steps);
    const resolver: Resolver<El> = {
      target: (id) =>
        (Array.from(section.querySelectorAll('[id]')).find((e) => e.id === id) as El) ?? null,
      children: (el) => graphicChildren(el),
      siblings: (el) => (el.parentElement ? graphicChildren(el.parentElement) : []),
      pathDelta: (step, el, from) => this.pathSamples(step, el, from).at(-1)!,
    };
    this.seq = sequence(this.steps, resolver);
    const all = new Set<El>();
    for (const states of this.seq) for (const el of states.keys()) all.add(el);
    this.elements = [...all];
    for (const el of this.elements)
      this.noteFlags(
        el,
        this.seq.map((states) => get(states, el)),
      );
  }

  /** Remember which properties the element's animations touch (union over `states`). */
  private noteFlags(el: El, states: VisualState[]) {
    const f = this.flags.get(el) ?? { transform: false, opacity: false, color: false, glow: false };
    for (const s of states) {
      if (s.dx || s.dy || s.scale !== 1 || s.pop !== 1 || s.rotate) f.transform = true;
      if (s.opacity !== 1 || s.dim) f.opacity = true;
      if (s.fill !== null || s.stroke !== null) f.color = true;
      if (s.glow) f.glow = true;
    }
    const layer = readLayer(el);
    if (layer.dx || layer.dy || layer.scale !== 1 || layer.rotate) f.transform = true;
    if (layer.opacity !== 1) f.opacity = true;
    if (layer.fill !== null || layer.stroke !== null) f.color = true;
    this.flags.set(el, f);
  }

  private find(id: string): Element | null {
    return Array.from(this.section.querySelectorAll('[id]')).find((e) => e.id === id) ?? null;
  }

  /**
   * Cumulative changes along a path step for `el` starting in state `from` (first = start of the
   * motion): relative = the path's shape from where the element is; snap = its centre on the path.
   */
  private pathSamples(step: Step, el: El, from: VisualState): PathDelta[] {
    const svg = el.ownerSVGElement;
    let pts = this.paths.get(step.path ?? '');
    if (pts === undefined) {
      const path = step.path ? this.find(step.path) : null;
      pts = null;
      if (svg && path && 'getTotalLength' in path) {
        try {
          pts = samplePath(path as SVGGeometryElement, svg);
        } catch {
          pts = null;
        }
      }
      this.paths.set(step.path ?? '', pts);
    }
    if (!pts || pts.length < 2) return [{ dx: 0, dy: 0, rotate: 0 }];
    const p0 = pts[0]!;
    let ox = -p0.x;
    let oy = -p0.y;
    if (step.snap) {
      // The element's centre in root units, where it currently is (layer + earlier steps).
      const info = this.measure(el);
      const centre = applyToPoint(invert(info.toParent), info.center);
      ox = -(centre.x + info.layer.dx + from.dx);
      oy = -(centre.y + info.layer.dy + from.dy);
    }
    const a0 = p0.angle;
    return pts.map((p) => ({
      dx: p.x + ox,
      dy: p.y + oy,
      rotate: step.orient ? p.angle - a0 : 0,
    }));
  }

  /** Index of the run whose first step has this id. */
  runIndex(stepId: string): number {
    return this.runs.findIndex((r) => r.steps[0]!.id === stepId);
  }

  private measure(el: El): Info {
    let info = this.info.get(el);
    if (!info) {
      info = measureElement(el);
      this.info.set(el, info);
    }
    return info;
  }

  private glowOf(el: El, color: string): Info['glow'] {
    const info = this.measure(el);
    if (info.glow) {
      info.glow.flood.setAttribute('flood-color', color);
      return info.glow;
    }
    const svg = el.ownerSVGElement;
    if (!svg) return undefined;
    const doc = el.ownerDocument;
    let size = 20;
    try {
      const b = el.getBBox();
      size = Math.max(2, Math.hypot(b.width, b.height) * 0.025);
    } catch {
      // keep the default
    }
    // Unique in the document: print view has copies of the same slide (same element ids), and
    // url(#…) resolves to the first element with an id.
    const n = (doc.querySelectorAll('filter[data-ss-glow]').length + 1).toString();
    const filter = doc.createElementNS(SVG_NS, 'filter') as SVGFilterElement;
    filter.setAttribute('id', `${el.id || 'ss'}-ss-glow-${n}`);
    filter.setAttribute('data-ss-glow', '');
    for (const [k, v] of Object.entries({ x: '-50%', y: '-50%', width: '200%', height: '200%' })) {
      filter.setAttribute(k, v);
    }
    const prim = (name: string, attrs: Record<string, string>) => {
      const p = doc.createElementNS(SVG_NS, name);
      for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, v);
      filter.append(p);
      return p;
    };
    prim('feMorphology', {
      in: 'SourceAlpha',
      operator: 'dilate',
      radius: String(size / 3),
      result: 'd',
    });
    prim('feGaussianBlur', { in: 'd', stdDeviation: String(size), result: 'b' });
    const flood = prim('feFlood', { 'flood-color': color, 'flood-opacity': '0' });
    prim('feComposite', { in2: 'b', operator: 'in', result: 'g' });
    const merge = doc.createElementNS(SVG_NS, 'feMerge');
    for (const input of ['g', 'SourceGraphic']) {
      const node = doc.createElementNS(SVG_NS, 'feMergeNode');
      node.setAttribute('in', input);
      merge.append(node);
    }
    filter.append(merge);
    svg.append(filter);
    const previous = el.getAttribute('filter');
    el.setAttribute('filter', `url(#${filter.id})`);
    info.glow = { filter, flood, previous };
    return info.glow;
  }

  /** Keyframe for state `s` (a step state; `composed`: already includes the layer state). */
  private frame(el: El, s: VisualState, composed = false): Keyframe {
    const f = this.flags.get(el)!;
    const info = this.measure(el);
    const c = composed ? s : compose(info.layer, s);
    const k: Keyframe = {};
    if (f.transform) k.transform = toCss(transformFor(info, c));
    if (f.opacity) k.opacity = String(info.opacity * c.opacity * (c.dim ? DIM : 1));
    return k;
  }

  /**
   * Animations through `states` (two or more, evenly spaced) for one element, all with the same
   * timing. `composed`: the states already include the layer state (morphs).
   */
  private animate(
    el: El,
    states: VisualState[],
    timing: KeyframeAnimationOptions,
    composed = false,
  ): Animation[] {
    const f = this.flags.get(el)!;
    const info = this.measure(el);
    const out: Animation[] = [];
    const frames = states.map((s) => this.frame(el, s, composed));
    if (Object.keys(frames[0]!).length) out.push(el.animate(frames, timing));
    const a = composed ? states[0]! : compose(info.layer, states[0]!);
    const b = composed ? states.at(-1)! : compose(info.layer, states.at(-1)!);
    if (f.color) {
      for (const shape of this.measure(el).shapes) {
        const kf = (s: VisualState): Keyframe => {
          const k: Keyframe = {};
          if (shape.el.getAttribute('data-ss-head') === 'fill') {
            // Arrowheads of shapes are filled with the stroke colour.
            k.fill = s.stroke ?? shape.fill;
            return k;
          }
          if (shape.fill !== 'none') k.fill = s.fill ?? shape.fill;
          if (shape.stroke !== 'none') k.stroke = s.stroke ?? shape.stroke;
          return k;
        };
        if (Object.keys(kf(b)).length) {
          out.push(shape.el.animate([kf(a), kf(b)], { ...timing, easing: timing.easing }));
        }
      }
    }
    if (f.glow) {
      const glow = this.glowOf(el, b.glow ? b.glowColor : a.glowColor);
      if (glow) {
        out.push(glow.flood.animate([{ floodOpacity: a.glow }, { floodOpacity: b.glow }], timing));
      }
    }
    for (const anim of out)
      this.track(anim.effect instanceof KeyframeEffect ? anim.effect.target! : el, anim);
    return out;
  }

  private track(el: Element, anim: Animation) {
    const list = this.anims.get(el) ?? [];
    list.push(anim);
    this.anims.set(el, list);
  }

  private cancelAll() {
    for (const list of this.anims.values()) for (const a of list) a.cancel();
    this.anims.clear();
    this.pending = [];
  }

  /** Show the states after `k` steps instantly. */
  set(k: number): void {
    this.token++;
    this.cancelAll();
    const states = this.seq[Math.max(0, Math.min(k, this.seq.length - 1))]!;
    for (const el of this.elements) {
      const s = get(states, el);
      this.animate(el, [s, s], { duration: 0, fill: 'forwards' });
    }
    this.position = k;
    this.syncLoops(k);
  }

  /**
   * Show the states after `k` steps as plain inline styles (no animations, no loops), e.g. for
   * printing: browsers don't reliably print animated values.
   */
  bake(k: number): void {
    this.set(k);
    this.stopLoops();
    for (const list of this.anims.values()) {
      for (const a of list) {
        try {
          a.commitStyles();
        } catch {
          // not rendered (display: none): nothing to show anyway
        }
      }
    }
    this.cancelAll();
  }

  // ---- loops ----

  private loopStepIndexes(): number[] {
    return this.steps.map((s, i) => (s.type === 'loop' ? i : -1)).filter((i) => i >= 0);
  }

  /** Create the loop animations of step `i` (delay = start within its run). */
  private startLoop(i: number, delay: number, stagger: number): Animation[] {
    const step = this.steps[i]!;
    const els = this.elementsOfStep(step);
    const period = step.period ?? 1200;
    const strength =
      step.strength ??
      { pulse: 0.15, wiggle: 8, blink: 0.8, float: 10, spin: 1 }[step.loop ?? 'pulse'];
    const states = this.seq[Math.min(i + 1, this.seq.length - 1)]!;
    const out: Animation[] = [];
    els.forEach((el, j) => {
      const info = this.measure(el);
      // The pivot is where the content is shown at this point: e.g. after a "one by one" path
      // step the cells of a group have moved, while the group itself hasn't.
      const box = this.displayedBox(el, states);
      const c = box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : info.localCenter;
      const around = (t: string) =>
        `translate(${c.x}px, ${c.y}px) ${t} translate(${-c.x}px, ${-c.y}px)`;
      const timing: KeyframeAnimationOptions = {
        duration: period,
        delay: delay + j * stagger,
        iterations: step.repeat ?? Infinity,
        easing: step.loop === 'spin' ? 'linear' : 'ease-in-out',
        composite: 'add',
        fill: 'none',
      };
      let frames: Keyframe[];
      switch (step.loop) {
        case 'wiggle':
          frames = [0, strength, 0, -strength, 0].map((a) => ({
            transform: around(`rotate(${a}deg)`),
          }));
          break;
        case 'spin':
          frames = [0, 360 * strength].map((a) => ({ transform: around(`rotate(${a}deg)`) }));
          break;
        case 'float': {
          const d = strength * info.rootToLocal;
          frames = [0, -d, 0].map((y) => ({ transform: `translate(0px, ${y}px)` }));
          break;
        }
        case 'blink': {
          const s = compose(info.layer, get(states, el));
          const o = info.opacity * s.opacity * (s.dim ? DIM : 1);
          const low = o * Math.max(0, 1 - strength);
          frames = [{ opacity: o }, { opacity: low }, { opacity: o }];
          timing.composite = 'replace';
          break;
        }
        default:
          frames = [1, 1 + strength, 1].map((k) => ({ transform: around(`scale(${k})`) }));
      }
      out.push(el.animate(frames, timing));
    });
    return out;
  }

  /**
   * The bounding box of an element's content in its own user space as shown in `states`: the
   * children's step and layer transforms applied (recursively; shapes use their own bbox).
   */
  private displayedBox(el: El, states: States<El>): Box | null {
    const kids = el.matches(SHAPES) ? [] : graphicChildren(el);
    if (!kids.length) {
      try {
        const b = el.getBBox();
        return { x: b.x, y: b.y, width: b.width, height: b.height };
      } catch {
        return null;
      }
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const child of kids) {
      const b = this.displayedBox(child, states);
      if (!b) continue;
      const info = this.measure(child);
      const m = transformFor(info, compose(info.layer, get(states, child)));
      for (const [x, y] of [
        [b.x, b.y],
        [b.x + b.width, b.y],
        [b.x, b.y + b.height],
        [b.x + b.width, b.y + b.height],
      ] as const) {
        const p = applyToPoint(m, { x, y });
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
    }
    return minX <= maxX ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null;
  }

  /** Loops of steps before `k` run (re-created on top, same phase); later ones stop. */
  private syncLoops(k: number) {
    for (const i of this.loopStepIndexes()) {
      const running = this.loops.get(i);
      if (i >= k) {
        running?.forEach((a) => a.cancel());
        this.loops.delete(i);
        continue;
      }
      const times = running?.map((a) => a.currentTime);
      running?.forEach((a) => a.cancel());
      const step = this.steps[i]!;
      const created = this.startLoop(i, 0, step.each ? (step.stagger ?? 0) : 0);
      created.forEach((a, j) => {
        const t = times?.[j];
        if (typeof t === 'number') a.currentTime = t;
        else a.currentTime = 0;
      });
      this.loops.set(i, created);
    }
  }

  private stopLoops() {
    for (const list of this.loops.values()) list.forEach((a) => a.cancel());
    this.loops.clear();
  }

  /** Finish whatever is playing (jump to its end state). */
  settle(): void {
    if (this.pending.length) this.set(this.position);
  }

  private play(run: Run, reverse: boolean): Promise<void> {
    const startK = run.start;
    const endK = run.start + run.steps.length;
    const counts = run.steps.map((step) => Math.max(1, this.elementsOfStep(step).length));
    const timings = runTimings(run, (step) => counts[run.steps.indexOf(step)]!);
    // Underneath: holds of the state before the run.
    this.set(startK);
    const token = this.token;
    const created: Animation[] = [];
    const newLoops: [number, number, number][] = [];
    run.steps.forEach((step, i) => {
      const before = this.seq[startK + i]!;
      const after = this.seq[startK + i + 1]!;
      const t = timings[i]!;
      const order = this.elementsOfStep(step);
      if (step.type === 'loop') {
        if (!reverse) newLoops.push([startK + i, t.start, t.stagger]);
        return;
      }
      const changed = this.elements.filter((el) => !same(get(before, el), get(after, el)));
      for (const el of changed) {
        const j = Math.max(0, order.indexOf(el));
        const from = get(before, el);
        const states =
          step.type === 'path' && order.includes(el)
            ? this.pathSamples(step, el, from).map((d) => ({
                ...from,
                dx: from.dx + d.dx,
                dy: from.dy + d.dy,
                rotate: from.rotate + d.rotate,
              }))
            : [from, get(after, el)];
        created.push(
          ...this.animate(el, states, {
            duration: t.duration,
            delay: t.start + j * t.stagger,
            easing: t.easing,
            fill: 'forwards',
          }),
        );
      }
    });
    if (reverse) {
      for (const a of created) {
        a.finish();
        a.reverse();
      }
    }
    // Loops: the running ones go back on top of the run's animations; the run's own ones start.
    this.syncLoops(startK);
    for (const [i, delay, stagger] of newLoops)
      this.loops.set(i, this.startLoop(i, delay, stagger));
    this.pending = created;
    this.position = reverse ? startK : endK;
    return Promise.all(created.map((a) => a.finished.catch(() => undefined))).then(() => {
      if (token === this.token) this.set(this.position);
    });
  }

  private elementsOfStep(step: Step): El[] {
    const t = Array.from(this.section.querySelectorAll('[id]')).find(
      (e) => e.id === step.target,
    ) as El | undefined;
    if (!t) return [];
    return step.each ? graphicChildren(t) : [t];
  }

  /** Play run `i` forward (from the state before it). */
  playRun(i: number): Promise<void> {
    const run = this.runs[i];
    return run ? this.play(run, false) : Promise.resolve();
  }

  /** Play run `i` backwards (to the state before it). */
  reverseRun(i: number): Promise<void> {
    const run = this.runs[i];
    return run ? this.play(run, true) : Promise.resolve();
  }

  /** Steps applied after the given runs (by index), assuming runs play in order. */
  positionAfter(runIndex: number): number {
    const run = this.runs[runIndex];
    return run ? run.start + run.steps.length : 0;
  }

  /** Remove every animation and everything added to the DOM (back to the authored markup). */
  reset(): void {
    this.token++;
    this.cancelAll();
    this.stopLoops();
    for (const info of this.info.values()) {
      if (info.glow) {
        info.glow.filter.remove();
        const el = [...this.info.entries()].find(([, i]) => i === info)?.[0];
        if (el) {
          if (info.glow.previous === null) el.removeAttribute('filter');
          else el.setAttribute('filter', info.glow.previous);
        }
      }
    }
    this.info.clear();
    this.position = 0;
  }

  // ---- cross-slide ----

  private svgElements(): El[] {
    return Array.from(this.section.querySelectorAll('svg[data-ss-svg] [id]')).filter(
      (e) => e.closest('section') === this.section && !NON_GRAPHIC.has(e.localName),
    ) as El[];
  }

  /** Composed state (layer + steps) of an element at the current position. */
  displayedState(el: El): VisualState {
    const states = this.seq[Math.max(0, Math.min(this.position, this.seq.length - 1))]!;
    return compose(readLayer(el), get(states, el));
  }

  /** States of the slide's SVG elements that differ from their original markup, by id. */
  displayed(): Map<string, VisualState> {
    const out = new Map<string, VisualState>();
    for (const el of this.svgElements()) {
      const s = this.displayedState(el);
      if (!same(s, INITIAL)) out.set(el.id, s);
    }
    return out;
  }

  /** Ids of the slide's SVG elements (to know which ones a previous slide shares). */
  ids(): Set<string> {
    return new Set(this.svgElements().map((e) => e.id));
  }

  /**
   * Morph shared elements from the previous slide's displayed states (`from`, by id; ids in
   * `shared` but missing in `from` were in their original state) to this slide's current state.
   */
  morphFrom(
    from: Map<string, VisualState>,
    shared: Set<string>,
    timing: { duration: number; delay: number; easing: string },
  ): Promise<void> {
    const token = this.token;
    const created: Animation[] = [];
    for (const el of this.svgElements()) {
      if (!shared.has(el.id)) continue;
      const a = from.get(el.id) ?? { ...INITIAL };
      const b = this.displayedState(el);
      if (same(a, b)) continue;
      this.noteFlags(el, [a, b]);
      created.push(...this.animate(el, [a, b], { ...timing, fill: 'backwards' }, true));
    }
    this.pending.push(...created);
    return Promise.all(created.map((x) => x.finished.catch(() => undefined))).then(() => {
      created.forEach((x) => x.cancel());
      if (token === this.token) this.pending = this.pending.filter((x) => !created.includes(x));
    });
  }

  /** The layer state each element shows at the end of all steps (for "Duplicate with end state"). */
  endLayers(): Map<string, LayerState> {
    const last = this.seq.at(-1)!;
    const out = new Map<string, LayerState>();
    for (const el of this.svgElements()) {
      const layer = toLayer(compose(readLayer(el), get(last, el)));
      if (!isLayerIdentity(layer) || !isLayerIdentity(readLayer(el))) out.set(el.id, layer);
    }
    return out;
  }

  /** The initial state (no step applied) as a plain object, for tests. */
  static initial(): VisualState {
    return { ...INITIAL };
  }
}
