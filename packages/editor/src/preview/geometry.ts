/**
 * Measuring preview elements in slide-canvas pixels.
 *
 * `offsetLeft/Top/Width/Height` are layout values relative to the offset parent (the slide
 * `<section>`, which reveal.js positions absolutely) and are not affected by reveal's
 * `transform: scale()` on `.slides`, so they already are canvas pixels.
 */
import type { Box, Rect } from '@slidesmith/deck-core';

function num(value: string): number {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

/** The border box of an element in canvas px (ignoring its own rotation). */
export function measureRect(el: HTMLElement): Rect {
  const cs = el.ownerDocument.defaultView!.getComputedStyle(el);
  return {
    left: el.offsetLeft - num(cs.marginLeft),
    top: el.offsetTop - num(cs.marginTop),
    width: el.offsetWidth,
    height: el.offsetHeight,
  };
}

/**
 * The box to store so that `position:absolute; left/top/width/height` renders the element exactly
 * where it is now: left/top of the margin edge, CSS width/height for its `box-sizing`.
 */
export function measureBox(el: HTMLElement): Required<Pick<Box, 'left' | 'top' | 'width'>> & {
  height: number;
} {
  const cs = el.ownerDocument.defaultView!.getComputedStyle(el);
  const rect = measureRect(el);
  // The resolved `width`/`height` are the exact (fractional) used values for the element's
  // box-sizing. Rounding up keeps text from wrapping differently once the width is fixed.
  const used = (value: string, fallback: number) => {
    const n = Number.parseFloat(value);
    return value.endsWith('px') && Number.isFinite(n) ? n : fallback;
  };
  const contentBox = cs.boxSizing !== 'border-box';
  const padX = contentBox
    ? num(cs.paddingLeft) +
      num(cs.paddingRight) +
      num(cs.borderLeftWidth) +
      num(cs.borderRightWidth)
    : 0;
  const padY = contentBox
    ? num(cs.paddingTop) +
      num(cs.paddingBottom) +
      num(cs.borderTopWidth) +
      num(cs.borderBottomWidth)
    : 0;
  return {
    left: Math.round(rect.left),
    top: Math.round(rect.top),
    width: Math.max(1, Math.ceil(used(cs.width, rect.width - padX) - 0.01)),
    height: Math.max(1, Math.ceil(used(cs.height, rect.height - padY) - 0.01)),
  };
}

/** A client (viewport) point of the preview document → canvas px of `section`. */
export function clientToCanvas(section: HTMLElement, x: number, y: number, scale: number) {
  const r = section.getBoundingClientRect();
  return { x: (x - r.left) / scale, y: (y - r.top) / scale };
}
