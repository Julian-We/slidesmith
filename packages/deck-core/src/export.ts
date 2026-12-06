/**
 * Export a deck (Phase 7): an offline folder with only the files the deck uses, or one HTML file
 * with everything inlined. Pure and isomorphic: files are read through an injected loader (the
 * editor fetches `/deck/…`, falling back to the bundled runtime for `lib/…`), math rendering is
 * injected too (the editor has KaTeX). The deck itself is never changed.
 */
import { parseDeck, serializeDeck, type DomParserLike } from './deck';
import {
  findRevealAssets,
  revealAssetStatus,
  rewriteRevealAssets,
  BUNDLED_REVEAL_DIR,
} from './reveal-assets';
import { katexConfig, mathPluginKind, removePlugins } from './reveal-init';

export interface LoadedFile {
  bytes: Uint8Array;
  /** Content type reported by the source, used when the extension is unknown. */
  type?: string;
}
/** Read a deck-relative path (decoded, `/`-separated); null when it doesn't exist. */
export type ExportLoader = (path: string) => Promise<LoadedFile | null>;

export type ExportWarningKind =
  /** An http(s) URL: kept, needs internet. */
  | 'external'
  /** A path outside the deck folder: can't be read, kept as is. */
  | 'outside'
  /** A local file that doesn't exist: skipped. */
  | 'missing'
  /** A file the single-file export can't inline (iframe, markdown, background video). */
  | 'not-inlined'
  /** The math plugin loads KaTeX from the internet. */
  | 'math-online'
  /** The math plugin couldn't be removed after pre-rendering (it then fails to load its files). */
  | 'math-plugin-kept'
  /** A reveal.js theme/plugin without a bundled equivalent, still loaded from its old place. */
  | 'reveal-unbundled'
  /** The single file is very large. */
  | 'large';

export interface ExportWarning {
  kind: ExportWarningKind;
  /** The URL as written, or a size for `large`. */
  detail: string;
}

export interface ExportedFile {
  path: string;
  size: number;
}

export interface FolderExport {
  /** Deck-relative paths (index.html first) → bytes. */
  files: Map<string, Uint8Array>;
  warnings: ExportWarning[];
}

export interface SingleFileExport {
  html: string;
  /** UTF-8 size of `html` in bytes. */
  size: number;
  /** The largest inlined files, biggest first (at most 3). */
  largest: ExportedFile[];
  warnings: ExportWarning[];
}

/** Render math in `root` (the slides container) with these KaTeX auto-render options. */
export type RenderMath = (root: Element, options: Record<string, unknown>) => void | Promise<void>;

/** Above this size the single-file export warns (and suggests the folder export). */
export const SINGLE_FILE_WARN_BYTES = 25 * 1024 * 1024;

/** reveal.js 6 KaTeX plugin defaults (plugin/math.js), merged with the deck's `katex` option. */
export const KATEX_RENDER_DEFAULTS: Record<string, unknown> = {
  delimiters: [
    { left: '$$', right: '$$', display: true },
    { left: '$', right: '$', display: false },
    { left: '\\(', right: '\\)', display: false },
    { left: '\\[', right: '\\]', display: true },
  ],
  ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'],
};

/** The KaTeX stylesheet of the bundled runtime (the renderer in the editor is that version). */
export const KATEX_CSS = 'lib/katex/dist/katex.min.css';

// ---- URLs ----

export type ResolvedUrl =
  { type: 'local'; path: string } | { type: 'external' } | { type: 'outside' } | { type: 'ignore' };

/** Resolve a URL written in a file at `baseDir` ('' = deck root, else ending in '/'). */
export function resolveDeckUrl(url: string, baseDir = ''): ResolvedUrl {
  const s = url.trim();
  if (!s || s.startsWith('#')) return { type: 'ignore' };
  if (/^(?:https?:)?\/\//i.test(s)) return { type: 'external' };
  if (/^file:/i.test(s)) return { type: 'outside' };
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return { type: 'ignore' }; // data:, blob:, mailto:, …
  if (s.startsWith('/')) return { type: 'outside' };
  const raw = s.replace(/[?#].*$/, '');
  if (!raw) return { type: 'ignore' };
  const parts: string[] = [];
  for (const seg of `${baseDir}${raw}`.split('/')) {
    let part = seg;
    try {
      part = decodeURIComponent(seg);
    } catch {
      // keep the raw segment
    }
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return { type: 'outside' };
      parts.pop();
    } else parts.push(part);
  }
  return parts.length ? { type: 'local', path: parts.join('/') } : { type: 'ignore' };
}

function dirOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i + 1);
}

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  json: 'application/json',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  eot: 'application/vnd.ms-fontobject',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  ogg: 'audio/ogg',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  vtt: 'text/vtt',
  html: 'text/html',
  htm: 'text/html',
  md: 'text/markdown',
  pdf: 'application/pdf',
};

export function mimeType(path: string, fallback?: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  return (ext && MIME[ext]) || fallback?.split(';')[0]?.trim() || 'application/octet-stream';
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function dataUri(type: string, bytes: Uint8Array): string {
  return `data:${type};base64,${toBase64(bytes)}`;
}

// ---- CSS ----

const CSS_COMMENT = /\/\*[\s\S]*?\*\//g;
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]*))\s*\)/gi;
const CSS_IMPORT_STRING = /@import\s+(?:"([^"]*)"|'([^']*)')/gi;

/** Apply `fn` to the parts of a stylesheet outside comments. */
function outsideComments(css: string, fn: (part: string) => string): string {
  let out = '';
  let last = 0;
  for (const m of css.matchAll(CSS_COMMENT)) {
    out += fn(css.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + fn(css.slice(last));
}

/** URLs referenced by a stylesheet (`url()` and `@import "…"`), outside comments. */
export function cssUrls(css: string): string[] {
  const urls: string[] = [];
  outsideComments(css, (part) => {
    for (const m of part.matchAll(CSS_URL)) urls.push(m[1] ?? m[2] ?? m[3] ?? '');
    for (const m of part.matchAll(CSS_IMPORT_STRING)) urls.push(m[1] ?? m[2] ?? '');
    return part;
  });
  return urls;
}

/**
 * Replace the URLs of a stylesheet: `replace(url)` returns the new URL or null to keep it.
 * `@import "x"` becomes `@import url("…")` when replaced.
 */
export function rewriteCssUrls(css: string, replace: (url: string) => string | null): string {
  return outsideComments(css, (part) =>
    part
      .replace(CSS_IMPORT_STRING, (all, a?: string, b?: string) => {
        const next = replace(a ?? b ?? '');
        return next === null ? all : `@import url("${next}")`;
      })
      .replace(CSS_URL, (all, a?: string, b?: string, c?: string) => {
        const next = replace(a ?? b ?? c ?? '');
        return next === null ? all : `url("${next}")`;
      }),
  );
}

// ---- references in the document ----

type SiteKind =
  /** A stylesheet (followed recursively). */
  | 'css'
  /** Any other file, inlined as a data URI in the single file. */
  | 'file'
  /** A file the single file can't inline (kept as a path there, copied in the folder export). */
  | 'keep';

interface AttrSite {
  el: Element;
  attr: string;
  kind: SiteKind;
  /** How the attribute holds URLs. */
  form: 'url' | 'srcset' | 'list' | 'bg-image';
}

const ATTR_SITES: [selector: string, attr: string, kind: SiteKind, form?: AttrSite['form']][] = [
  ['script[src]', 'src', 'file'],
  ['img[src]', 'src', 'file'],
  ['img[data-src]', 'data-src', 'file'],
  ['img[srcset]', 'srcset', 'file', 'srcset'],
  ['source[src]', 'src', 'file'],
  ['source[data-src]', 'data-src', 'file'],
  ['source[srcset]', 'srcset', 'file', 'srcset'],
  ['video[src]', 'src', 'file'],
  ['video[data-src]', 'data-src', 'file'],
  ['video[poster]', 'poster', 'file'],
  ['audio[src]', 'src', 'file'],
  ['audio[data-src]', 'data-src', 'file'],
  ['track[src]', 'src', 'file'],
  ['embed[src]', 'src', 'file'],
  ['object[data]', 'data', 'file'],
  ['iframe[src]', 'src', 'keep'],
  ['iframe[data-src]', 'data-src', 'keep'],
  ['[data-background-image]', 'data-background-image', 'file', 'bg-image'],
  ['[data-background-video]', 'data-background-video', 'keep', 'list'],
  ['[data-background-iframe]', 'data-background-iframe', 'keep'],
  ['[data-markdown]', 'data-markdown', 'keep'],
];

function attrSites(doc: Document): AttrSite[] {
  const sites: AttrSite[] = [];
  for (const link of Array.from(doc.querySelectorAll('link[href]'))) {
    const rel = (link.getAttribute('rel') ?? '').toLowerCase().split(/\s+/);
    if (rel.includes('stylesheet'))
      sites.push({ el: link, attr: 'href', kind: 'css', form: 'url' });
    else if (rel.some((r) => r.includes('icon'))) {
      sites.push({ el: link, attr: 'href', kind: 'file', form: 'url' });
    }
  }
  for (const [selector, attr, kind, form = 'url'] of ATTR_SITES) {
    for (const el of Array.from(doc.querySelectorAll(selector)))
      sites.push({ el, attr, kind, form });
  }
  // SVG <image>/<use>/<feImage> (href or xlink:href).
  for (const el of Array.from(doc.querySelectorAll('image, use, feImage, feimage'))) {
    for (const attr of ['href', 'xlink:href']) {
      const v = el.getAttribute(attr);
      if (v === null || v.trim().startsWith('#')) continue;
      sites.push({ el, attr, kind: el.localName === 'use' ? 'keep' : 'file', form: 'url' });
    }
  }
  return sites;
}

/** The URLs written in one attribute site. */
function siteUrls(site: AttrSite): string[] {
  const v = site.el.getAttribute(site.attr) ?? '';
  if (site.form === 'srcset') {
    return v
      .split(',')
      .map((c) => c.trim().split(/\s+/)[0] ?? '')
      .filter(Boolean);
  }
  if (site.form === 'list') return v.split(',').map((s) => s.trim());
  if (site.form === 'bg-image') {
    if (/^data:/i.test(v.trim())) return [];
    // reveal.js decodes each comma-separated entry with decodeURI.
    return v.split(',').map((s) => {
      try {
        return encodeURI(decodeURI(s.trim()));
      } catch {
        return s.trim();
      }
    });
  }
  return [v];
}

/** Inline CSS in the document: `<style>` elements and `style` attributes. */
function cssSites(doc: Document): { node: Element; attr: 'style' | null }[] {
  return [
    ...Array.from(doc.querySelectorAll('style')).map((node) => ({ node, attr: null })),
    ...Array.from(doc.querySelectorAll('[style]')).map((node) => ({
      node,
      attr: 'style' as const,
    })),
  ];
}

function cssTextOf(site: { node: Element; attr: 'style' | null }): string {
  return site.attr ? (site.node.getAttribute(site.attr) ?? '') : (site.node.textContent ?? '');
}

/** KaTeX files the math plugin loads from `katex.local`. */
function katexFiles(local: string, extensions: unknown): { path: string; kind: SiteKind }[] {
  const base = local.replace(/\/+$/, '');
  const files: { path: string; kind: SiteKind }[] = [
    { path: `${base}/dist/katex.min.css`, kind: 'css' },
    { path: `${base}/dist/katex.min.js`, kind: 'file' },
    { path: `${base}/dist/contrib/auto-render.min.js`, kind: 'file' },
  ];
  if (Array.isArray(extensions) && extensions.includes('mhchem')) {
    files.push({ path: `${base}/dist/contrib/mhchem.min.js`, kind: 'file' });
  }
  return files;
}

// ---- shared state ----

class Ctx {
  readonly warnings: ExportWarning[] = [];
  private readonly seen = new Set<string>();
  private readonly cache = new Map<string, Promise<LoadedFile | null>>();
  constructor(private readonly loader: ExportLoader) {}

  warn(kind: ExportWarningKind, detail: string): void {
    const key = `${kind}\n${detail}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.warnings.push({ kind, detail });
  }

  load(path: string): Promise<LoadedFile | null> {
    let p = this.cache.get(path);
    if (!p) {
      p = this.loader(path).catch(() => null);
      this.cache.set(path, p);
    }
    return p;
  }

  /** Classify a URL; warns for external and outside ones. */
  resolve(url: string, baseDir: string): string | null {
    const r = resolveDeckUrl(url, baseDir);
    if (r.type === 'external') {
      this.warn('external', url.trim());
      return null;
    }
    if (r.type === 'outside') {
      this.warn('outside', url.trim());
      return null;
    }
    return r.type === 'local' ? r.path : null;
  }
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** The export copy: a fresh parse, with reveal.js from a CDN pointed at the bundled `lib/reveal/`. */
function exportCopy(
  html: string,
  parser: DomParserLike,
  ctx: Ctx,
): { doc: Document; swapped: boolean } {
  const doc = parseDeck(html, parser);
  const assets = findRevealAssets(doc);
  if (revealAssetStatus(assets) !== 'external') return { doc, swapped: false };
  for (const skipped of rewriteRevealAssets(assets, BUNDLED_REVEAL_DIR)) {
    ctx.warn('reveal-unbundled', skipped.url);
  }
  return { doc, swapped: true };
}

function checkMath(doc: Document, ctx: Ctx): { local: string; extensions: unknown } | null {
  const kind = mathPluginKind(doc);
  if (kind === 'other') ctx.warn('math-online', 'MathJax');
  if (kind !== 'katex') return null;
  const config = katexConfig(doc) ?? {};
  const local = typeof config.local === 'string' ? config.local : null;
  if (!local) {
    ctx.warn('math-online', 'KaTeX');
    return null;
  }
  return { local, extensions: config.extensions };
}

// ---- folder export ----

/**
 * Collect the files of an offline folder: `index.html` (as saved, unless reveal.js had to be
 * pointed at the bundled copy) plus every local file the HTML and its stylesheets reference.
 */
export async function exportFolder(
  html: string,
  parser: DomParserLike,
  loader: ExportLoader,
): Promise<FolderExport> {
  const ctx = new Ctx(loader);
  const { doc, swapped } = exportCopy(html, parser, ctx);
  const files = new Map<string, Uint8Array>();
  files.set('index.html', encoder.encode(swapped ? serializeDeck(doc) : html));

  const queue: { path: string; kind: SiteKind }[] = [];
  const add = (url: string, baseDir: string, kind: SiteKind) => {
    const path = ctx.resolve(url, baseDir);
    if (path) queue.push({ path, kind: kind === 'css' || /\.css$/i.test(path) ? 'css' : kind });
  };
  for (const site of attrSites(doc)) for (const url of siteUrls(site)) add(url, '', site.kind);
  for (const site of cssSites(doc))
    for (const url of cssUrls(cssTextOf(site))) add(url, '', 'file');
  const math = checkMath(doc, ctx);
  if (math) {
    for (const f of katexFiles(math.local, math.extensions)) {
      const path = ctx.resolve(f.path, '');
      if (path) queue.push({ path, kind: f.kind });
    }
  }

  while (queue.length) {
    const { path, kind } = queue.shift()!;
    if (files.has(path)) continue;
    const file = await ctx.load(path);
    if (!file) {
      ctx.warn('missing', path);
      continue;
    }
    files.set(path, file.bytes);
    if (kind === 'css') {
      for (const url of cssUrls(decoder.decode(file.bytes))) add(url, dirOf(path), 'file');
    }
  }
  return { files, warnings: ctx.warnings };
}

// ---- single file ----

class Inliner {
  readonly sizes = new Map<string, number>();
  constructor(private readonly ctx: Ctx) {}

  /** A data URI for a local file, or null (missing / not local: keep the URL). */
  async file(url: string, baseDir: string): Promise<string | null> {
    const path = this.ctx.resolve(url, baseDir);
    if (!path) return null;
    if (/\.css$/i.test(path)) {
      const css = await this.stylesheet(path);
      return css === null ? null : dataUri('text/css;charset=utf-8', encoder.encode(css));
    }
    const file = await this.ctx.load(path);
    if (!file) {
      this.ctx.warn('missing', path);
      return null;
    }
    this.sizes.set(path, file.bytes.length);
    return dataUri(mimeType(path, file.type), file.bytes);
  }

  /** A stylesheet with its URLs inlined (recursively), or null if it is missing. */
  async stylesheet(path: string, depth = 0): Promise<string | null> {
    const file = await this.ctx.load(path);
    if (!file) {
      this.ctx.warn('missing', path);
      return null;
    }
    this.sizes.set(path, file.bytes.length);
    const css = decoder.decode(file.bytes);
    return depth > 8 ? css : this.css(css, dirOf(path), depth);
  }

  /** CSS text with its URLs replaced by data URIs. */
  async css(css: string, baseDir: string, depth = 0): Promise<string> {
    const map = new Map<string, string | null>();
    for (const url of cssUrls(css)) {
      if (map.has(url)) continue;
      const path = this.ctx.resolve(url, baseDir);
      if (path && /\.css$/i.test(path)) {
        const inner = await this.stylesheet(path, depth + 1);
        map.set(
          url,
          inner === null ? null : dataUri('text/css;charset=utf-8', encoder.encode(inner)),
        );
      } else map.set(url, path ? await this.file(url, baseDir) : null);
    }
    return rewriteCssUrls(css, (url) => map.get(url) ?? null);
  }
}

/** Keep `</style` out of an inline stylesheet (it would end the element). */
function safeStyleText(css: string): string {
  return css.replace(/<\/(style)/gi, '<\\/$1');
}

/**
 * Build one self-contained HTML file: stylesheets inlined as `<style>`, scripts as data-URI
 * `src`s (keeps their order, no escaping pitfalls), images/media/fonts as data URIs. KaTeX math is
 * pre-rendered (the math plugin loads its files by path, which one file can't provide) and the
 * plugin removed from the copy.
 */
export async function exportSingleFile(
  html: string,
  parser: DomParserLike,
  loader: ExportLoader,
  options: { renderMath?: RenderMath } = {},
): Promise<SingleFileExport> {
  const ctx = new Ctx(loader);
  const inliner = new Inliner(ctx);
  const { doc } = exportCopy(html, parser, ctx);

  // Math: pre-render, add the KaTeX stylesheet, remove the plugin.
  const math = mathPluginKind(doc);
  if (math === 'other') ctx.warn('math-online', 'MathJax');
  const slides = doc.querySelector('.reveal .slides');
  if (math === 'katex' && options.renderMath && slides) {
    const config = katexConfig(doc) ?? {};
    const renderOptions: Record<string, unknown> = { ...KATEX_RENDER_DEFAULTS, ...config };
    delete renderOptions.local;
    delete renderOptions.version;
    delete renderOptions.extensions;
    await options.renderMath(slides, renderOptions);
    const removed = removePlugins(doc, ['math']);
    if (!removed.ok) ctx.warn('math-plugin-kept', removed.reason);
    if (slides.querySelector('.katex')) {
      const css = await inliner.stylesheet(KATEX_CSS);
      if (css !== null) {
        const style = doc.createElement('style');
        style.setAttribute('data-ss-export', 'katex');
        style.textContent = safeStyleText(css);
        const links = doc.head.querySelectorAll('link[rel~="stylesheet"], style');
        const last = links[links.length - 1];
        if (last) last.after(doc.createTextNode('\n'), style);
        else doc.head.append(style);
      }
    }
  } else if (math === 'katex') {
    checkMath(doc, ctx);
  }

  // Inline CSS (before stylesheet links become <style> elements, which are already inlined).
  for (const site of cssSites(doc)) {
    if (site.node.hasAttribute('data-ss-export')) continue;
    const text = cssTextOf(site);
    if (!/url\(|@import/i.test(text)) continue;
    const next = await inliner.css(text, '');
    if (site.attr) site.node.setAttribute(site.attr, next);
    else site.node.textContent = safeStyleText(next);
  }

  for (const site of attrSites(doc)) {
    const { el, attr } = site;
    const value = el.getAttribute(attr) ?? '';
    if (site.kind === 'keep') {
      for (const url of siteUrls(site)) {
        if (ctx.resolve(url, '')) ctx.warn('not-inlined', url.trim());
      }
      continue;
    }
    if (site.kind === 'css') {
      const path = ctx.resolve(value, '');
      if (!path) continue;
      const css = await inliner.stylesheet(path);
      if (css === null) continue;
      const style = doc.createElement('style');
      for (const a of Array.from(el.attributes)) {
        if (
          !['rel', 'href', 'type', 'crossorigin', 'integrity', 'referrerpolicy'].includes(a.name)
        ) {
          style.setAttribute(a.name, a.value);
        }
      }
      style.setAttribute('data-ss-href', value);
      style.textContent = safeStyleText(css);
      el.replaceWith(style);
      continue;
    }
    if (site.form === 'srcset') {
      const parts: string[] = [];
      for (const candidate of value.split(',')) {
        const [url = '', ...descriptor] = candidate.trim().split(/\s+/);
        const data = url ? await inliner.file(url, '') : null;
        parts.push([data ?? url, ...descriptor].join(' '));
      }
      el.setAttribute(attr, parts.join(', '));
      continue;
    }
    const urls = siteUrls(site);
    if (site.form === 'bg-image' && urls.length !== 1) continue; // data: already, or several
    const data = await inliner.file(urls[0] ?? value, '');
    if (data) el.setAttribute(attr, data);
  }

  const out = serializeDeck(doc);
  const size = encoder.encode(out).length;
  const largest = Array.from(inliner.sizes, ([path, n]) => ({ path, size: n }))
    .sort((a, b) => b.size - a.size)
    .slice(0, 3);
  if (size > SINGLE_FILE_WARN_BYTES) ctx.warn('large', String(size));
  return { html: out, size, largest, warnings: ctx.warnings };
}
