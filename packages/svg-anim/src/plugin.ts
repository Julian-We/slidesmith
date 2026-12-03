/**
 * The reveal.js plugin: plays each slide's SVG animation steps (see deck-core `anim-schema.ts`).
 *
 * - Click runs are started by their placeholder fragments (`data-svg-step`): `fragmentshown` plays
 *   a run, `fragmenthidden` plays it backwards.
 * - Entering a slide shows the state for the fragments that are already visible (e.g. when coming
 *   back from the next slide); otherwise it starts from the initial state and plays the entry runs.
 * - With `svgAnim: { manual: true }` (the slidesmith editor) nothing happens automatically; the
 *   editor drives it through {@link editor}.
 */
import { SlideAnimator, injectStyle } from './runtime';

interface RevealEvent {
  currentSlide?: Element;
  fragment?: Element;
  fragments?: Element[];
}

interface RevealApi {
  getConfig(): Record<string, unknown>;
  getCurrentSlide(): Element | undefined;
  isReady(): boolean;
  on(type: string, listener: (event: RevealEvent) => void): void;
}

const animators = new WeakMap<Element, SlideAnimator>();
let current: SlideAnimator | null = null;

function animatorOf(section: Element): SlideAnimator {
  let a = animators.get(section);
  if (!a) {
    a = new SlideAnimator(section);
    animators.set(section, a);
  }
  return a;
}

function stepFragments(event: RevealEvent): Element[] {
  const list = event.fragments ?? (event.fragment ? [event.fragment] : []);
  return list.filter((f) => f.hasAttribute('data-svg-step'));
}

function enter(section: Element | undefined) {
  current?.settle();
  if (!section) {
    current = null;
    return;
  }
  const a = animatorOf(section);
  current = a;
  if (!a.steps.length) return;
  a.reset();
  const visible = Array.from(section.querySelectorAll('[data-svg-step].visible'))
    .map((f) => a.runIndex(f.getAttribute('data-svg-step')!))
    .filter((i) => i >= 0);
  if (visible.length) {
    a.set(a.positionAfter(Math.max(...visible)));
    return;
  }
  a.set(0);
  // The entry run (all entry steps, at the start of the list) plays right away.
  if (a.runs[0]?.trigger === 'entry') void a.playRun(0);
}

export const id = 'svg-anim';

export function init(deck: RevealApi): void {
  injectStyle(document);
  const config = (deck.getConfig().svgAnim ?? {}) as { manual?: boolean };
  if (config.manual) return;
  deck.on('ready', (e) => enter(e.currentSlide));
  deck.on('slidechanged', (e) => enter(e.currentSlide));
  deck.on('fragmentshown', (e) => {
    const section = e.fragment?.closest('section');
    if (!section) return;
    for (const f of stepFragments(e)) {
      const a = animatorOf(section);
      a.settle();
      void a.playRun(a.runIndex(f.getAttribute('data-svg-step')!));
    }
  });
  deck.on('fragmenthidden', (e) => {
    const section = e.fragment?.closest('section');
    if (!section) return;
    for (const f of stepFragments(e)) {
      const a = animatorOf(section);
      a.settle();
      void a.reverseRun(a.runIndex(f.getAttribute('data-svg-step')!));
    }
  });
  if (deck.isReady()) enter(deck.getCurrentSlide());
}

/**
 * Editor API (slidesmith preview, where the plugin is manual): `show` starts from a fresh animator
 * (the preview may have replaced the slide's markup since), `play` continues from it.
 */
export const editor = {
  /** Run ids (first step ids of click runs) and entry runs of the slide, in play order. */
  runs(section: Element): { id: string; trigger: 'click' | 'entry' }[] {
    return new SlideAnimator(section).runs.map((r) => ({ id: r.steps[0]!.id, trigger: r.trigger }));
  },
  /**
   * Show the slide after the runs up to and including `lastRunId` (null: the initial state of the
   * animations; undefined: reset to the authored markup).
   */
  show(section: Element, lastRunId: string | null | undefined): void {
    injectStyle(section.ownerDocument);
    const prev = animators.get(section);
    prev?.reset();
    if (lastRunId === undefined) {
      animators.delete(section);
      return;
    }
    const a = new SlideAnimator(section);
    animators.set(section, a);
    a.set(lastRunId === null ? 0 : a.positionAfter(a.runIndex(lastRunId)));
  },
  /** Play one run from the state before it. */
  play(section: Element, runId: string): Promise<void> {
    injectStyle(section.ownerDocument);
    let a = animators.get(section);
    if (!a) {
      a = new SlideAnimator(section);
      animators.set(section, a);
    }
    return a.playRun(a.runIndex(runId));
  },
  reset(section: Element): void {
    animators.get(section)?.reset();
    animators.delete(section);
  },
};
