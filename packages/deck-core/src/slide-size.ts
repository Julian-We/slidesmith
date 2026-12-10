/**
 * The deck's slide size (reveal.js `width`/`height` in the init script) and scaling positioned
 * content to a new size (Phase 8b-4).
 *
 * Positions scale per axis (layouts are relative to the slide's edges); media, inline SVGs and
 * shapes keep their aspect ratio (scaled by the smaller factor, centred in their per-axis box;
 * shapes re-render their geometry, so strokes keep their width); font sizes are left alone (the presets keep the short
 * side at 1080, which theme text sizes are tuned to).
 */
import { getSlidesContainer } from './deck';
import { isMedia, isPositioned, positionableChildren, readBox, setBox } from './layout';
import { readInitOption, setInitOption } from './reveal-config';
import { syncScaleBars } from './scale';
import { isShape, readShape } from './shapes';

export interface SlideSize {
  width: number;
  height: number;
}

export const SLIDE_SIZE_PRESETS = [
  { id: '16:9', label: '16:9', width: 1920, height: 1080 },
  { id: '16:10', label: '16:10', width: 1728, height: 1080 },
  { id: '4:3', label: '4:3', width: 1440, height: 1080 },
  { id: 'a4', label: 'A4 landscape', width: 1527, height: 1080 },
  { id: '1:1', label: '1:1', width: 1080, height: 1080 },
  { id: '9:16', label: 'Portrait 9:16', width: 1080, height: 1920 },
] as const;

export type SlideSizePreset = (typeof SLIDE_SIZE_PRESETS)[number];

/** reveal.js's own default canvas (when the init script sets no size). */
export const REVEAL_DEFAULT_SIZE: SlideSize = { width: 960, height: 700 };
export const SLIDE_SIZE_MIN = 320;
export const SLIDE_SIZE_MAX = 7680;

export function presetOf(size: SlideSize): SlideSizePreset | null {
  return SLIDE_SIZE_PRESETS.find((p) => p.width === size.width && p.height === size.height) ?? null;
}

export function isValidSlideSize(size: SlideSize): boolean {
  return [size.width, size.height].every(
    (n) => Number.isInteger(n) && n >= SLIDE_SIZE_MIN && n <= SLIDE_SIZE_MAX,
  );
}

export type SlideSizeInfo =
  | (SlideSize & {
      ok: true;
      preset: SlideSizePreset | null;
      /** False when the script sets no size (reveal.js's 960×700). */
      explicit: boolean;
    })
  | { ok: false; reason: string; size: SlideSize | null };

function numberOf(v: unknown): number | null {
  if (typeof v === 'number' && v > 0) return v;
  if (typeof v === 'string' && /^\d+(?:px)?$/.test(v.trim())) return parseInt(v, 10);
  return null;
}

/** The deck's slide size as set in its init script. */
export function getSlideSize(doc: Document): SlideSizeInfo {
  const out: Partial<SlideSize> = {};
  let explicit = false;
  for (const name of ['width', 'height'] as const) {
    const r = readInitOption(doc, name);
    if (!r.ok) return { ok: false, reason: r.reason, size: null };
    if (!r.literal) {
      return { ok: false, reason: `The slide ${name} is set by a script expression.`, size: null };
    }
    if (r.value === undefined) {
      out[name] = REVEAL_DEFAULT_SIZE[name];
      continue;
    }
    const n = numberOf(r.value);
    if (n === null) {
      return {
        ok: false,
        reason: `The slide ${name} is ${JSON.stringify(r.value)}, not a size in pixels.`,
        size: null,
      };
    }
    out[name] = n;
    explicit = true;
  }
  const size = out as SlideSize;
  return { ok: true, ...size, preset: presetOf(size), explicit };
}

/** Leaf slides (no nested `<section>`), stacks' children included. */
function leafSections(doc: Document): Element[] {
  const container = getSlidesContainer(doc);
  if (!container) return [];
  return Array.from(container.querySelectorAll('section')).filter(
    (s) => !s.querySelector('section'),
  );
}

/** Slides with positioned elements (they change when the size changes). */
export function countPositionedSlides(doc: Document): number {
  return leafSections(doc).filter((s) => positionableChildren(s).some(isPositioned)).length;
}

/**
 * Scale the positioned elements of one slide from canvas `from` to `to`. Only slidesmith's own
 * declarations (position, size) change. Returns true if anything was scaled.
 */
export function scaleSlideLayout(section: Element, from: SlideSize, to: SlideSize): boolean {
  const sx = to.width / from.width;
  const sy = to.height / from.height;
  if (sx === 1 && sy === 1) return false;
  let scaled = false;
  for (const el of positionableChildren(section)) {
    if (!isPositioned(el)) continue;
    const b = readBox(el);
    if (b.left === null || b.top === null || b.width === null) continue;
    scaled = true;
    if (isMedia(el) || isShape(el)) {
      // Keep the aspect ratio (squares stay square): the smaller factor, centred in the
      // per-axis box. A scale bar's height is its thickness: kept.
      const s = Math.min(sx, sy);
      const keepHeight = readShape(el)?.type === 'scalebar';
      const width = b.width * s;
      const height = b.height === null ? null : keepHeight ? b.height : b.height * s;
      setBox(el, {
        left: b.left * sx + (b.width * sx - width) / 2,
        top: b.top * sy + (b.height === null ? 0 : (b.height * sy - height!) / 2),
        width,
        ...(height === null ? {} : { height }),
      });
      continue;
    }
    setBox(el, {
      left: b.left * sx,
      top: b.top * sy,
      width: b.width * sx,
      ...(b.height === null ? {} : { height: b.height * sy }),
    });
  }
  // Linked scale bars follow their (uniformly scaled) image.
  if (scaled) syncScaleBars(section);
  return scaled;
}

/** Scale every slide of the deck. Returns the number of slides that changed. */
export function scaleDeckLayout(doc: Document, from: SlideSize, to: SlideSize): number {
  let n = 0;
  for (const section of leafSections(doc)) if (scaleSlideLayout(section, from, to)) n++;
  return n;
}

/**
 * Change the deck's slide size: `width`/`height` in the init script (edited as text) and the
 * positioned content of every slide. Refuses decks whose size can't be read or edited.
 */
export function setSlideSize(
  doc: Document,
  size: SlideSize,
): { ok: true; changed: boolean; scaled: number } | { ok: false; reason: string } {
  if (!isValidSlideSize(size)) {
    return {
      ok: false,
      reason: `Width and height must be whole pixels from ${SLIDE_SIZE_MIN} to ${SLIDE_SIZE_MAX}.`,
    };
  }
  const current = getSlideSize(doc);
  if (!current.ok) return current;
  if (current.width === size.width && current.height === size.height && current.explicit) {
    return { ok: true, changed: false, scaled: 0 };
  }
  for (const name of ['width', 'height'] as const) {
    const r = setInitOption(doc, name, size[name]);
    if (!r.ok) return r;
  }
  const scaled = scaleDeckLayout(doc, current, size);
  return { ok: true, changed: true, scaled };
}
