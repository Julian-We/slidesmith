/**
 * Find a deck's reveal.js `<link>`/`<script>` references and, if the user agrees, point them at the
 * bundled copy in `lib/reveal/`. Only these attributes are changed, nothing else in the document.
 *
 * Detection starts from the core files (`reveal.css`, `reveal.js`, `reveal.min.js`). Themes,
 * `reset.css` and plugins count as reveal assets only when they live next to a core file (the same
 * folder, or its parent when the core file is in `dist/`, as in reveal.js 4/5), so an unrelated
 * `reset.css` or `theme/foo.css` of the user's is never touched.
 */

export const BUNDLED_REVEAL_DIR = 'lib/reveal/';

/** Built-in themes of the bundled reveal.js (6.0.2). */
export const REVEAL_THEMES = [
  'beige',
  'black',
  'black-contrast',
  'blood',
  'dracula',
  'league',
  'moon',
  'night',
  'serif',
  'simple',
  'sky',
  'solarized',
  'white',
  'white-contrast',
] as const;
export const REVEAL_PLUGINS = ['highlight', 'markdown', 'math', 'notes', 'search', 'zoom'] as const;
const HIGHLIGHT_STYLES = ['monokai', 'zenburn'];

export interface RevealAsset {
  element: Element;
  attr: 'href' | 'src';
  url: string;
  /** Path inside the bundled reveal folder, e.g. `theme/white.css`, or null if there is no match. */
  localPath: string | null;
}

export type RevealAssetStatus =
  /** All references already point at `lib/reveal/`. */
  | 'bundled'
  /** At least one reference points elsewhere (CDN, node_modules, other folder). */
  | 'external'
  /** No reveal.js core file found. */
  | 'none';

function stripQuery(url: string): string {
  return url.replace(/[?#].*$/, '');
}

function references(doc: Document): { element: Element; attr: 'href' | 'src'; url: string }[] {
  const refs: { element: Element; attr: 'href' | 'src'; url: string }[] = [];
  for (const el of Array.from(doc.querySelectorAll('link[href], script[src]'))) {
    if (el.localName === 'link' && !/\bstylesheet\b/i.test(el.getAttribute('rel') ?? '')) continue;
    const attr = el.localName === 'link' ? 'href' : 'src';
    refs.push({ element: el, attr, url: el.getAttribute(attr) ?? '' });
  }
  return refs;
}

const CORE = /^(.*?)(reveal(?:\.min)?\.(?:css|js))$/;

export function findRevealAssets(doc: Document): RevealAsset[] {
  const refs = references(doc);
  const bases = new Set<string>();
  for (const ref of refs) {
    const m = CORE.exec(stripQuery(ref.url));
    if (!m) continue;
    const dir = m[1]!;
    if (dir !== '' && !dir.endsWith('/')) continue; // e.g. "myreveal.css"
    bases.add(dir);
    if (/(^|\/)dist\/$/.test(dir)) bases.add(dir.replace(/dist\/$/, ''));
  }
  if (bases.size === 0) return [];

  const assets: RevealAsset[] = [];
  for (const ref of refs) {
    const path = stripQuery(ref.url);
    let rest: string | null = null;
    // Prefer the longest matching base so "dist/" wins over its parent.
    for (const base of Array.from(bases).sort((a, b) => b.length - a.length)) {
      if (path.startsWith(base)) {
        rest = path.slice(base.length);
        break;
      }
    }
    if (rest === null) continue;
    const local = localPathFor(rest);
    if (local === undefined) continue; // not a reveal asset
    assets.push({ ...ref, localPath: local });
  }
  return assets;
}

/** Map a path relative to the reveal folder to the bundled layout; undefined = not reveal's. */
function localPathFor(rest: string): string | null | undefined {
  let m: RegExpExecArray | null;
  if ((m = /^reveal(?:\.min)?\.(css|js)$/.exec(rest))) return `reveal.${m[1]}`;
  if (rest === 'reset.css') return 'reset.css';
  if ((m = /^(?:css\/)?theme\/([a-z0-9-]+)\.css$/.exec(rest))) {
    return (REVEAL_THEMES as readonly string[]).includes(m[1]!) ? `theme/${m[1]}.css` : null;
  }
  if ((m = /^plugin\/highlight\/([a-z0-9-]+)\.css$/.exec(rest))) {
    return HIGHLIGHT_STYLES.includes(m[1]!) ? `plugin/highlight/${m[1]}.css` : null;
  }
  if ((m = /^plugin\/(?:([a-z]+)\/)?([a-z]+)(?:\.min)?\.(?:esm\.)?js$/.exec(rest))) {
    const name = m[2]!;
    if (m[1] && m[1] !== name) return undefined;
    return (REVEAL_PLUGINS as readonly string[]).includes(name) ? `plugin/${name}.js` : null;
  }
  return undefined;
}

export function revealAssetStatus(assets: readonly RevealAsset[]): RevealAssetStatus {
  if (!assets.some((a) => a.localPath === 'reveal.js' || a.localPath === 'reveal.css')) {
    return 'none';
  }
  const bundled = (a: RevealAsset) =>
    a.localPath !== null &&
    stripQuery(a.url).replace(/^\.\//, '') === `${BUNDLED_REVEAL_DIR}${a.localPath}`;
  return assets.every(bundled) ? 'bundled' : 'external';
}

/**
 * Point every matched asset at `prefix + localPath`. Assets without a bundled equivalent (unknown
 * theme or plugin) are left unchanged and returned, so the UI can mention them.
 */
export function rewriteRevealAssets(assets: readonly RevealAsset[], prefix: string): RevealAsset[] {
  const skipped: RevealAsset[] = [];
  for (const asset of assets) {
    if (asset.localPath === null) {
      skipped.push(asset);
      continue;
    }
    asset.element.setAttribute(asset.attr, `${prefix}${asset.localPath}`);
  }
  return skipped;
}

/** The `<script>` element that loads reveal.js itself, if any. */
export function revealCoreScript(assets: readonly RevealAsset[]): Element | null {
  return assets.find((a) => a.localPath === 'reveal.js')?.element ?? null;
}
