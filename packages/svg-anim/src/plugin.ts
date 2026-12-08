/**
 * The reveal.js plugin: plays each slide's SVG animation steps (see deck-core `anim-schema.ts`).
 *
 * - Click runs are started by their placeholder fragments (`data-svg-step`): `fragmentshown` plays
 *   a run, `fragmenthidden` plays it backwards.
 * - Entering a slide shows the state for the fragments that are already visible (e.g. when coming
 *   back from the next slide); otherwise it starts from the initial state and plays the entry runs.
 * - Cross-slide morphs: when reveal.js auto-animates between two slides (both have
 *   `data-auto-animate`, the later one no `data-auto-animate-restart`), SVG groups with the same id
 *   morph from what the previous slide showed to this slide's state (auto-animate duration/easing),
 *   then the entry run plays.
 * - With `svgAnim: { manual: true }` (the slidesmith editor) nothing happens automatically; the
 *   editor drives it through {@link editor}.
 * - In reveal's print view (`view: 'print'` or `?print-pdf`), each page shows the SVG state for
 *   the fragments visible on it, baked into inline styles; then `svg-anim-print-ready` is
 *   dispatched on the document (and `data-svg-anim-print` set on `<html>`).
 */
import { SlideAnimator, injectStyle, layerTransform } from './runtime';
import type { LayerState } from './state';

interface RevealEvent {
  currentSlide?: Element;
  previousSlide?: Element;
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

/** reveal.js auto-animates between these two slides (either direction). */
export function isAutoAnimatePair(a: Element, b: Element): boolean {
  if (!a.hasAttribute('data-auto-animate') || !b.hasAttribute('data-auto-animate')) return false;
  // The later slide's restart attribute breaks the pair.
  const later = a.compareDocumentPosition(b) & 4 /* FOLLOWING */ ? b : a;
  return !later.hasAttribute('data-auto-animate-restart');
}

/** Duration, delay (ms) and easing of the auto-animate into `section`. */
function morphTiming(section: Element, config: Record<string, unknown>) {
  const secs = (attr: string, fallback: unknown, d: number) => {
    const v = Number.parseFloat(section.getAttribute(attr) ?? String(fallback ?? d));
    return Number.isFinite(v) && v >= 0 ? v * 1000 : d * 1000;
  };
  return {
    duration: secs('data-auto-animate-duration', config.autoAnimateDuration, 1),
    delay: secs('data-auto-animate-delay', 0, 0),
    easing:
      section.getAttribute('data-auto-animate-easing') ??
      (typeof config.autoAnimateEasing === 'string' ? config.autoAnimateEasing : 'ease'),
  };
}

/** Morph `section`'s shared SVG elements from `previous`'s displayed state. */
function morph(
  previous: SlideAnimator,
  next: SlideAnimator,
  timing: { duration: number; delay: number; easing: string },
): Promise<void> {
  const shared = new Set([...next.ids()].filter((id) => previous.ids().has(id)));
  if (!shared.size) return Promise.resolve();
  return next.morphFrom(previous.displayed(), shared, timing);
}

/** Steps shown when entering a slide: the runs up to the last visible step placeholder. */
function visibleRuns(a: SlideAnimator, section: Element): number[] {
  return Array.from(section.querySelectorAll('[data-svg-step].visible'))
    .map((f) => a.runIndex(f.getAttribute('data-svg-step')!))
    .filter((i) => i >= 0);
}

/** Print view: every page (a copy of a slide at one build step) gets its SVG state baked in. */
function printStates(doc: Document) {
  for (const page of Array.from(doc.querySelectorAll('.pdf-page'))) {
    const section = Array.from(page.children).find((el) => el.localName === 'section');
    if (!section) continue;
    const a = new SlideAnimator(section);
    if (!a.steps.length) continue;
    const visible = visibleRuns(a, section);
    // Without visible click steps the audience saw the entry run play.
    const k = visible.length
      ? a.positionAfter(Math.max(...visible))
      : a.runs[0]?.trigger === 'entry'
        ? a.positionAfter(0)
        : 0;
    a.bake(k);
  }
  doc.documentElement.setAttribute('data-svg-anim-print', '');
  doc.dispatchEvent(new Event('svg-anim-print-ready'));
}

function enter(
  section: Element | undefined,
  previousSlide?: Element,
  config: Record<string, unknown> = {},
) {
  const previous = current;
  previous?.settle();
  if (!section) {
    current = null;
    return;
  }
  const a = animatorOf(section);
  current = a;
  a.reset();
  const visible = visibleRuns(a, section);
  a.set(visible.length ? a.positionAfter(Math.max(...visible)) : 0);
  const prev = previousSlide && previous?.section === previousSlide ? previous : null;
  const morphing =
    prev && config.autoAnimate !== false && isAutoAnimatePair(prev.section, section)
      ? morph(prev, a, morphTiming(section, config))
      : Promise.resolve();
  // The entry run (all entry steps, at the start of the list) plays right away, after a morph.
  if (!visible.length && a.runs[0]?.trigger === 'entry') {
    void morphing.then(() => {
      if (current === a && a.position === 0) void a.playRun(0);
    });
  }
}

export const id = 'svg-anim';

export function init(deck: RevealApi): void {
  injectStyle(document);
  const config = (deck.getConfig().svgAnim ?? {}) as { manual?: boolean };
  if (config.manual) return;
  if (deck.getConfig().view === 'print' || /print-pdf/i.test(window.location.search)) {
    deck.on('pdf-ready', () => printStates(document));
    return;
  }
  deck.on('ready', (e) => enter(e.currentSlide));
  deck.on('slidechanged', (e) => enter(e.currentSlide, e.previousSlide, deck.getConfig()));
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
  /** The layer state of each group at the end of the slide's steps (by id). */
  endLayers(section: Element): Record<string, LayerState> {
    return Object.fromEntries(new SlideAnimator(section).endLayers());
  },
  /** The `transform` attribute value that shows a layer state on `el`. */
  layerTransform(el: Element, layer: LayerState): string {
    return layerTransform(el as SVGGraphicsElement, layer);
  },
  /** Play the morph from `previous` (at the end of its steps) into `section` (initial state). */
  playMorph(
    previous: Element,
    section: Element,
    timing = { duration: 1000, delay: 0, easing: 'ease' },
  ): Promise<void> {
    injectStyle(section.ownerDocument);
    const prev = new SlideAnimator(previous);
    prev.position = prev.steps.length;
    let a = animators.get(section);
    if (!a) {
      a = new SlideAnimator(section);
      animators.set(section, a);
    }
    return morph(prev, a, timing);
  },
};
