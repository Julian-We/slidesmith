/**
 * The state model of the runtime: every animated element has a visual state, and every step
 * turns the states before it into the states after it. Pure functions (elements are opaque keys),
 * so the sequence can be unit-tested without a browser.
 */

/** A step as stored in the deck (see deck-core `anim-schema.ts`); duplicated to stay standalone. */
export interface Step {
  id: string;
  target: string;
  trigger: 'click' | 'with-previous' | 'after-previous' | 'entry';
  type:
    | 'appear'
    | 'disappear'
    | 'highlight'
    | 'move'
    | 'scale'
    | 'rotate'
    | 'color'
    | 'opacity'
    | 'path'
    | 'loop';
  each?: boolean;
  stagger?: number;
  duration?: number;
  delay?: number;
  easing?: string;
  effect?: 'fade' | 'zoom';
  style?: 'glow' | 'dim-others';
  color?: string;
  by?: [number, number];
  to?: number;
  fill?: string;
  stroke?: string;
  path?: string;
  snap?: boolean;
  orient?: boolean;
  loop?: 'pulse' | 'wiggle' | 'blink' | 'float' | 'spin';
  period?: number;
  strength?: number;
  repeat?: number;
}

export const DEFAULT_DURATION = 600;
export const DEFAULT_GLOW = '#ffcc00';
/** Opacity factor of the elements dimmed by a "dim others" highlight. */
export const DIM = 0.25;
/** Scale of a zoomed appear/disappear at its invisible end. */
export const ZOOM_FROM = 0.3;

export interface VisualState {
  /** Offset in root SVG user units. */
  dx: number;
  dy: number;
  scale: number;
  /** Extra scale factor from zoom appear/disappear. */
  pop: number;
  rotate: number;
  opacity: number;
  /** Dimmed by a "dim others" highlight. */
  dim: boolean;
  /** Glow strength 0…1 and its colour. */
  glow: number;
  glowColor: string;
  /** Overridden fill/stroke colour, or null for the original. */
  fill: string | null;
  stroke: string | null;
}

export const INITIAL: Readonly<VisualState> = Object.freeze({
  dx: 0,
  dy: 0,
  scale: 1,
  pop: 1,
  rotate: 0,
  opacity: 1,
  dim: false,
  glow: 0,
  glowColor: DEFAULT_GLOW,
  fill: null,
  stroke: null,
});

export type States<E> = Map<E, VisualState>;

/** How a step's target resolves to elements. */
export interface Resolver<E> {
  /** The target element (null when missing). */
  target(id: string): E | null;
  /** Element children of a group (for `each`). */
  children(el: E): E[];
  /** The other element children of the element's parent (for "dim others"). */
  siblings(el: E): E[];
  /**
   * The change a path step makes to `el` (root units / degrees) when it starts in state `from`
   * (snap: depends on where the element is). Missing: no movement.
   */
  pathDelta?(step: Step, el: E, from: VisualState): PathDelta;
}

export interface PathDelta {
  dx: number;
  dy: number;
  rotate: number;
}

/**
 * Per-slide state of a group, edited on the canvas and stored on that slide's SVG copy
 * (`data-ss-state`); steps animate on top of it. Relative to the group's original markup.
 */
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

/** A step state on top of a layer state, as one visual state relative to the original markup. */
export function compose(layer: LayerState, s: VisualState): VisualState {
  return {
    ...s,
    dx: layer.dx + s.dx,
    dy: layer.dy + s.dy,
    scale: layer.scale * s.scale,
    rotate: layer.rotate + s.rotate,
    opacity: layer.opacity * s.opacity,
    fill: s.fill ?? layer.fill,
    stroke: s.stroke ?? layer.stroke,
  };
}

/** The layer state that shows `s` (a composed state) without any steps (for "end state"). */
export function toLayer(s: VisualState): LayerState {
  return {
    dx: s.dx,
    dy: s.dy,
    scale: s.scale * s.pop,
    rotate: s.rotate,
    opacity: s.opacity * (s.dim ? DIM : 1),
    fill: s.fill,
    stroke: s.stroke,
  };
}

/** The elements a step animates, in stagger order. */
export function elementsOf<E>(step: Step, r: Resolver<E>): E[] {
  const t = r.target(step.target);
  if (!t) return [];
  return step.each ? r.children(t) : [t];
}

export function get<E>(states: States<E>, el: E): VisualState {
  return states.get(el) ?? INITIAL;
}

/** The state of `el` after `step` (from `before`; `path` = the path step's change). */
export function apply(step: Step, before: VisualState, path?: PathDelta): VisualState {
  const s = { ...before };
  switch (step.type) {
    case 'path':
      s.dx += path?.dx ?? 0;
      s.dy += path?.dy ?? 0;
      s.rotate += path?.rotate ?? 0;
      break;
    case 'loop':
      break;
    case 'appear':
      s.opacity = 1;
      s.pop = 1;
      break;
    case 'disappear':
      s.opacity = 0;
      s.pop = step.effect === 'zoom' ? ZOOM_FROM : 1;
      break;
    case 'highlight':
      if ((step.style ?? 'glow') === 'glow') {
        s.glow = 1;
        s.glowColor = step.color ?? DEFAULT_GLOW;
      }
      break;
    case 'move':
      s.dx += step.by?.[0] ?? 0;
      s.dy += step.by?.[1] ?? 0;
      break;
    case 'scale':
      s.scale = step.to ?? 1;
      break;
    case 'rotate':
      s.rotate = step.to ?? 0;
      break;
    case 'opacity':
      s.opacity = step.to ?? 1;
      break;
    case 'color':
      if (step.fill !== undefined) s.fill = step.fill;
      if (step.stroke !== undefined) s.stroke = step.stroke;
      break;
  }
  return s;
}

/**
 * States before the first step: an element whose first appear/disappear step is "appear" starts
 * hidden (zoomed out for the zoom effect).
 */
export function initialStates<E>(steps: readonly Step[], r: Resolver<E>): States<E> {
  const states: States<E> = new Map();
  const seen = new Set<E>();
  for (const step of steps) {
    if (step.type !== 'appear' && step.type !== 'disappear') continue;
    for (const el of elementsOf(step, r)) {
      if (seen.has(el)) continue;
      seen.add(el);
      if (step.type === 'appear') {
        states.set(el, { ...INITIAL, opacity: 0, pop: step.effect === 'zoom' ? ZOOM_FROM : 1 });
      }
    }
  }
  return states;
}

/** One step applied to all states (returns a new map). */
export function next<E>(states: States<E>, step: Step, r: Resolver<E>): States<E> {
  const out: States<E> = new Map(states);
  const els = elementsOf(step, r);
  for (const el of els) {
    const from = get(states, el);
    const path = step.type === 'path' ? r.pathDelta?.(step, el, from) : undefined;
    out.set(el, apply(step, from, path));
  }
  if (step.type === 'highlight' && step.style === 'dim-others') {
    const keep = new Set(els);
    for (const el of els) {
      for (const sib of r.siblings(el)) {
        if (!keep.has(sib)) out.set(sib, { ...get(out, sib), dim: true });
      }
    }
  }
  return out;
}

/** `sequence[k]` = the states after the first `k` steps (`sequence[0]` = initial). */
export function sequence<E>(steps: readonly Step[], r: Resolver<E>): States<E>[] {
  const seq = [initialStates(steps, r)];
  for (const step of steps) seq.push(next(seq[seq.length - 1]!, step, r));
  return seq;
}

export interface Run {
  trigger: 'click' | 'entry';
  /** Index of the run's first step in the step list. */
  start: number;
  steps: Step[];
}

/**
 * Runs: a click/entry step plus the with/after-previous steps that follow it. Consecutive entry
 * runs form one run (they all start when the slide is entered, each step timed from then).
 */
export function runs(steps: readonly Step[]): Run[] {
  const out: Run[] = [];
  steps.forEach((step, i) => {
    const last = out[out.length - 1];
    const joinsEntry = step.trigger === 'entry' && last?.trigger === 'entry';
    if (!joinsEntry && (step.trigger === 'click' || step.trigger === 'entry' || !last)) {
      out.push({ trigger: step.trigger === 'entry' ? 'entry' : 'click', start: i, steps: [step] });
    } else last.steps.push(step);
  });
  return out;
}

export interface Timing {
  /** ms from the start of the run. */
  start: number;
  duration: number;
  /** Delay between elements with `each`. */
  stagger: number;
  easing: string;
}

/** Start times of a run's steps: with-previous starts with the step before, after-previous after it. */
export function runTimings(run: Run, elementCount: (step: Step) => number): Timing[] {
  const out: Timing[] = [];
  let prevStart = 0;
  let prevEnd = 0;
  run.steps.forEach((step, i) => {
    const duration = step.duration ?? DEFAULT_DURATION;
    const stagger = step.each ? (step.stagger ?? 0) : 0;
    const base =
      i === 0 || step.trigger === 'entry' || step.trigger === 'click'
        ? 0
        : step.trigger === 'after-previous'
          ? prevEnd
          : prevStart;
    const start = base + (step.delay ?? 0);
    out.push({ start, duration, stagger, easing: step.easing ?? 'ease-in-out' });
    prevStart = start;
    prevEnd = start + duration + stagger * Math.max(0, elementCount(step) - 1);
  });
  return out;
}

export function runDuration(timings: Timing[], elementCount: (i: number) => number): number {
  return timings.reduce(
    (max, t, i) =>
      Math.max(max, t.start + t.duration + t.stagger * Math.max(0, elementCount(i) - 1)),
    0,
  );
}
