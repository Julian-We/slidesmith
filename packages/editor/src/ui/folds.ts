/** Folded inspector groups (by group id), remembered in the browser (Phase 9b). */
export const FOLDS_KEY = 'slidesmith.foldedGroups';

let folded: Set<string> | null = null;
let version = 0;
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function parseFolds(raw: string | null | undefined): Set<string> {
  try {
    const data: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(data) ? data.filter((v) => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
}

function load(): Set<string> {
  if (!folded) {
    let raw: string | null = null;
    try {
      raw = storage()?.getItem(FOLDS_KEY) ?? null;
    } catch {
      // blocked
    }
    folded = parseFolds(raw);
  }
  return folded;
}

export function isFolded(id: string): boolean {
  return load().has(id);
}

export function toggleFold(id: string) {
  const next = new Set(load());
  if (next.has(id)) next.delete(id);
  else next.add(id);
  folded = next;
  version++;
  try {
    if (next.size) storage()?.setItem(FOLDS_KEY, JSON.stringify([...next]));
    else storage()?.removeItem(FOLDS_KEY);
  } catch {
    // not remembered
  }
  for (const l of listeners) l();
}

export function subscribeFolds(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const foldsVersion = () => version;
