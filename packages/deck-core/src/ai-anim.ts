/**
 * AI-proposed SVG animations (Phase 6): the summary of an inline SVG sent to Claude, the JSON
 * schema of the answer, and validation/application of the proposed steps. The AI works with the
 * SVG's original ids; slidesmith maps them to the prefixed ids of this copy.
 */
import {
  ANIM_TRIGGERS,
  ANIM_TYPES,
  APPEAR_EFFECTS,
  EASINGS,
  HIGHLIGHT_STYLES,
  LOOP_EFFECTS,
  validateStep,
  type AnimStep,
} from './anim-schema';
import { parsePath } from './path-data';
import { addAnimStep, listAnimSteps, removeAnimStep } from './svg-anim-model';
import { addMotionPath, pruneMotionPaths } from './svg-layers';
import { originalSvgId, svgLayerTree, SVG_PREFIX_ATTR, type SvgLayer } from './svg-import';

/** Measurements from the preview (root SVG units). */
export interface SvgMeasure {
  bbox(el: Element): [number, number, number, number] | null;
  /** Points along a path (e.g. 12 samples). */
  samples(path: Element): [number, number][] | null;
}

export interface AiSvgSummary {
  viewBox: string;
  groups: { id: string; parent: string | null; children: number; bbox: number[] | null }[];
  paths: { id: string; drawn: boolean; points: number[][] }[];
  /** Current steps for this SVG (original ids, no step ids), in play order. */
  steps: Omit<AnimStep, 'id'>[];
}

function withoutId(step: AnimStep): Omit<AnimStep, 'id'> {
  const copy: Partial<AnimStep> = { ...step };
  delete copy.id;
  return copy as Omit<AnimStep, 'id'>;
}

const round = (n: number) => Math.round(n * 10) / 10;
const MAX_GROUPS = 200;

function inSvg(svg: Element, id: string): Element | null {
  return Array.from(svg.querySelectorAll('[id]')).find((el) => el.id === id) ?? null;
}

/** What the AI gets to know about `svg` (an inline SVG on `section`). */
export function svgSummaryForAi(section: Element, svg: Element, measure: SvgMeasure): AiSvgSummary {
  const groups: AiSvgSummary['groups'] = [];
  const walk = (layer: SvgLayer, parent: string | null) => {
    for (const g of layer.groups) {
      if (groups.length >= MAX_GROUPS) return;
      const box = measure.bbox(g.element);
      groups.push({
        id: g.name,
        parent,
        children: g.children.length,
        bbox: box ? box.map(round) : null,
      });
      walk(g, g.name);
    }
  };
  walk(svgLayerTree(svg), null);
  const paths: AiSvgSummary['paths'] = [];
  for (const el of Array.from(
    svg.querySelectorAll(
      'path[id], line[id], polyline[id], polygon[id], circle[id], ellipse[id], rect[id]',
    ),
  )) {
    if (/--\d+$/.test(el.id) || paths.length >= 50) continue;
    const pts = measure.samples(el);
    if (!pts) continue;
    paths.push({
      id: originalSvgId(svg, el.id),
      drawn: el.hasAttribute('data-ss-motion-path'),
      points: pts.map(([x, y]) => [round(x), round(y)]),
    });
  }
  const steps = listAnimSteps(section)
    .map((it) => it.step)
    .filter((s) => inSvg(svg, s.target))
    .map((s) =>
      withoutId({
        ...s,
        target: originalSvgId(svg, s.target),
        ...(s.path ? { path: originalSvgId(svg, s.path) } : {}),
      }),
    );
  return { viewBox: svg.getAttribute('viewBox') ?? '', groups, paths, steps };
}

const num = { type: 'number' };
/** JSON schema of the AI's answer (structured output). */
export const AI_ANIM_SCHEMA = {
  type: 'object',
  properties: {
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          target: { type: 'string' },
          trigger: { type: 'string', enum: [...ANIM_TRIGGERS] },
          type: { type: 'string', enum: [...ANIM_TYPES] },
          each: { type: 'boolean' },
          stagger: num,
          duration: num,
          delay: num,
          easing: { type: 'string', enum: [...EASINGS] },
          effect: { type: 'string', enum: [...APPEAR_EFFECTS] },
          style: { type: 'string', enum: [...HIGHLIGHT_STYLES] },
          color: { type: 'string' },
          by: { type: 'array', items: num },
          to: num,
          fill: { type: 'string' },
          stroke: { type: 'string' },
          path: { type: 'string' },
          snap: { type: 'boolean' },
          orient: { type: 'boolean' },
          loop: { type: 'string', enum: [...LOOP_EFFECTS] },
          period: num,
          strength: num,
          repeat: { type: 'integer' },
        },
        required: ['target', 'trigger', 'type'],
        additionalProperties: false,
      },
    },
    paths: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, d: { type: 'string' } },
        required: ['name', 'd'],
        additionalProperties: false,
      },
    },
    note: { type: 'string' },
  },
  required: ['steps', 'paths'],
  additionalProperties: false,
} as const;

export interface AiAnimation {
  /** Steps with prefixed ids; `path` may name a new path as `new:<name>`. */
  steps: Omit<AnimStep, 'id'>[];
  paths: { name: string; d: string }[];
  note: string;
}

export type AiAnimResult = { ok: true; value: AiAnimation } | { ok: false; reason: string };

const NEW_PATH = 'new:';

/** Check the AI's answer against `svg`: ids exist, steps valid, path data plain M/L/C/Q/Z. */
export function validateAiAnimation(raw: unknown, svg: Element): AiAnimResult {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: 'The answer is not an object.' };
  const r = raw as { steps?: unknown; paths?: unknown; note?: unknown };
  if (!Array.isArray(r.steps)) return { ok: false, reason: 'The answer has no steps.' };
  const prefix = svg.getAttribute(SVG_PREFIX_ATTR) ?? '';
  const paths: AiAnimation['paths'] = [];
  for (const p of Array.isArray(r.paths) ? r.paths : []) {
    const { name, d } = (p ?? {}) as { name?: unknown; d?: unknown };
    if (typeof name !== 'string' || typeof d !== 'string' || !/^[\w-]{1,40}$/.test(name)) {
      return { ok: false, reason: 'A proposed path has no valid name.' };
    }
    if (!/^[\sMmLlCcQqZz\d.,eE+-]+$/.test(d) || !parsePath(normaliseQ(d))) {
      return { ok: false, reason: `Path "${name}" has unsupported path data.` };
    }
    paths.push({ name, d: normaliseQ(d) });
  }
  const resolve = (id: string): string | null => {
    if (paths.some((p) => p.name === id)) return `${NEW_PATH}${id}`;
    const full = `${prefix}-${id}`;
    if (inSvg(svg, full)) return full;
    return inSvg(svg, id) ? id : null;
  };
  const steps: AiAnimation['steps'] = [];
  for (const [i, s] of (r.steps as unknown[]).entries()) {
    const step: Record<string, unknown> = { ...(s as Record<string, unknown>), id: 'x1' };
    const target = typeof step.target === 'string' ? resolve(step.target) : null;
    if (!target || target.startsWith(NEW_PATH)) {
      return { ok: false, reason: `Step ${i + 1}: there is no group "${String(step.target)}".` };
    }
    step.target = target;
    if (typeof step.path === 'string') {
      const path = resolve(step.path);
      if (!path) return { ok: false, reason: `Step ${i + 1}: there is no path "${step.path}".` };
      step.path = path.startsWith(NEW_PATH) ? `ssnew-${path.slice(NEW_PATH.length)}` : path;
    }
    const checked = validateStep(step, `Step ${i + 1}`);
    if (!checked.ok) return { ok: false, reason: checked.errors.join('; ') };
    const clean = withoutId(checked.value);
    if (clean.path?.startsWith('ssnew-')) clean.path = `${NEW_PATH}${clean.path.slice(6)}`;
    steps.push(clean);
  }
  return {
    ok: true,
    value: { steps, paths, note: typeof r.note === 'string' ? r.note.slice(0, 500) : '' },
  };
}

/** Quadratic segments → cubic (slidesmith path data is M/L/C/Z only). Absolute coordinates. */
function normaliseQ(d: string): string {
  if (!/[Qq]/.test(d)) return d;
  const tokens = d.match(/[MLCQZmlcqz]|-?\d*\.?\d+(?:e[+-]?\d+)?/gi) ?? [];
  const out: string[] = [];
  let cmd = '';
  let x = 0;
  let y = 0;
  let i = 0;
  const n = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[a-z]/i.test(tokens[i]!)) cmd = tokens[i++]!;
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    switch (cmd.toUpperCase()) {
      case 'M':
      case 'L': {
        x = ox + n();
        y = oy + n();
        out.push(`${cmd.toUpperCase()} ${x} ${y}`);
        if (cmd.toUpperCase() === 'M') cmd = rel ? 'l' : 'L';
        break;
      }
      case 'C': {
        const p = [ox + n(), oy + n(), ox + n(), oy + n(), ox + n(), oy + n()];
        [x, y] = [p[4]!, p[5]!];
        out.push(`C ${p.join(' ')}`);
        break;
      }
      case 'Q': {
        const [qx, qy, ex, ey] = [ox + n(), oy + n(), ox + n(), oy + n()];
        const c1 = [x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y)];
        const c2 = [ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey)];
        out.push(`C ${c1.map(round).join(' ')} ${c2.map(round).join(' ')} ${ex} ${ey}`);
        [x, y] = [ex, ey];
        break;
      }
      case 'Z':
        out.push('Z');
        break;
      default:
        i++;
    }
  }
  return out.join(' ');
}

/**
 * Replace the animation steps of `svg` on `section` with the proposal: new paths are added as
 * drawn motion paths, then every step is appended in order (lone click fades become native).
 */
export function applyAiAnimation(section: Element, svg: Element, anim: AiAnimation): void {
  for (const it of listAnimSteps(section)) {
    if (inSvg(svg, it.step.target)) removeAnimStep(section, it.step.id);
  }
  const ids = new Map<string, string>();
  for (const p of anim.paths) {
    if (anim.steps.some((s) => s.path === `${NEW_PATH}${p.name}`))
      ids.set(p.name, addMotionPath(svg, p.d));
  }
  for (const step of anim.steps) {
    const path = step.path?.startsWith(NEW_PATH)
      ? ids.get(step.path.slice(NEW_PATH.length))
      : step.path;
    addAnimStep(section, { ...step, ...(path ? { path } : {}) });
  }
  pruneMotionPaths(section);
}
