/**
 * Reading and editing a slide's SVG animations.
 *
 * Sources of truth on a slide:
 * - the `<script type="application/json" class="ss-anim">` block (runtime steps, in play order),
 * - one hidden placeholder fragment per click run (`<span class="fragment" data-svg-step="<id>"
 *   hidden>`), whose position in the slide's fragment order is the run's click step,
 * - native reveal fragments (`class="fragment"` / `fragment fade-out`) on elements inside inline
 *   SVGs: click fades without extras, which reveal.js plays itself.
 *
 * The editor works with one list of {@link AnimItem}s in play order and these operations; they
 * keep the JSON order in play order and renumber the slide's fragments like the build order does.
 */
import {
  DEFAULT_DURATION_MS,
  isNativeFade,
  parseAnimJson,
  runsOf,
  type AnimData,
  type AnimStep,
} from './anim-schema';
import { insertChildIndented, lineIndent } from './format';
import { fragmentSteps, getFragmentEffect, setFragmentOrder, type Step } from './fragments';
import { isInlineSvg } from './svg-import';

export const ANIM_SCRIPT_CLASS = 'ss-anim';
export const STEP_ATTR = 'data-svg-step';
const NATIVE_PREFIX = 'native:';

export interface AnimItem {
  step: AnimStep;
  /** The element with a native fade fragment (not in the JSON block), else null. */
  native: Element | null;
  /** The placeholder fragment of a click run's first step, else null. */
  placeholder: Element | null;
}

function ownChildren(section: Element, selector: string): Element[] {
  return Array.from(section.querySelectorAll(selector)).filter(
    (el) => el.closest('section') === section,
  );
}

export function animScript(section: Element): Element | null {
  return (
    Array.from(section.children).find(
      (el) => el.localName === 'script' && el.classList.contains(ANIM_SCRIPT_CLASS),
    ) ?? null
  );
}

/** The slide's runtime steps (empty when there is no block; `error` when it is invalid). */
export function readAnim(section: Element): { data: AnimData; error: string | null } {
  const script = animScript(section);
  if (!script) return { data: { version: 1, steps: [] }, error: null };
  const parsed = parseAnimJson(script.textContent ?? '');
  return parsed.ok
    ? { data: parsed.value, error: null }
    : { data: { version: 1, steps: [] }, error: parsed.errors.join('; ') };
}

function placeholders(section: Element): Element[] {
  return ownChildren(section, `[${STEP_ATTR}]`);
}

/** Native fade fragments on elements (with ids) inside the slide's inline SVGs. */
function nativeFragments(section: Element): Element[] {
  return ownChildren(section, 'svg [id].fragment').filter((el) => {
    const svg = el.closest('svg');
    const effect = getFragmentEffect(el);
    return isInlineSvg(svg) && (effect === 'fade-in' || effect === 'fade-out');
  });
}

function nativeStep(el: Element): AnimStep {
  return {
    id: `${NATIVE_PREFIX}${el.id}`,
    target: el.id,
    trigger: 'click',
    type: getFragmentEffect(el) === 'fade-out' ? 'disappear' : 'appear',
    effect: 'fade',
  };
}

/** Position of an element in the slide's fragment order (step index), or Infinity. */
function stepIndexOf(steps: Step[], el: Element | null): number {
  if (!el) return Infinity;
  const i = steps.findIndex((s) => s.items.some((it) => it.element === el && !it.codeStep));
  return i === -1 ? Infinity : i;
}

/** JSON steps reordered into play order: entry runs first, then click runs by fragment order. */
function playOrder(section: Element, data: AnimData): AnimStep[] {
  const steps = fragmentSteps(section);
  const holders = new Map(placeholders(section).map((p) => [p.getAttribute(STEP_ATTR), p]));
  const runs = runsOf(data.steps).map((run, i) => ({
    run,
    i,
    key: run.trigger === 'entry' ? -1 : stepIndexOf(steps, holders.get(run.steps[0]!.id) ?? null),
  }));
  runs.sort((a, b) => a.key - b.key || a.i - b.i);
  return runs.flatMap((r) => r.run.steps);
}

/** All of the slide's SVG animation steps in play order (runtime and native). */
export function listAnimSteps(section: Element): AnimItem[] {
  const { data } = readAnim(section);
  const steps = fragmentSteps(section);
  const holders = new Map(placeholders(section).map((p) => [p.getAttribute(STEP_ATTR), p]));
  type Keyed = { key: number; order: number; items: AnimItem[] };
  const keyed: Keyed[] = [];
  runsOf(data.steps).forEach((run, i) => {
    const holder = run.trigger === 'click' ? (holders.get(run.steps[0]!.id) ?? null) : null;
    keyed.push({
      key: run.trigger === 'entry' ? -1 : stepIndexOf(steps, holder),
      order: i,
      items: run.steps.map((step, k) => ({
        step,
        native: null,
        placeholder: k === 0 ? holder : null,
      })),
    });
  });
  for (const el of nativeFragments(section)) {
    keyed.push({
      key: stepIndexOf(steps, el),
      order: 1e6,
      items: [{ step: nativeStep(el), native: el, placeholder: null }],
    });
  }
  keyed.sort((a, b) => a.key - b.key || a.order - b.order);
  return keyed.flatMap((k) => k.items);
}

/** A step id not used on the slide yet (`a1`, `a2`, …). */
export function newStepId(section: Element): string {
  const used = new Set(readAnim(section).data.steps.map((s) => s.id));
  let n = 1;
  while (used.has(`a${n}`)) n++;
  return `a${n}`;
}

function indentOf(section: Element): string {
  const first = section.firstElementChild;
  return first ? lineIndent(first) : `${lineIndent(section)}  `;
}

function makePlaceholder(section: Element, id: string): Element {
  const doc = section.ownerDocument;
  const span = doc.createElement('span');
  span.setAttribute('class', 'fragment');
  span.setAttribute(STEP_ATTR, id);
  span.setAttribute('hidden', '');
  const script = animScript(section);
  const notes = Array.from(section.children).find(
    (el) => el.localName === 'aside' && el.classList.contains('notes'),
  );
  insertChildIndented(section, span, script ?? notes ?? null);
  return span;
}

/**
 * Write the JSON block (removed when there are no steps) and make the placeholders match the
 * click runs. New placeholders are appended to the end of the fragment order; `replace` maps an
 * old fragment element to the element that takes its place in the order.
 */
function writeAnim(
  section: Element,
  list: AnimStep[],
  replace = new Map<Element, Element>(),
  before: Step[] = fragmentSteps(section),
) {
  const runStarts = new Set(
    runsOf(list)
      .filter((r) => r.trigger === 'click')
      .map((r) => r.steps[0]!.id),
  );
  const existing = new Map(placeholders(section).map((p) => [p.getAttribute(STEP_ATTR)!, p]));
  const added: Element[] = [];
  // Write the block first (placeholders go before it).
  let script = animScript(section);
  if (list.length) {
    if (!script) {
      script = section.ownerDocument.createElement('script');
      script.setAttribute('type', 'application/json');
      script.setAttribute('class', ANIM_SCRIPT_CLASS);
      const notes = Array.from(section.children).find(
        (el) => el.localName === 'aside' && el.classList.contains('notes'),
      );
      insertChildIndented(section, script, notes ?? null);
    }
    const indent = lineIndent(script) || indentOf(section);
    const json = JSON.stringify({ version: 1, steps: list }, null, 2)
      .split('\n')
      .map((line) => `${indent}  ${line}`)
      .join('\n');
    script.textContent = `\n${json}\n${indent}`;
  } else if (script) {
    const prev = script.previousSibling;
    if (prev?.nodeType === 3 && !(prev.textContent ?? '').trim()) prev.remove();
    script.remove();
  }
  for (const [id, el] of existing) {
    if (!runStarts.has(id)) {
      const prev = el.previousSibling;
      if (prev?.nodeType === 3 && !(prev.textContent ?? '').trim()) prev.remove();
      el.remove();
    }
  }
  for (const id of runStarts) if (!existing.has(id)) added.push(makePlaceholder(section, id));
  // Renumber: keep the old order (with replacements), drop removed fragments, append new ones.
  const live = new Set(Array.from(section.querySelectorAll('.fragment')));
  const steps: Step[] = [];
  for (const s of before) {
    const items = s.items
      .map((it) => (replace.has(it.element) ? { ...it, element: replace.get(it.element)! } : it))
      .filter((it) => it.codeStep || live.has(it.element));
    if (items.length) steps.push({ items });
  }
  const listed = new Set(steps.flatMap((s) => s.items.map((it) => it.element)));
  for (const s of fragmentSteps(section)) {
    for (const it of s.items) {
      if (!listed.has(it.element) && !it.codeStep) {
        steps.push({ items: [it] });
        listed.add(it.element);
      }
    }
  }
  for (const el of added) if (!listed.has(el)) steps.push({ items: [{ element: el }] });
  setFragmentOrder(section, steps);
  // Keep the JSON in play order.
  if (list.length) {
    const ordered = playOrder(section, { version: 1, steps: list });
    if (ordered.some((s, i) => s !== list[i])) writeAnim(section, ordered);
  }
}

function findTarget(section: Element, id: string): Element | null {
  return ownChildren(section, `[id]`).find((el) => el.id === id) ?? null;
}

function setNativeFade(el: Element, type: 'appear' | 'disappear') {
  el.classList.remove('fade-in', 'fade-out');
  el.classList.add('fragment');
  if (type === 'disappear') el.classList.add('fade-out');
}

function clearNative(el: Element) {
  el.classList.remove('fragment', 'fade-in', 'fade-out');
  el.removeAttribute('data-fragment-index');
  if (el.getAttribute('class') === '') el.removeAttribute('class');
}

/** Add a step at the end of the slide's play order. Returns the step's id. */
export function addAnimStep(section: Element, step: Omit<AnimStep, 'id'>): string {
  const { data } = readAnim(section);
  const before = fragmentSteps(section);
  const target = findTarget(section, step.target);
  const full = { ...step, id: newStepId(section) } as AnimStep;
  if (target && isNativeFade(full) && !target.classList.contains('fragment')) {
    setNativeFade(target, full.type as 'appear');
    writeAnim(section, data.steps, undefined, before);
    return `${NATIVE_PREFIX}${target.id}`;
  }
  writeAnim(section, [...data.steps, full], undefined, before);
  return full.id;
}

/** Replace a step (same place in the order); converts between native and runtime as needed. */
export function updateAnimStep(section: Element, id: string, next: AnimStep): string {
  const items = listAnimSteps(section);
  const item = items.find((it) => it.step.id === id);
  if (!item) return id;
  const { data } = readAnim(section);
  const before = fragmentSteps(section);
  const replace = new Map<Element, Element>();
  const followerAfter = (() => {
    const i = data.steps.findIndex((s) => s.id === id);
    return i === -1 ? undefined : data.steps[i + 1];
  })();
  const target = findTarget(section, next.target);
  const canNative =
    !!target &&
    isNativeFade(next, followerAfter) &&
    (item.native === target || !target.classList.contains('fragment'));

  if (item.native) {
    if (canNative) {
      if (item.native !== target) {
        clearNative(item.native);
        setNativeFade(target!, next.type as 'appear');
        replace.set(item.native, target!);
      } else setNativeFade(target!, next.type as 'appear');
      writeAnim(section, data.steps, replace, before);
      return `${NATIVE_PREFIX}${target!.id}`;
    }
    // Native → runtime: the new placeholder takes the fragment's place.
    const step = { ...next, id: newStepId(section) };
    clearNative(item.native);
    const holder = makePlaceholder(section, step.id);
    replace.set(item.native, holder);
    writeAnim(section, [...data.steps, step], replace, before);
    return step.id;
  }
  const index = data.steps.findIndex((s) => s.id === id);
  if (canNative && next.trigger === 'click') {
    // Runtime → native (a lone click fade).
    const list = data.steps.filter((s) => s.id !== id);
    setNativeFade(target!, next.type as 'appear');
    if (item.placeholder) replace.set(item.placeholder, target!);
    writeAnim(section, list, replace, before);
    return `${NATIVE_PREFIX}${target!.id}`;
  }
  const list = [...data.steps];
  list[index] = { ...next, id };
  writeAnim(section, list);
  return id;
}

/** Remove a step. A run's first follower takes over the run's click. */
export function removeAnimStep(section: Element, id: string): void {
  const item = listAnimSteps(section).find((it) => it.step.id === id);
  if (!item) return;
  const { data } = readAnim(section);
  const before = fragmentSteps(section);
  if (item.native) {
    clearNative(item.native);
    writeAnim(section, data.steps, undefined, before);
    return;
  }
  const i = data.steps.findIndex((s) => s.id === id);
  const list = data.steps.filter((s) => s.id !== id);
  const next = data.steps[i + 1];
  if (
    item.placeholder &&
    next &&
    (next.trigger === 'with-previous' || next.trigger === 'after-previous')
  ) {
    list[i] = { ...next, trigger: 'click' };
    item.placeholder.setAttribute(STEP_ATTR, next.id);
  }
  writeAnim(section, list);
}

/**
 * Move a step one place earlier (-1) or later (+1). A click step moves its whole run within the
 * slide's fragment order (past text fragments too); other steps move within the JSON list.
 */
export function moveAnimStep(section: Element, id: string, delta: -1 | 1): void {
  const item = listAnimSteps(section).find((it) => it.step.id === id);
  if (!item) return;
  const { data } = readAnim(section);
  const fragment = item.native ?? item.placeholder;
  if (fragment) {
    const steps = fragmentSteps(section);
    const i = stepIndexOf(steps, fragment);
    const j = i + delta;
    if (!Number.isFinite(i) || j < 0 || j >= steps.length) return;
    // Units: a code block's highlight steps stay together; keep it simple and swap steps.
    [steps[i], steps[j]] = [steps[j]!, steps[i]!];
    setFragmentOrder(section, steps);
    writeAnim(section, data.steps);
    return;
  }
  const i = data.steps.findIndex((s) => s.id === id);
  const j = i + delta;
  if (i === -1 || j < 0 || j >= data.steps.length) return;
  const list = [...data.steps];
  [list[i], list[j]] = [list[j]!, list[i]!];
  writeAnim(section, list);
}

/** After the build order changed: keep the JSON in play order. */
export function syncAnimOrder(section: Element): void {
  const { data, error } = readAnim(section);
  if (error || !data.steps.length) return;
  const ordered = playOrder(section, data);
  if (ordered.some((s, i) => s !== data.steps[i])) writeAnim(section, ordered);
}

/** The step's duration with the runtime default applied. */
export function stepDuration(step: AnimStep): number {
  return step.duration ?? DEFAULT_DURATION_MS;
}

export function isNativeStepId(id: string): boolean {
  return id.startsWith(NATIVE_PREFIX);
}

/** Remove runtime steps whose target no longer exists on the slide (e.g. the SVG was deleted). */
export function pruneAnimSteps(section: Element): void {
  const { data, error } = readAnim(section);
  if (error) return;
  const ids = new Set(Array.from(section.querySelectorAll('[id]')).map((el) => el.id));
  for (const step of data.steps) {
    if (!ids.has(step.target) || (step.path && !ids.has(step.path))) {
      removeAnimStep(section, step.id);
    }
  }
}
