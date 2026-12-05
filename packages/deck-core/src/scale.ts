/**
 * Image scale calibration and scale bars (Phase 5c-2).
 *
 * A calibrated image or inline SVG carries `data-ss-scale='{"v":1,"key":"s1","unit":"µm","width":850}'`:
 * the real-world width of its whole box. That is relative to the box, so it stays true when the
 * element is resized. A scale bar shape (`type: "scalebar"`) with `ref: "s1"` is linked to the
 * element with that key on the same slide: its length is `value / (units per canvas px)`, kept up
 * to date by {@link syncScaleBars}. The key is not the element id, so copies of a slide keep
 * working; a duplicated element on the same slide gets a new key.
 */
import { readStyleProps, writeStyleProps } from './style';
import { readShape, renderShape, setShapeParams, SHAPE_ATTR } from './shapes';

export const SCALE_ATTR = 'data-ss-scale';

export interface ImageScale {
  key: string;
  unit: string;
  /** Real-world width of the element's whole box, in `unit`. */
  width: number;
}

/** Metric units and their size in metres. */
export const METRIC_UNITS: Record<string, number> = {
  nm: 1e-9,
  µm: 1e-6,
  um: 1e-6,
  mm: 1e-3,
  cm: 1e-2,
  m: 1,
  km: 1e3,
};

/** Units offered in the editor (free text is allowed too). */
export const SCALE_UNITS = ['nm', 'µm', 'mm', 'cm', 'm', 'km'] as const;

/** `value` in `from` expressed in `to`, or null when they can't be converted. */
export function convertUnit(value: number, from: string, to: string): number | null {
  if (from === to) return value;
  const a = METRIC_UNITS[from];
  const b = METRIC_UNITS[to];
  return a !== undefined && b !== undefined ? (value * a) / b : null;
}

/** ImageJ unit names → slidesmith units (metric only). */
const IMAGEJ_UNITS: Record<string, string> = {
  micron: 'µm',
  microns: 'µm',
  um: 'µm',
  µm: 'µm',
  '\\u00b5m': 'µm', // ImageJ writes µ escaped
  nm: 'nm',
  nanometer: 'nm',
  mm: 'mm',
  cm: 'cm',
  m: 'm',
  km: 'km',
};

/**
 * Calibration of a TIFF written by ImageJ/Fiji: `unit=` in the ImageDescription and XResolution =
 * pixels per unit. Returns the real width of the whole image, or null without a metric unit.
 */
export function imagejScale(
  description: string | undefined,
  xResolution: number | undefined,
  pixelWidth: number,
): { unit: string; width: number } | null {
  if (!description || !/^ImageJ=/m.test(description)) return null;
  const raw = /^unit=(.*)$/m.exec(description)?.[1]?.trim().toLowerCase();
  const unit = raw ? IMAGEJ_UNITS[raw] : undefined;
  if (!unit || !xResolution || !Number.isFinite(xResolution) || xResolution <= 0) return null;
  return { unit, width: pixelWidth / xResolution };
}

export function readScale(el: Element): ImageScale | null {
  const raw = el.getAttribute(SCALE_ATTR);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<ImageScale>;
    if (
      typeof v.key === 'string' &&
      /^[\w-]{1,32}$/.test(v.key) &&
      typeof v.unit === 'string' &&
      typeof v.width === 'number' &&
      Number.isFinite(v.width) &&
      v.width > 0
    ) {
      return { key: v.key, unit: v.unit, width: v.width };
    }
  } catch {
    // not ours
  }
  return null;
}

/** A calibration key not used anywhere in the document. */
export function newScaleKey(doc: Document): string {
  let n = 0;
  for (const el of Array.from(doc.querySelectorAll(`[${SCALE_ATTR}]`))) {
    const m = /^s(\d+)$/.exec(readScale(el)?.key ?? '');
    if (m) n = Math.max(n, Number(m[1]));
  }
  return `s${n + 1}`;
}

const sig = (n: number) => Number(n.toPrecision(6));

/** Calibrate an element: its whole box is `width` `unit` wide. Keeps an existing key. */
export function setScale(el: Element, unit: string, width: number): ImageScale {
  const key = readScale(el)?.key ?? newScaleKey(el.ownerDocument);
  const scale = { key, unit: unit.trim() || 'µm', width: sig(width) };
  el.setAttribute(SCALE_ATTR, JSON.stringify({ v: 1, ...scale }));
  return scale;
}

export function clearScale(el: Element): void {
  el.removeAttribute(SCALE_ATTR);
}

/** Give a copied calibration its own key (duplicating an element on the same slide). */
export function rekeyScale(el: Element): void {
  const s = readScale(el);
  if (s) {
    el.setAttribute(SCALE_ATTR, JSON.stringify({ v: 1, ...s, key: newScaleKey(el.ownerDocument) }));
  }
}

const px = (v: string | undefined) => {
  const m = v ? /^(-?[\d.]+)px$/.exec(v.trim()) : null;
  return m ? Number(m[1]) : null;
};

function inlineBox(el: Element) {
  const s = readStyleProps(el, ['left', 'top', 'width', 'height']);
  return { left: px(s.left), top: px(s.top), width: px(s.width), height: px(s.height) };
}

/** Real-world units per canvas px of a calibrated, positioned element (its unit), or null. */
export function unitsPerCanvasPx(el: Element): { unit: string; perPx: number } | null {
  const s = readScale(el);
  const w = inlineBox(el).width;
  return s && w && w > 0 ? { unit: s.unit, perPx: s.width / w } : null;
}

/** Round to 1, 2 or 5 × 10ⁿ. */
export function niceValue(v: number): number {
  if (!(v > 0) || !Number.isFinite(v)) return 1;
  const e = Math.floor(Math.log10(v));
  const base = 10 ** e;
  const m = v / base;
  const nice = m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10;
  return Number((nice * base).toPrecision(6));
}

/** The calibrated element with `key` on a slide. */
export function findCalibrated(section: Element, key: string): Element | null {
  return (
    Array.from(section.querySelectorAll(`[${SCALE_ATTR}]`)).find(
      (el) => readScale(el)?.key === key && el.closest('section') === section,
    ) ?? null
  );
}

/** The topmost calibrated element on a slide whose box contains the centre of `box`. */
export function findCalibratedUnder(
  section: Element,
  box: { left: number; top: number; width: number; height: number },
): Element | null {
  const cx = box.left + box.width / 2;
  const cy = box.top + box.height / 2;
  const hits = Array.from(section.querySelectorAll(`[${SCALE_ATTR}]`)).filter((el) => {
    const b = inlineBox(el);
    if (el.closest('section') !== section || !readScale(el)) return false;
    if (b.left === null || b.top === null || !b.width) return false;
    const h = b.height ?? b.width; // flow height unknown: assume square
    return cx >= b.left && cx <= b.left + b.width && cy >= b.top && cy <= b.top + h;
  });
  return hits[hits.length - 1] ?? null;
}

/**
 * Link a scale bar to a calibrated element: its value becomes a nice number close to its current
 * length, in the element's unit; the length follows.
 */
export function linkScaleBar(bar: Element, target: Element): boolean {
  const s = readScale(target);
  const m = unitsPerCanvasPx(target);
  const w = inlineBox(bar).width;
  if (!s || !m || !w) return false;
  setShapeParams(bar, { ref: s.key, unit: s.unit, value: niceValue(w * m.perPx) });
  syncBar(bar, target);
  return true;
}

/** Bar length (canvas px) for a linked bar, or null when it can't be computed. */
export function scaleBarLength(bar: Element, target: Element): number | null {
  const p = readShape(bar);
  const m = unitsPerCanvasPx(target);
  if (!p || p.type !== 'scalebar' || !m) return null;
  const v = convertUnit(p.value ?? 50, p.unit ?? 'µm', m.unit);
  return v === null ? null : v / m.perPx;
}

function syncBar(bar: Element, target: Element) {
  const len = scaleBarLength(bar, target);
  if (len === null || !Number.isFinite(len)) return;
  const w = Math.max(1, Math.round(len));
  if (inlineBox(bar).width !== w) {
    writeStyleProps(bar, { width: `${w}px` });
    renderShape(bar);
  }
}

/**
 * Bring linked scale bars on a slide up to date (after any change: an image resized, a value
 * changed). Bars in `resized` were resized by the user: their value is taken from the new length
 * (rounded to a nice number) first.
 */
export function syncScaleBars(section: Element, resized: Iterable<Element> = []): void {
  const changed = new Set(resized);
  const bars = Array.from(section.querySelectorAll(`[${SHAPE_ATTR}]`)).filter(
    (el) => el.closest('section') === section && readShape(el)?.type === 'scalebar',
  );
  for (const bar of bars) {
    const p = readShape(bar)!;
    if (!p.ref) continue;
    const target = findCalibrated(section, p.ref);
    if (!target) continue;
    if (changed.has(bar)) {
      const m = unitsPerCanvasPx(target);
      const w = inlineBox(bar).width;
      if (m && w) {
        const inBarUnit = convertUnit(w * m.perPx, m.unit, p.unit ?? m.unit);
        if (inBarUnit !== null) setShapeParams(bar, { value: niceValue(inBarUnit) });
      }
    }
    syncBar(bar, target);
  }
}
