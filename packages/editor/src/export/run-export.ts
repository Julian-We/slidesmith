/**
 * Phase 7 exports in the editor: deck files are read from `/deck/…` (the bundled runtime under
 * `/vendor/…` stands in for `lib/` files an older deck lacks), math is pre-rendered with the
 * vendored KaTeX, and the result is downloaded by the browser. Nothing is written to the deck.
 * PDF (Phase 8b-2) opens reveal's print view of the deck in a new tab.
 */
import {
  createZip,
  exportFolder,
  exportSingleFile,
  parseDeck,
  printDeck,
  type ExportLoader,
  type PrintOptions,
  type ExportWarning,
  type ExportedFile,
} from '@slidesmith/deck-core';
import { loadKatex } from '../katex';

const BUNDLED_LIB = /^lib\/(?:reveal|katex|svg-anim)\//;

function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

export const deckLoader: ExportLoader = async (path) => {
  const urls = [`/deck/${encodePath(path)}`];
  if (BUNDLED_LIB.test(path)) urls.push(`/vendor/${encodePath(path.slice('lib/'.length))}`);
  for (const url of urls) {
    const res = await fetch(url, { cache: 'no-store' });
    if (res.ok) {
      return {
        bytes: new Uint8Array(await res.arrayBuffer()),
        type: res.headers.get('content-type') ?? undefined,
      };
    }
  }
  return null;
};

type AutoRenderWindow = Window & {
  renderMathInElement?: (el: Element, options: Record<string, unknown>) => void;
};

let autoRender: Promise<void> | null = null;

/** KaTeX + its auto-render extension in the editor window (vendored copies). */
async function loadAutoRender(): Promise<NonNullable<AutoRenderWindow['renderMathInElement']>> {
  await loadKatex();
  const w = window as AutoRenderWindow;
  autoRender ??= new Promise<void>((resolve, reject) => {
    if (w.renderMathInElement) return resolve();
    const script = document.createElement('script');
    script.src = '/vendor/katex/dist/contrib/auto-render.min.js';
    script.onload = () => resolve();
    script.onerror = () => {
      autoRender = null;
      reject(new Error('KaTeX auto-render could not be loaded'));
    };
    document.head.append(script);
  });
  await autoRender;
  if (!w.renderMathInElement) throw new Error('KaTeX auto-render did not load');
  return w.renderMathInElement;
}

export type ExportKind = 'folder' | 'single' | 'pdf';
export type FileExportKind = Exclude<ExportKind, 'pdf'>;

export interface BuiltExport {
  kind: FileExportKind;
  /** Folder: deck-relative path → bytes. */
  files?: Map<string, Uint8Array>;
  /** Single file: the HTML. */
  html?: string;
  /** Total bytes (folder: before compression). */
  size: number;
  largest: ExportedFile[];
  warnings: ExportWarning[];
}

/** Collect an export of `html` (the deck as saved). */
export async function buildExport(kind: FileExportKind, html: string): Promise<BuiltExport> {
  const parser = new DOMParser();
  if (kind === 'folder') {
    const { files, warnings } = await exportFolder(html, parser, deckLoader);
    let size = 0;
    for (const bytes of files.values()) size += bytes.length;
    const largest = Array.from(files, ([path, bytes]) => ({ path, size: bytes.length }))
      .sort((a, b) => b.size - a.size)
      .slice(0, 3);
    return { kind, files, size, largest, warnings };
  }
  const render = await loadAutoRender().catch(() => null);
  const result = await exportSingleFile(html, parser, deckLoader, {
    renderMath: render ? (root, options) => render(root, options) : undefined,
  });
  return {
    kind,
    html: result.html,
    size: result.size,
    largest: result.largest,
    warnings: result.warnings,
  };
}

/** The blob to download: a zip with one top-level `<name>/` folder, or the HTML file. */
export async function exportBlob(built: BuiltExport, name: string): Promise<Blob> {
  if (built.kind === 'single') return new Blob([built.html ?? ''], { type: 'text/html' });
  const entries = Array.from(built.files ?? [], ([path, data]) => ({
    path: `${name}/${path}`,
    data,
  }));
  const parts = await createZip(entries);
  return new Blob(parts as BlobPart[], { type: 'application/zip' });
}

/**
 * PDF export: open a print copy of `html` (reveal's print view) in a new tab, which opens the
 * Print dialog when it is ready. Call it from a click handler (pop-up blockers). Throws for decks
 * that can't be printed.
 */
export function openPrintView(html: string, options: PrintOptions): 'opened' | 'blocked' {
  const doc = parseDeck(html, new DOMParser());
  const out = printDeck(doc, options, `${window.location.origin}/deck/`);
  const win = window.open('', '_blank');
  if (!win) return 'blocked';
  const url = URL.createObjectURL(new Blob([out], { type: 'text/html' }));
  win.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
  return 'opened';
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** A file name from the deck folder's name (letters, digits, `._ -`), else "slides". */
export function exportBaseName(hostPath: string | undefined): string {
  const base =
    (hostPath ?? '')
      .replace(/[/\\]+$/, '')
      .split(/[/\\]/)
      .pop() ?? '';
  return cleanBaseName(base) || 'slides';
}

export function cleanBaseName(name: string): string {
  return name
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}._ -]+/gu, '-')
    .replace(/^[.\s-]+|[.\s]+$/g, '')
    .slice(0, 80);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
