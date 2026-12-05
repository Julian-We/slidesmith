/**
 * Fragments (step-by-step reveals): effects, "list items one by one", and the build order.
 *
 * The step order follows reveal.js (`sortFragments`): fragments with `data-fragment-index` come
 * first, grouped by index in ascending order (gaps are closed); fragments without an index follow
 * in document order, one step each. A code block with highlight steps (`data-line-numbers="1|2-3"`)
 * adds one step per extra highlight, which reveal's highlight plugin creates at runtime as cloned
 * fragments (starting at the code block's own index, if it has one).
 */
import { parseAnimJson, runsOf, type AnimStep } from './anim-schema';
import { originalSvgId } from './svg-import';

/** reveal.js fragment styles. `fade-in` is the default (plain `fragment` class). */
export const FRAGMENT_EFFECTS = [
  'fade-in',
  'fade-out',
  'fade-up',
  'fade-down',
  'fade-left',
  'fade-right',
  'fade-in-then-out',
  'fade-in-then-semi-out',
  'semi-fade-out',
  'grow',
  'shrink',
  'strike',
  'highlight-red',
  'highlight-green',
  'highlight-blue',
  'highlight-current-red',
  'highlight-current-green',
  'highlight-current-blue',
  'current-visible',
] as const;
export type FragmentEffect = (typeof FRAGMENT_EFFECTS)[number];

const EFFECT_CLASSES = new Set<string>(FRAGMENT_EFFECTS);
const INDEX_ATTR = 'data-fragment-index';

/** The fragment effect of an element, or null if it isn't a fragment. */
export function getFragmentEffect(el: Element): FragmentEffect | null {
  if (!el.classList.contains('fragment')) return null;
  for (const c of Array.from(el.classList)) {
    if (EFFECT_CLASSES.has(c)) return c as FragmentEffect;
  }
  return 'fade-in';
}

/** Make `el` a fragment with `effect`, or remove the fragment (null). Other classes are kept. */
export function setFragmentEffect(el: Element, effect: FragmentEffect | null): void {
  const current = getFragmentEffect(el);
  if (current === effect && (effect !== 'fade-in' || !el.classList.contains('fade-in'))) return;
  for (const c of Array.from(el.classList)) if (EFFECT_CLASSES.has(c)) el.classList.remove(c);
  if (effect === null) {
    el.classList.remove('fragment');
    el.removeAttribute(INDEX_ATTR);
  } else {
    el.classList.add('fragment');
    if (effect !== 'fade-in') el.classList.add(effect);
  }
  if (el.getAttribute('class') === '') el.removeAttribute('class');
}

function listItems(list: Element): Element[] {
  return Array.from(list.children).filter((c) => c.localName === 'li');
}

export function isList(el: Element): boolean {
  return el.localName === 'ul' || el.localName === 'ol';
}

/** True when every item of the list is a fragment (and the list itself isn't). */
export function isListOneByOne(list: Element): boolean {
  const items = listItems(list);
  return (
    isList(list) &&
    items.length > 0 &&
    getFragmentEffect(list) === null &&
    items.every((li) => getFragmentEffect(li) !== null)
  );
}

/** Reveal the items of a list one by one with `effect` (null removes it from all items). */
export function setListOneByOne(list: Element, effect: FragmentEffect | null): void {
  setFragmentEffect(list, null);
  for (const li of listItems(list)) setFragmentEffect(li, effect);
}

export interface StepItem {
  element: Element;
  /** Set for the extra highlight steps of a code block (1 = the second step of `1|2-3`). */
  codeStep?: number;
}

export interface Step {
  items: StepItem[];
}

/** Number of highlight steps in `data-line-numbers` (e.g. `1|2-3|5` → 3; no steps → 1). */
export function codeLineSteps(code: Element): number {
  const value = code.getAttribute('data-line-numbers');
  if (value === null) return 1;
  return value.split('|').length;
}

function ownElements(section: Element, selector: string): Element[] {
  return Array.from(section.querySelectorAll(selector)).filter(
    (el) => el.closest('section') === section && !el.closest('aside.notes'),
  );
}

/** The slide's steps in presentation order. */
export function fragmentSteps(section: Element): Step[] {
  type Unit = { items: StepItem[]; index: number | null };
  const units: Unit[] = [];
  const candidates = ownElements(section, '.fragment, pre code[data-line-numbers]');
  for (const el of candidates) {
    const raw = el.getAttribute(INDEX_ATTR);
    const parsed = raw === null ? NaN : parseInt(raw, 10);
    const index = Number.isNaN(parsed) ? null : parsed;
    const isCode = el.localName === 'code' && el.parentElement?.localName === 'pre';
    const extra = isCode ? codeLineSteps(el) - 1 : 0;
    if (el.classList.contains('fragment')) units.push({ items: [{ element: el }], index });
    for (let k = 1; k <= extra; k++) {
      // Highlight clones: indexed from the code block's index on, else unindexed.
      units.push({
        items: [{ element: el, codeStep: k }],
        index: index === null ? null : index + k - 1,
      });
    }
  }
  const ordered = new Map<number, StepItem[]>();
  const unordered: StepItem[][] = [];
  for (const u of units) {
    if (u.index === null) unordered.push(u.items);
    else ordered.set(u.index, [...(ordered.get(u.index) ?? []), ...u.items]);
  }
  const steps: Step[] = [...ordered.keys()]
    .sort((a, b) => a - b)
    .map((k) => ({ items: ordered.get(k)! }));
  for (const items of unordered) steps.push({ items });
  return steps;
}

/**
 * Write a new step order. `steps` lists every fragment of the slide exactly once, grouped into
 * steps. Code blocks with highlight steps must keep their highlight steps consecutive, directly
 * after the step that contains the code block itself (or first, if it isn't a fragment).
 *
 * When the new order is plain document order with one element per step, all indices are removed.
 */
export function setFragmentOrder(section: Element, steps: Step[]): void {
  const flat = steps.flatMap((s, i) => s.items.map((item) => ({ ...item, step: i })));
  const fragments = ownElements(section, '.fragment');
  const isDefault =
    steps.every((s) => s.items.length === 1) &&
    (() => {
      // Default order = what fragmentSteps returns without any index.
      const clone = section.cloneNode(true) as Element;
      clone.querySelectorAll(`[${INDEX_ATTR}]`).forEach((e) => e.removeAttribute(INDEX_ATTR));
      const all = Array.from(clone.querySelectorAll('*'));
      const original = Array.from(section.querySelectorAll('*'));
      const map = new Map(original.map((e, i) => [e, all[i]!]));
      const expected = fragmentSteps(clone).map((s) => s.items[0]!);
      return (
        expected.length === flat.length &&
        flat.every(
          (f, i) =>
            map.get(f.element) === expected[i]!.element &&
            (f.codeStep ?? 0) === (expected[i]!.codeStep ?? 0),
        )
      );
    })();
  for (const el of fragments) el.removeAttribute(INDEX_ATTR);
  for (const code of ownElements(section, 'pre code[data-line-numbers]'))
    code.removeAttribute(INDEX_ATTR);
  if (isDefault) return;
  for (const item of flat) {
    if (item.codeStep) {
      // The highlight clones start at the code block's index.
      if (item.codeStep === 1 && !item.element.hasAttribute(INDEX_ATTR)) {
        item.element.setAttribute(INDEX_ATTR, String(item.step));
      }
      continue;
    }
    item.element.setAttribute(INDEX_ATTR, String(item.step));
  }
}

/** Short label for a step item in the build-order list. */
const ANIM_TYPE_LABELS: Record<AnimStep['type'], string> = {
  appear: 'Appear',
  disappear: 'Disappear',
  highlight: 'Highlight',
  move: 'Move',
  scale: 'Scale',
  rotate: 'Rotate',
  color: 'Colour',
  opacity: 'Opacity',
  path: 'Follow path',
  loop: 'Loop',
};

/** "PGCs: Move" for an SVG animation step (target shown by its original id). */
export function animStepLabel(section: Element | null, step: AnimStep): string {
  const target = section
    ? Array.from(section.querySelectorAll('[id]')).find((el) => el.id === step.target)
    : undefined;
  const svg = target?.closest('svg');
  const name = svg ? originalSvgId(svg, step.target) : step.target;
  const loop = step.type === 'loop' && step.loop ? ` (${step.loop})` : '';
  return `${name}: ${ANIM_TYPE_LABELS[step.type]}${loop}`;
}

function placeholderLabel(el: Element): string {
  const section = el.closest('section');
  const script = section
    ? Array.from(section.children).find(
        (c) => c.localName === 'script' && c.classList.contains('ss-anim'),
      )
    : undefined;
  const parsed = parseAnimJson(script?.textContent ?? '');
  const id = el.getAttribute('data-svg-step');
  if (!parsed.ok) return 'SVG animation';
  const run = runsOf(parsed.value.steps).find((r) => r.steps[0]!.id === id);
  if (!run) return 'SVG animation';
  const more = run.steps.length > 1 ? ` (+${run.steps.length - 1})` : '';
  return animStepLabel(section, run.steps[0]!) + more;
}

export function stepLabel(item: StepItem, maxLength = 40): string {
  const el = item.element;
  if (el.hasAttribute('data-svg-step')) return placeholderLabel(el);
  const svg = el.closest('svg[data-ss-svg]');
  if (svg && el !== svg && el.id) {
    const effect = getFragmentEffect(el) === 'fade-out' ? 'Disappear' : 'Appear';
    return `${originalSvgId(svg, el.id)}: ${effect}`;
  }
  if (item.codeStep) {
    const steps = (el.getAttribute('data-line-numbers') ?? '').split('|');
    return `Code lines ${steps[item.codeStep] ?? ''}`.trim();
  }
  const name = el.localName;
  if (name === 'img') return `Image${el.getAttribute('alt') ? `: ${el.getAttribute('alt')}` : ''}`;
  if (name === 'svg' || el.querySelector('svg')) return 'SVG';
  if (name === 'video') return 'Video';
  if (name === 'pre' || name === 'code') return 'Code';
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (!text)
    return el.getAttribute('data-placeholder')
      ? `(${el.getAttribute('data-placeholder')})`
      : `<${name}>`;
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text;
}
