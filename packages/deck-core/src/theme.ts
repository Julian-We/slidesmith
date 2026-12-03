/**
 * The deck's reveal.js theme `<link>` and its `theme/custom.css` link. Only these elements (and
 * their `href`) are touched.
 */
import { REVEAL_THEMES } from './reveal-assets';

export type RevealTheme = (typeof REVEAL_THEMES)[number];

export const CUSTOM_CSS_PATH = 'theme/custom.css';

const THEME_HREF = /^(.*(?:^|\/)theme\/)([a-z0-9-]+)\.css(?:[?#].*)?$/i;
const REVEAL_CSS = /(?:^|\/)reveal(?:\.min)?\.css(?:[?#].*)?$/i;

function stylesheets(doc: Document): Element[] {
  return Array.from(doc.querySelectorAll('link[href]')).filter((l) =>
    /\bstylesheet\b/i.test(l.getAttribute('rel') ?? ''),
  );
}

function isRevealTheme(name: string): name is RevealTheme {
  return (REVEAL_THEMES as readonly string[]).includes(name);
}

/** The theme link: `link#theme`, else the first stylesheet named `…theme/<built-in>.css`. */
export function findThemeLink(doc: Document): Element | null {
  const links = stylesheets(doc);
  const byId = links.find((l) => l.id === 'theme');
  if (byId) return byId;
  return (
    links.find((l) => {
      const m = THEME_HREF.exec(l.getAttribute('href') ?? '');
      return !!m && isRevealTheme(m[2]!);
    }) ?? null
  );
}

/** The current built-in theme, or null (no theme link, or a theme slidesmith doesn't know). */
export function getTheme(doc: Document): RevealTheme | null {
  const m = THEME_HREF.exec(findThemeLink(doc)?.getAttribute('href') ?? '');
  return m && isRevealTheme(m[2]!) ? m[2] : null;
}

/** Insert `el` after `ref`, with the same indentation as `ref`. */
function insertAfter(ref: Element, el: Element): void {
  const prev = ref.previousSibling;
  const indent =
    prev?.nodeType === 3 && /^\s+$/.test(prev.textContent ?? '') ? prev.textContent! : '\n';
  ref.after(ref.ownerDocument.createTextNode(indent), el);
}

function appendToHead(doc: Document, el: Element): void {
  const last = stylesheets(doc).at(-1);
  if (last) insertAfter(last, el);
  else doc.head.append(el);
}

/**
 * Switch to a built-in theme. Only the file name in the theme link's `href` changes (CDN or
 * local paths keep working). Without a theme link, one is added after `reveal.css`.
 */
export function setTheme(doc: Document, name: string): void {
  if (!isRevealTheme(name)) throw new Error(`Unknown theme: ${name}`);
  const link = findThemeLink(doc);
  const m = link && THEME_HREF.exec(link.getAttribute('href') ?? '');
  if (link && m) {
    link.setAttribute('href', `${m[1]}${name}.css`);
    return;
  }
  const revealCss = stylesheets(doc).find((l) => REVEAL_CSS.test(l.getAttribute('href') ?? ''));
  const dir = revealCss
    ? (revealCss.getAttribute('href') ?? '').replace(/reveal(?:\.min)?\.css(?:[?#].*)?$/i, '')
    : 'lib/reveal/';
  if (link) {
    // `link#theme` pointing at something that isn't a theme file: replace its href.
    link.setAttribute('href', `${dir}theme/${name}.css`);
    return;
  }
  const el = doc.createElement('link');
  el.setAttribute('rel', 'stylesheet');
  el.setAttribute('href', `${dir}theme/${name}.css`);
  el.setAttribute('id', 'theme');
  if (revealCss) insertAfter(revealCss, el);
  else appendToHead(doc, el);
}

function normalizePath(href: string): string {
  return href.replace(/[?#].*$/, '').replace(/^(\.\/)+/, '');
}

/** The `<link>` that loads the deck's `theme/custom.css`, if any. */
export function findCustomCssLink(doc: Document): Element | null {
  return (
    stylesheets(doc).find((l) => normalizePath(l.getAttribute('href') ?? '') === CUSTOM_CSS_PATH) ??
    null
  );
}

/** Add `<link rel="stylesheet" href="theme/custom.css">` after the other stylesheets. */
export function addCustomCssLink(doc: Document): Element {
  const existing = findCustomCssLink(doc);
  if (existing) return existing;
  const el = doc.createElement('link');
  el.setAttribute('rel', 'stylesheet');
  el.setAttribute('href', CUSTOM_CSS_PATH);
  appendToHead(doc, el);
  return el;
}
