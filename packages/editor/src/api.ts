/** Typed client for the slidesmith server API. */
export interface DeckStatus {
  hostPath: string;
  hasIndex: boolean;
  writable: boolean;
}

export interface Health {
  ok: boolean;
  version: string;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const api = {
  health: () => getJson<Health>('/api/health'),
  deck: () => getJson<DeckStatus>('/api/deck'),
};
