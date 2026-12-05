/**
 * The `ss-anim` animation format: one `<script type="application/json" class="ss-anim">` block per
 * slide holding `{"version": 1, "steps": [...]}`, an ordered list of self-contained steps.
 *
 * Play order: steps are grouped into *runs*. A run starts with a `click` or `entry` step and
 * includes the `with-previous` / `after-previous` steps that follow it. A click run is started by
 * its hidden placeholder fragment (`<span class="fragment" data-svg-step="<id>">`); the click order
 * lives on the placeholders' `data-fragment-index` (shared with text fragments), and slidesmith
 * keeps the JSON order in play order.
 *
 * No dependencies: used by deck-core, the editor, the runtime (svg-anim) and to validate AI output.
 */

export const ANIM_TYPES = [
  'appear',
  'disappear',
  'highlight',
  'move',
  'scale',
  'rotate',
  'color',
  'opacity',
  'path',
  'loop',
] as const;
export type AnimType = (typeof ANIM_TYPES)[number];

export const ANIM_TRIGGERS = ['click', 'with-previous', 'after-previous', 'entry'] as const;
export type AnimTrigger = (typeof ANIM_TRIGGERS)[number];

export const APPEAR_EFFECTS = ['fade', 'zoom'] as const;
export const HIGHLIGHT_STYLES = ['glow', 'dim-others'] as const;
export const EASINGS = ['ease', 'ease-in', 'ease-out', 'ease-in-out', 'linear'] as const;
export const LOOP_EFFECTS = ['pulse', 'wiggle', 'blink', 'float', 'spin'] as const;
export type LoopEffect = (typeof LOOP_EFFECTS)[number];
/** Default loop period (one cycle) in ms, and the default strength per effect. */
export const DEFAULT_LOOP_PERIOD_MS = 1200;
export const DEFAULT_LOOP_STRENGTH: Record<LoopEffect, number> = {
  pulse: 0.15, // scale +15%
  wiggle: 8, // ±8°
  blink: 0.8, // opacity down by 80%
  float: 10, // ±10 root units
  spin: 1, // turns per cycle
};

export interface AnimStep {
  id: string;
  /** Id of the animated element (inside an inline SVG of the same slide). */
  target: string;
  trigger: AnimTrigger;
  type: AnimType;
  /** Animate the target's child elements one after another instead of the target itself. */
  each?: boolean;
  /** Delay between the children with `each` (ms). */
  stagger?: number;
  /** ms. Omitted: the runtime default (600 ms). */
  duration?: number;
  /** ms before the step starts. */
  delay?: number;
  easing?: string;
  /** appear / disappear */
  effect?: (typeof APPEAR_EFFECTS)[number];
  /** highlight */
  style?: (typeof HIGHLIGHT_STYLES)[number];
  /** highlight: glow colour */
  color?: string;
  /** move: offset in the root SVG's user units (viewBox units). */
  by?: [number, number];
  /** scale: factor (1 = original); rotate: degrees (0 = original); opacity: 0…1. */
  to?: number;
  /** color: fill and/or stroke colour of every shape in the target. */
  fill?: string;
  stroke?: string;
  /** path: id of the path (an SVGGeometryElement in the same SVG) to follow. */
  path?: string;
  /** path: put the element's centre on the path (default: follow its shape from where it is). */
  snap?: boolean;
  /** path: turn with the path's direction. */
  orient?: boolean;
  /** loop: the repeating effect. */
  loop?: LoopEffect;
  /** loop: one cycle in ms. */
  period?: number;
  /** loop: amount (see {@link DEFAULT_LOOP_STRENGTH}). */
  strength?: number;
  /** loop: number of cycles (omitted: until the slide is left). */
  repeat?: number;
}

export interface AnimData {
  version: 1;
  steps: AnimStep[];
}

export const DEFAULT_DURATION_MS = 600;
export const MAX_DURATION_MS = 60_000;

const ID = /^[A-Za-z][\w.:-]{0,127}$/;
const EASING =
  /^(?:ease|ease-in|ease-out|ease-in-out|linear|cubic-bezier\(\s*-?[\d.]+\s*(?:,\s*-?[\d.]+\s*){3}\))$/;
/** Hex, rgb()/rgba()/hsl()/hsla() with plain numbers, or a colour keyword. Never url(). */
const COLOR =
  /^(?:#[0-9a-fA-F]{3,8}|(?:rgb|rgba|hsl|hsla)\(\s*[\d.]+%?(?:\s*[,/\s]\s*[\d.]+%?){2,3}\s*\)|[a-zA-Z]{3,20})$/;

export function isValidColor(value: string): boolean {
  return COLOR.test(value.trim()) && !/^(?:url|var|expression)$/i.test(value.trim());
}

type Result<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const finite = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

const KNOWN_KEYS = new Set([
  'id',
  'target',
  'trigger',
  'type',
  'each',
  'stagger',
  'duration',
  'delay',
  'easing',
  'effect',
  'style',
  'color',
  'by',
  'to',
  'fill',
  'stroke',
  'path',
  'snap',
  'orient',
  'loop',
  'period',
  'strength',
  'repeat',
]);

/** Validate one step; returns a clean copy (unknown keys dropped) or the problems found. */
export function validateStep(raw: unknown, where = 'step'): Result<AnimStep> {
  const errors: string[] = [];
  if (!isObject(raw)) return { ok: false, errors: [`${where}: not an object`] };
  const err = (msg: string) => errors.push(`${where}: ${msg}`);
  const s = raw;
  if (typeof s.id !== 'string' || !ID.test(s.id)) err('invalid id');
  if (typeof s.target !== 'string' || !ID.test(s.target)) err('invalid target');
  if (!ANIM_TRIGGERS.includes(s.trigger as AnimTrigger)) err('invalid trigger');
  if (!ANIM_TYPES.includes(s.type as AnimType)) err('invalid type');
  if (s.each !== undefined && typeof s.each !== 'boolean') err('each must be true/false');
  if (s.stagger !== undefined && !finite(s.stagger, 0, MAX_DURATION_MS)) err('invalid stagger');
  if (s.duration !== undefined && !finite(s.duration, 0, MAX_DURATION_MS)) err('invalid duration');
  if (s.delay !== undefined && !finite(s.delay, 0, MAX_DURATION_MS)) err('invalid delay');
  if (s.easing !== undefined && (typeof s.easing !== 'string' || !EASING.test(s.easing))) {
    err('invalid easing');
  }
  const type = s.type as AnimType;
  if (type === 'appear' || type === 'disappear') {
    if (s.effect !== undefined && !APPEAR_EFFECTS.includes(s.effect as 'fade'))
      err('invalid effect');
  }
  if (type === 'highlight') {
    if (s.style !== undefined && !HIGHLIGHT_STYLES.includes(s.style as 'glow'))
      err('invalid style');
    if (s.color !== undefined && (typeof s.color !== 'string' || !isValidColor(s.color))) {
      err('invalid color');
    }
  }
  if (type === 'move') {
    const by = s.by;
    if (!Array.isArray(by) || by.length !== 2 || !by.every((n) => finite(n, -1e6, 1e6))) {
      err('move needs by: [dx, dy]');
    }
  }
  if (type === 'scale' && !finite(s.to, 0, 100)) err('scale needs to: factor (0–100)');
  if (type === 'rotate' && !finite(s.to, -36000, 36000)) err('rotate needs to: degrees');
  if (type === 'opacity' && !finite(s.to, 0, 1)) err('opacity needs to: 0–1');
  if (type === 'color') {
    for (const key of ['fill', 'stroke'] as const) {
      const v = s[key];
      if (v !== undefined && (typeof v !== 'string' || !isValidColor(v))) err(`invalid ${key}`);
    }
    if (s.fill === undefined && s.stroke === undefined) err('color needs fill and/or stroke');
  }
  if (type === 'path') {
    if (typeof s.path !== 'string' || !ID.test(s.path)) err('path needs path: id of a path');
    for (const key of ['snap', 'orient'] as const) {
      if (s[key] !== undefined && typeof s[key] !== 'boolean') err(`${key} must be true/false`);
    }
  }
  if (type === 'loop') {
    if (!LOOP_EFFECTS.includes(s.loop as LoopEffect)) err('loop needs loop: effect');
    if (s.period !== undefined && !finite(s.period, 50, MAX_DURATION_MS)) err('invalid period');
    if (s.strength !== undefined && !finite(s.strength, -1e4, 1e4)) err('invalid strength');
    if (s.repeat !== undefined && !(Number.isInteger(s.repeat) && finite(s.repeat, 1, 1000))) {
      err('invalid repeat');
    }
  }
  if (errors.length) return { ok: false, errors };
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) if (KNOWN_KEYS.has(k)) clean[k] = v;
  if (clean.by) clean.by = [...(clean.by as number[])];
  return { ok: true, value: clean as unknown as AnimStep };
}

/** Validate a whole animation block (parsed JSON). Step ids must be unique. */
export function validateAnim(raw: unknown): Result<AnimData> {
  if (!isObject(raw)) return { ok: false, errors: ['not an object'] };
  if (raw.version !== 1) return { ok: false, errors: ['unsupported version'] };
  if (!Array.isArray(raw.steps)) return { ok: false, errors: ['steps must be a list'] };
  const errors: string[] = [];
  const steps: AnimStep[] = [];
  const ids = new Set<string>();
  raw.steps.forEach((s, i) => {
    const r = validateStep(s, `step ${i + 1}`);
    if (!r.ok) errors.push(...r.errors);
    else if (ids.has(r.value.id)) errors.push(`step ${i + 1}: duplicate id`);
    else {
      ids.add(r.value.id);
      steps.push(r.value);
    }
  });
  return errors.length ? { ok: false, errors } : { ok: true, value: { version: 1, steps } };
}

export function parseAnimJson(text: string): Result<AnimData> {
  try {
    return validateAnim(JSON.parse(text));
  } catch {
    return { ok: false, errors: ['not valid JSON'] };
  }
}

/** Runs of steps in play order: each starts with a click/entry step (see the module comment). */
export interface AnimRun {
  trigger: 'click' | 'entry';
  steps: AnimStep[];
}

export function runsOf(steps: readonly AnimStep[]): AnimRun[] {
  const runs: AnimRun[] = [];
  for (const step of steps) {
    const last = runs[runs.length - 1];
    if (step.trigger === 'click' || step.trigger === 'entry' || !last) {
      // A follower without a run before it behaves like a click step.
      runs.push({ trigger: step.trigger === 'entry' ? 'entry' : 'click', steps: [step] });
    } else last.steps.push(step);
  }
  return runs;
}

/** A fade in/out on click that reveal.js can play natively (a fragment on the element). */
export function isNativeFade(step: AnimStep, next?: AnimStep): boolean {
  return (
    step.trigger === 'click' &&
    (step.type === 'appear' || step.type === 'disappear') &&
    (step.effect ?? 'fade') === 'fade' &&
    !step.each &&
    step.duration === undefined &&
    !step.delay &&
    step.easing === undefined &&
    // A follower needs the step in the runtime's timeline.
    !(next && (next.trigger === 'with-previous' || next.trigger === 'after-previous'))
  );
}
