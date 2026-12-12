/**
 * Single-key hotkeys for panels and tools (Phase 9b), editable in the Keyboard shortcuts dialog.
 * Only the user's changes are stored (`slidesmith.hotkeys`), so new defaults reach everyone who
 * didn't touch that action. Keys are normalised strings: a letter (`'r'`, as printed on the key),
 * a digit (`'1'`, by the physical key so AZERTY works), each optionally with `'shift+'`.
 */
import { SHAPE_PRESETS } from '@slidesmith/deck-core';

export type PanelId = 'design' | 'animate' | 'layers' | 'setup' | 'ai' | 'theme' | 'css' | 'html';
export type HotkeyGroup = 'panels' | 'insert' | 'shapes';

export interface HotkeyAction {
  id: string;
  label: string;
  group: HotkeyGroup;
  default: string | null;
}

export const PANEL_LABELS: Record<PanelId, string> = {
  design: 'Design',
  animate: 'Animate',
  layers: 'Layers',
  setup: 'Setup',
  ai: 'AI',
  theme: 'Theme',
  css: 'Custom CSS',
  html: 'Edit HTML',
};

const PANEL_ORDER: PanelId[] = [
  'design',
  'animate',
  'layers',
  'setup',
  'ai',
  'theme',
  'css',
  'html',
];

const SHAPE_DEFAULTS: Record<string, string> = {
  rect: 'r',
  ellipse: 'o',
  line: 'l',
  arrow: 'a',
  pen: 'p',
  freehand: 'f',
};

export const HOTKEY_ACTIONS: readonly HotkeyAction[] = [
  ...PANEL_ORDER.map((p, i) => ({
    id: `panel:${p}`,
    label: PANEL_LABELS[p],
    group: 'panels' as const,
    default: String(i + 1),
  })),
  { id: 'insert:text', label: 'Text box', group: 'insert', default: 't' },
  { id: 'insert:image', label: 'Image…', group: 'insert', default: 'i' },
  { id: 'insert:shape-menu', label: 'Shape menu', group: 'insert', default: 's' },
  { id: 'insert:math', label: 'Math', group: 'insert', default: 'm' },
  { id: 'insert:code', label: 'Code', group: 'insert', default: 'k' },
  {
    id: 'insert:image-placeholder',
    label: 'Image placeholder (templates)',
    group: 'insert',
    default: null,
  },
  ...[
    ...SHAPE_PRESETS.filter((p) => !('group' in p)).map((p) => ({ id: p.id, label: p.label })),
    { id: 'pen', label: 'Pen' },
    { id: 'freehand', label: 'Freehand' },
    ...SHAPE_PRESETS.filter((p) => 'group' in p).map((p) => ({ id: p.id, label: p.label })),
    { id: 'highlight', label: 'Highlighter' },
  ].map((t) => ({
    id: `shape:${t.id}`,
    label: t.label,
    group: 'shapes' as const,
    default: SHAPE_DEFAULTS[t.id] ?? null,
  })),
];

export const HOTKEYS_KEY = 'slidesmith.hotkeys';

export type Keymap = Readonly<Record<string, string | null>>;
type Overrides = Record<string, string | null>;

const isKey = (v: unknown): v is string =>
  typeof v === 'string' && /^(shift\+)?(\p{L}|[0-9])$/u.test(v);

/** Stored overrides, ignoring unknown actions and malformed keys. */
export function parseOverrides(raw: string | null | undefined): Overrides {
  if (!raw) return {};
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== 'object') return {};
    const out: Overrides = {};
    for (const a of HOTKEY_ACTIONS) {
      const v = (data as Record<string, unknown>)[a.id];
      if (v === null || isKey(v)) out[a.id] = v;
    }
    return out;
  } catch {
    return {};
  }
}

/** Defaults with overrides applied; a key appears at most once (the override wins). */
export function buildKeymap(overrides: Overrides): Keymap {
  const map: Record<string, string | null> = {};
  for (const a of HOTKEY_ACTIONS) map[a.id] = a.id in overrides ? overrides[a.id]! : a.default;
  const owner = new Map<string, string>();
  for (const a of HOTKEY_ACTIONS) {
    const k = map[a.id];
    if (!k) continue;
    const prev = owner.get(k);
    if (prev === undefined) owner.set(k, a.id);
    else if (a.id in overrides && !(prev in overrides)) {
      map[prev] = null;
      owner.set(k, a.id);
    } else map[a.id] = null;
  }
  return map;
}

/** The overrides after binding `key` to `id` (another action with that key loses it). */
export function withBinding(overrides: Overrides, id: string, key: string | null): Overrides {
  const current = buildKeymap(overrides);
  const next: Overrides = { ...overrides };
  if (key) {
    for (const a of HOTKEY_ACTIONS) if (a.id !== id && current[a.id] === key) next[a.id] = null;
  }
  next[id] = key;
  // Drop overrides that equal the default (keeps the stored object small).
  for (const a of HOTKEY_ACTIONS) if (a.id in next && next[a.id] === a.default) delete next[a.id];
  return next;
}

/** The action that uses `key`, if any. */
export function actionForKey(map: Keymap, key: string): string | null {
  for (const a of HOTKEY_ACTIONS) if (map[a.id] === key) return a.id;
  return null;
}

interface KeyLike {
  key: string;
  code: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

/** The normalised key of an event, or null for anything that can't be a hotkey. */
export function eventKey(e: KeyLike): string | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
  let base: string | null = null;
  if (digit) base = digit[1]!;
  else if (e.key.length === 1 && /\p{L}/u.test(e.key)) base = e.key.toLowerCase();
  if (!base) return null;
  return e.shiftKey ? `shift+${base}` : base;
}

/** "⇧R", "1". */
export function formatKey(key: string | null | undefined): string {
  if (!key) return '';
  const shift = key.startsWith('shift+');
  const base = shift ? key.slice(6) : key;
  return `${shift ? '⇧' : ''}${base.toUpperCase()}`;
}

// ---- store ----

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

let overrides: Overrides | null = null;
let keymap: Keymap | null = null;
const listeners = new Set<() => void>();

function load(): Overrides {
  if (!overrides) {
    let raw: string | null = null;
    try {
      raw = storage()?.getItem(HOTKEYS_KEY) ?? null;
    } catch {
      // blocked
    }
    overrides = parseOverrides(raw);
  }
  return overrides;
}

export function getKeymap(): Keymap {
  return (keymap ??= buildKeymap(load()));
}

function save(next: Overrides) {
  overrides = next;
  keymap = buildKeymap(next);
  try {
    const s = storage();
    if (Object.keys(next).length) s?.setItem(HOTKEYS_KEY, JSON.stringify(next));
    else s?.removeItem(HOTKEYS_KEY);
  } catch {
    // not remembered
  }
  for (const l of listeners) l();
}

export function setHotkey(id: string, key: string | null) {
  save(withBinding(load(), id, key));
}

export function resetHotkeys() {
  save({});
}

export function subscribeHotkeys(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The key shown in tooltips for an action ("" when unassigned). */
export function shortcutFor(id: string, map: Keymap = getKeymap()): string | undefined {
  return formatKey(map[id]) || undefined;
}
