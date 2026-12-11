/**
 * The editor's light/dark appearance (never the slides): follow the system, or force light or
 * dark. Stored in the browser; applied as `data-appearance` on `<html>`, which the CSS tokens read.
 */
export type Appearance = 'system' | 'light' | 'dark';

export const APPEARANCE_KEY = 'slidesmith.appearance';

export function parseAppearance(value: string | null | undefined): Appearance {
  return value === 'light' || value === 'dark' ? value : 'system';
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function storage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // storage blocked
  }
}

export function storedAppearance(store: StorageLike | null = storage()): Appearance {
  try {
    return parseAppearance(store?.getItem(APPEARANCE_KEY));
  } catch {
    return 'system';
  }
}

const listeners = new Set<() => void>();
let current: Appearance = 'system';
let media: MediaQueryList | null = null;

function systemDark(): boolean {
  return media?.matches ?? false;
}

/** True when the editor is shown dark right now (forced, or the system is dark). */
export function isDark(): boolean {
  return current === 'dark' || (current === 'system' && systemDark());
}

export function getAppearance(): Appearance {
  return current;
}

function apply(root: HTMLElement) {
  if (current === 'system') root.removeAttribute('data-appearance');
  else root.setAttribute('data-appearance', current);
}

function notify() {
  for (const l of listeners) l();
}

/** Read the stored choice, apply it and follow system changes. Call once before rendering. */
export function initAppearance(root: HTMLElement = document.documentElement) {
  current = storedAppearance();
  if (!media && typeof matchMedia === 'function') {
    media = matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', notify);
  }
  apply(root);
}

export function setAppearance(next: Appearance, root: HTMLElement = document.documentElement) {
  current = next;
  const store = storage();
  try {
    if (next === 'system') store?.removeItem(APPEARANCE_KEY);
    else store?.setItem(APPEARANCE_KEY, next);
  } catch {
    // not remembered
  }
  apply(root);
  notify();
}

/** Called on every change of the shown appearance (own choice or system). */
export function onAppearanceChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
