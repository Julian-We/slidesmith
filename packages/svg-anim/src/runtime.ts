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
  get,
  runTimings,
  runs as runsOf,
  sequence,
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

interface Info {
  base: Matrix;
  /** Bounding-box centre in the parent's user space. */
  center: Point;
  /** Root SVG user space → parent user space. */
  toParent: Matrix;
  opacity: number;
  shapes: { el: SVGElement; fill: string; stroke: string }[];
  glow?: { filter: SVGFilterElement; flood: SVGElement; previous: string | null };
}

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
    };
    this.seq = sequence(this.steps, resolver);
    const all = new Set<El>();
    for (const states of this.seq) for (const el of states.keys()) all.add(el);
    this.elements = [...all];
    for (const el of this.elements) {
      const f: Flags = { transform: false, opacity: false, color: false, glow: false };
      for (const states of this.seq) {
        const s = get(states, el);
        if (s.dx || s.dy || s.scale !== 1 || s.pop !== 1 || s.rotate) f.transform = true;
        if (s.opacity !== 1 || s.dim) f.opacity = true;
        if (s.fill !== null || s.stroke !== null) f.color = true;
        if (s.glow) f.glow = true;
      }
      this.flags.set(el, f);
    }
  }

  /** Index of the run whose first step has this id. */
  runIndex(stepId: string): number {
    return this.runs.findIndex((r) => r.steps[0]!.id === stepId);
  }

  private measure(el: El): Info {
    let info = this.info.get(el);
    if (info) return info;
    const svg = el.ownerSVGElement;
    let base: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    let center: Point = { x: 0, y: 0 };
    let toParent: Matrix = base;
    try {
      base = baseTransform(el);
      const box = el.getBBox();
      center = applyToPoint(base, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
      if (svg) toParent = multiply(invert(parentCtm(el)), rootToViewport(svg));
    } catch {
      // not rendered: identity
    }
    const cs = el.ownerDocument.defaultView!.getComputedStyle(el);
    const shapes = [
      ...(el.matches(SHAPES) ? [el] : []),
      ...(Array.from(el.querySelectorAll(SHAPES)) as SVGElement[]),
    ].map((s) => {
      const st = el.ownerDocument.defaultView!.getComputedStyle(s);
      return { el: s, fill: st.fill, stroke: st.stroke };
    });
    info = { base, center, toParent, opacity: Number.parseFloat(cs.opacity) || 1, shapes };
    this.info.set(el, info);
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
    const n = (svg.querySelectorAll('filter[data-ss-glow]').length + 1).toString();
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

  private frame(el: El, s: VisualState): Keyframe {
    const f = this.flags.get(el)!;
    const info = this.measure(el);
    const k: Keyframe = {};
    if (f.transform) {
      const d = info.toParent;
      const dx = d.a * s.dx + d.c * s.dy;
      const dy = d.b * s.dx + d.d * s.dy;
      const c = info.center;
      const m = multiply(
        translate(c.x + dx, c.y + dy),
        multiply(rotate(s.rotate), multiply(scale(s.scale * s.pop), translate(-c.x, -c.y))),
      );
      k.transform = toCss(multiply(m, info.base));
    }
    if (f.opacity) k.opacity = String(info.opacity * s.opacity * (s.dim ? DIM : 1));
    return k;
  }

  /** Animations from state `a` to `b` for one element (all with the same timing). */
  private animate(
    el: El,
    a: VisualState,
    b: VisualState,
    timing: KeyframeAnimationOptions,
  ): Animation[] {
    const f = this.flags.get(el)!;
    const out: Animation[] = [];
    const from = this.frame(el, a);
    const to = this.frame(el, b);
    if (Object.keys(to).length) out.push(el.animate([from, to], timing));
    if (f.color) {
      for (const shape of this.measure(el).shapes) {
        const kf = (s: VisualState): Keyframe => {
          const k: Keyframe = {};
          if (shape.fill !== 'none') k.fill = s.fill ?? shape.fill;
          if (shape.stroke !== 'none') k.stroke = s.stroke ?? shape.stroke;
          return k;
        };
        if (Object.keys(kf(b)).length) out.push(shape.el.animate([kf(a), kf(b)], timing));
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
      this.animate(el, s, s, { duration: 0, fill: 'forwards' });
    }
    this.position = k;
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
    run.steps.forEach((step, i) => {
      const before = this.seq[startK + i]!;
      const after = this.seq[startK + i + 1]!;
      const t = timings[i]!;
      const order = this.elementsOfStep(step);
      const changed = this.elements.filter((el) => !same(get(before, el), get(after, el)));
      for (const el of changed) {
        const j = Math.max(0, order.indexOf(el));
        created.push(
          ...this.animate(el, get(before, el), get(after, el), {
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

  /** The initial state (no step applied) as a plain object, for tests. */
  static initial(): VisualState {
    return { ...INITIAL };
  }
}
