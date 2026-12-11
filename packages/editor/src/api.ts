/** Typed client for the slidesmith server API. */
import type { BundledFont } from '@slidesmith/deck-core';
export interface DeckStatus {
  hostPath: string;
  hasIndex: boolean;
  isEmpty: boolean;
  writable: boolean;
}

export type LibFileStatus = 'missing' | 'current' | 'outdated' | 'edited' | 'different';

/** The deck's `lib/` compared with the files bundled with slidesmith (`GET /api/deck/lib`). */
export interface LibStatus {
  bundled: Record<string, string>;
  /** Versions recorded in the deck's lib/versions.json (null: none). */
  deck: Record<string, string> | null;
  /** Bundled files that aren't current in the deck (paths relative to lib/). */
  files: { path: string; status: Exclude<LibFileStatus, 'current'> }[];
  counts: Record<LibFileStatus, number>;
  fingerprint: string;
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

export interface TemplateFile {
  id: string;
  file: string;
  source: 'builtin' | 'user';
  html: string | null;
  error?: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: { error?: string; message?: string; version?: string | null; resetsAt?: number },
  ) {
    super(body.message ?? body.error ?? `HTTP ${status}`);
  }

  /** The server's error code (`conflict`, `no-permission`, `disk-full`, …). */
  get code(): string | undefined {
    return this.body.error;
  }
}

/**
 * The request never reached the server (it was stopped, e.g. Ctrl+C in the launcher's terminal).
 * A `TypeError` like the one `fetch` throws, so existing checks keep working.
 */
export class NetworkError extends TypeError {
  constructor() {
    super('Cannot reach the slidesmith server (it may have been stopped).');
  }
}

/** `fetch`, with network failures reported as `NetworkError` (aborts stay `AbortError`s). */
async function send(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    if (err instanceof TypeError) throw new NetworkError();
    throw err;
  }
}

export interface AiStatus {
  available: boolean;
  models: string[];
  defaultModel: string;
}

/** Error body of the AI routes. */
export interface AiErrorBody {
  error?: string;
  message?: string;
  resetsAt?: number;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await send(url, {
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
  create: (title: string, size?: { width: number; height: number }) =>
    request<DeckSource>('/api/deck/create', {
      method: 'POST',
      body: JSON.stringify({ title, ...(size ? { size } : {}) }),
    }),
  ensureLib: () => request<{ copied: number }>('/api/deck/lib', { method: 'POST' }),
  libStatus: () => request<LibStatus>('/api/deck/lib'),
  /** The fonts slidesmith ships (theme designer). */
  fonts: () => request<BundledFont[]>('/api/fonts'),
  /** Copy a bundled font into the deck's lib/fonts/ (missing files only). */
  addFont: (id: string) =>
    request<{ copied: number }>('/api/deck/lib/fonts', {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),
  updateLib: (replace: string[]) =>
    request<{ updateId: string | null; changed: number }>('/api/deck/lib/update', {
      method: 'POST',
      body: JSON.stringify({ replace }),
    }),
  restoreLib: (updateId: string, state: 'before' | 'after') =>
    request<{ restored: number }>('/api/deck/lib/restore', {
      method: 'POST',
      body: JSON.stringify({ updateId, state }),
    }),
  version: () => request<{ version: string | null }>('/api/deck/version'),
  customCss: () => request<{ css: string | null; version: string | null }>('/api/deck/custom-css'),
  saveCustomCss: (css: string, baseVersion: string | null, force = false) =>
    request<{ version: string }>('/api/deck/custom-css', {
      method: 'PUT',
      body: JSON.stringify({ css, baseVersion, force }),
    }),
  templates: () => request<TemplateFile[]>('/api/templates'),
  saveTemplate: (name: string, html: string, overwrite = false) =>
    request<{ id: string; file: string }>('/api/templates', {
      method: 'POST',
      body: JSON.stringify({ name, html, overwrite }),
    }),
  deleteTemplate: (id: string) =>
    request<unknown>(`/api/templates/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** Convert a PDF in assets/ to SVG; without `page`, a PDF with several pages returns `{ pages }`. */
  pdfToSvg: (path: string, page?: number) =>
    request<{ pages: number; path?: string }>('/api/assets/pdf-to-svg', {
      method: 'POST',
      body: JSON.stringify({ path, page }),
    }),
  aiStatus: () => request<AiStatus>('/api/ai/status'),
  /** Slide edit / new slide: the AI's raw answer (validated by the editor). */
  aiSlide: (body: Record<string, unknown>, signal?: AbortSignal) =>
    request<{ text: string }>('/api/ai/slide', {
      method: 'POST',
      body: JSON.stringify(body),
      signal,
    }),
  aiNotes: (body: Record<string, unknown>, signal?: AbortSignal) =>
    request<{ text: string }>('/api/ai/notes', {
      method: 'POST',
      body: JSON.stringify(body),
      signal,
    }),
  aiAnimation: (body: Record<string, unknown>, signal?: AbortSignal) =>
    request<{ result: unknown }>('/api/ai/animation', {
      method: 'POST',
      body: JSON.stringify(body),
      signal,
    }),
  uploadAsset: async (file: Blob, name: string) => {
    const res = await send('/api/assets', {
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
