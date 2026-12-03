/** Typed client for the slidesmith server API. */
export interface DeckStatus {
  hostPath: string;
  hasIndex: boolean;
  isEmpty: boolean;
  writable: boolean;
}

export interface Health {
  ok: boolean;
  version: string;
  /** Version of the bundled reveal.js. */
  reveal: string | null;
}

export interface DeckSource {
  html: string;
  version: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: { error?: string; message?: string; version?: string | null },
  ) {
    super(body.message ?? body.error ?? `HTTP ${status}`);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body ? { 'content-type': 'application/json' } : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}

export const api = {
  health: () => request<Health>('/api/health'),
  deck: () => request<DeckStatus>('/api/deck'),
  source: () => request<DeckSource>('/api/deck/source'),
  save: (html: string, baseVersion: string | null, force = false) =>
    request<{ version: string }>('/api/deck/source', {
      method: 'PUT',
      body: JSON.stringify({ html, baseVersion, force }),
    }),
  create: (title: string) =>
    request<DeckSource>('/api/deck/create', { method: 'POST', body: JSON.stringify({ title }) }),
  ensureLib: () => request<{ copied: number }>('/api/deck/lib', { method: 'POST' }),
  version: () => request<{ version: string | null }>('/api/deck/version'),
  uploadAsset: async (file: Blob, name: string) => {
    const res = await fetch('/api/assets', {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        'x-slidesmith-filename': encodeURIComponent(name),
      },
      body: file,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, body);
    return body as { path: string; reused: boolean };
  },
};

export type Api = typeof api;
