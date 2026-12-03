/**
 * Editor-only overlay in the preview: step numbers next to every fragment of the current slide,
 * and the "show the slide at step N" preview of the build-order panel. Lives in a layer on the
 * `.reveal` element (outside the slides, never serialized).
 */
import { fragmentSteps, readAnim } from '@slidesmith/deck-core';

export const BADGE_LAYER_CLASS = 'ss-step-badges';
export const FUTURE_ATTR = 'data-ss-future';

export const BADGE_CSS = `
.${BADGE_LAYER_CLASS} { position: absolute; inset: 0; pointer-events: none; z-index: 2900; }
.${BADGE_LAYER_CLASS}.hidden { display: none; }
.${BADGE_LAYER_CLASS} > span {
  position: absolute; transform: translate(-60%, -60%);
  min-width: 20px; height: 20px; padding: 0 5px; box-sizing: border-box; border-radius: 10px;
  background: #7c3aed; color: #fff; font: 600 12px/20px system-ui, sans-serif; text-align: center;
  box-shadow: 0 0 0 2px #fff;
}
[${FUTURE_ATTR}] { opacity: 0.12 !important; }
`;

interface Host {
  document(): Document | null;
  previewOf(deckEl: Element): HTMLElement | null;
}

export class StepBadges {
  private section: Element | null = null;
  private step: number | null = null;

  constructor(private readonly host: Host) {}

  private layer(): HTMLElement | null {
    const doc = this.host.document();
    const reveal = doc?.querySelector<HTMLElement>('.reveal');
    if (!doc || !reveal) return null;
    let layer = reveal.querySelector<HTMLElement>(`:scope > .${BADGE_LAYER_CLASS}`);
    if (!layer) {
      layer = doc.createElement('div');
      layer.className = BADGE_LAYER_CLASS;
      layer.setAttribute('data-testid', 'step-badges');
      reveal.append(layer);
    }
    return layer;
  }

  /** Redraw the badges for `section` (the deck element of the current slide). */
  update(section: Element | null = this.section) {
    if (section !== this.section) this.step = null;
    this.section = section;
    const layer = this.layer();
    if (!layer) return;
    layer.replaceChildren();
    layer.classList.remove('hidden');
    this.applyStep();
    if (!section) return;
    const reveal = layer.parentElement!;
    const origin = reveal.getBoundingClientRect();
    const numbers = new Map<Element, number[]>();
    // SVG click steps: the badge goes on the animated group, not on the hidden placeholder.
    const steps = readAnim(section).data.steps;
    const anchor = (el: Element): Element => {
      const id = el.getAttribute('data-svg-step');
      const target = id && steps.find((s) => s.id === id)?.target;
      if (!target) return el;
      return Array.from(section.querySelectorAll('[id]')).find((e) => e.id === target) ?? el;
    };
    fragmentSteps(section).forEach((step, i) => {
      for (const item of step.items) {
        const el = anchor(item.element);
        numbers.set(el, [...(numbers.get(el) ?? []), i + 1]);
      }
    });
    for (const [el, nums] of numbers) {
      const preview = this.host.previewOf(el);
      if (!preview) continue;
      const rect = preview.getBoundingClientRect();
      if (!rect.width && !rect.height) continue;
      const badge = layer.ownerDocument.createElement('span');
      badge.textContent = nums.join(',');
      badge.style.left = `${rect.left - origin.left}px`;
      badge.style.top = `${rect.top - origin.top}px`;
      layer.append(badge);
    }
  }

  /** Hide while an element is being dragged (the badges would lag behind). */
  hide() {
    this.layer()?.classList.add('hidden');
  }

  /** Show the slide as it looks after step `step` (0 = before the first step; null = all). */
  showStep(section: Element | null, step: number | null) {
    this.section = section;
    this.step = step;
    this.applyStep();
  }

  private applyStep() {
    const doc = this.host.document();
    doc?.querySelectorAll(`[${FUTURE_ATTR}]`).forEach((el) => el.removeAttribute(FUTURE_ATTR));
    if (!this.section || this.step === null) return;
    fragmentSteps(this.section).forEach((s, i) => {
      if (i < this.step!) return;
      for (const item of s.items) {
        if (item.codeStep) continue;
        this.host.previewOf(item.element)?.setAttribute(FUTURE_ATTR, '');
      }
    });
  }
}
