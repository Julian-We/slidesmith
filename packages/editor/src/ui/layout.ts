/**
 * Adjustable widths of the slide list and the right-hand column (Phase 9b), remembered in the
 * browser. The right column has two widths: inspector panels (incl. the rail) and code editors.
 */
export type WidthKind = 'list' | 'panel' | 'editor';
export type Widths = Record<WidthKind, number>;

export const WIDTH_LIMITS: Record<WidthKind, { min: number; max: number; default: number }> = {
  list: { min: 180, max: 420, default: 240 },
  panel: { min: 300, max: 600, default: 360 },
  editor: { min: 360, max: 900, default: 520 },
};

/** The icon rail (always visible, also when the panel is hidden). */
export const RAIL_WIDTH = 48;
/** The stage never gets narrower than this because of stored widths. */
export const MIN_STAGE = 400;

export const LAYOUT_KEY = 'slidesmith.layout';

export const DEFAULT_WIDTHS: Widths = {
  list: WIDTH_LIMITS.list.default,
  panel: WIDTH_LIMITS.panel.default,
  editor: WIDTH_LIMITS.editor.default,
};

export function clampWidth(kind: WidthKind, value: number): number {
  const { min, max } = WIDTH_LIMITS[kind];
  if (!Number.isFinite(value)) return WIDTH_LIMITS[kind].default;
  return Math.round(Math.min(max, Math.max(min, value)));
}

export function parseWidths(raw: string | null | undefined): Widths {
  const out = { ...DEFAULT_WIDTHS };
  if (!raw) return out;
  try {
    const data: unknown = JSON.parse(raw);
    if (data && typeof data === 'object') {
      for (const k of Object.keys(out) as WidthKind[]) {
        const v = (data as Record<string, unknown>)[k];
        if (typeof v === 'number') out[k] = clampWidth(k, v);
      }
    }
  } catch {
    // defaults
  }
  return out;
}

/**
 * The widths actually used in a window `windowWidth` px wide: the right column first, then the
 * slide list give way so the stage keeps `MIN_STAGE` (never below their minimums).
 */
export function fitWidths(
  list: number,
  right: number,
  windowWidth: number,
  rightMin: number,
): { list: number; right: number } {
  let over = list + right + MIN_STAGE - windowWidth;
  let r = right;
  let l = list;
  if (over > 0) {
    const cut = Math.min(over, r - rightMin);
    r -= Math.max(0, cut);
    over -= Math.max(0, cut);
  }
  if (over > 0) l -= Math.min(over, l - WIDTH_LIMITS.list.min);
  return { list: Math.max(WIDTH_LIMITS.list.min, l), right: Math.max(rightMin, r) };
}

/** Thumbnail width for a slide list `list` px wide (vertical slides are 16 px narrower). */
export function thumbWidth(list: number): number {
  return Math.round(Math.min(260, Math.max(96, list - 144)));
}

// ---- store ----

let widths: Widths | null = null;
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function getWidths(): Widths {
  if (!widths) {
    let raw: string | null = null;
    try {
      raw = storage()?.getItem(LAYOUT_KEY) ?? null;
    } catch {
      // blocked
    }
    widths = parseWidths(raw);
  }
  return widths;
}

export function setWidth(kind: WidthKind, value: number) {
  const next = { ...getWidths(), [kind]: clampWidth(kind, value) };
  if (next[kind] === getWidths()[kind]) return;
  widths = next;
  try {
    storage()?.setItem(LAYOUT_KEY, JSON.stringify(next));
  } catch {
    // not remembered
  }
  for (const l of listeners) l();
}

export function subscribeWidths(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
