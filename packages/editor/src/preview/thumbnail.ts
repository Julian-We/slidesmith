/**
 * Static slide thumbnails (template picker, slide list): a slide rendered with the deck's own
 * stylesheets (theme, custom.css) but without reveal.js. The section is forced visible on the
 * slide canvas and the page is scaled down to the thumbnail size.
 */
import {
  CUSTOM_CSS_PATH,
  findRevealAssets,
  rewriteRevealAssets,
  type SlideBackground,
} from '@slidesmith/deck-core';

const CUSTOM_CSS_URL = `/deck/${CUSTOM_CSS_PATH}`;
/** Rendered math in thumbnails (the math plugin adds its stylesheet only at run time). */
const KATEX_CSS = '<link rel="stylesheet" href="/vendor/katex/dist/katex.min.css">';

/** Editor-only look of template placeholders (prompt text, dashed image box). */
export const PLACEHOLDER_CSS = `
[data-placeholder]:empty { display: revert !important; }
[data-placeholder]:empty::before { content: attr(data-placeholder); opacity: 0.4; pointer-events: none; }
[data-ss-image-placeholder] {
  display: flex !important; align-items: center; justify-content: center; box-sizing: border-box;
  border: 4px dashed rgba(100, 116, 139, 0.7); background: rgba(148, 163, 184, 0.15);
}
[data-ss-image-placeholder]::before {
  content: attr(data-ss-image-placeholder) " · double-click to add";
  font: 600 36px/1.2 system-ui, sans-serif; color: rgba(71, 85, 105, 0.9); pointer-events: none;
}
`;

export const THUMB_CANVAS = { width: 1920, height: 1080 };

/** The deck's stylesheets (`<link>`/`<style>` in the head) as HTML with absolute URLs. */
export function deckStylesHtml(
  doc: Document,
  revealExternal: boolean,
  /** Cache-busting revision for `theme/custom.css` (reloaded after it was saved). */
  customCssRevision = 0,
): string {
  const copy = doc.cloneNode(true) as Document;
  if (revealExternal) rewriteRevealAssets(findRevealAssets(copy), '/vendor/reveal/');
  const parts: string[] = [];
  for (const el of Array.from(copy.head.querySelectorAll('link[href], style'))) {
    if (el.localName === 'link') {
      if (!/\bstylesheet\b/i.test(el.getAttribute('rel') ?? '')) continue;
      const href = el.getAttribute('href')!;
      if (!/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(href)) {
        const url = new URL(href, `${window.location.origin}/deck/`);
        if (customCssRevision && url.pathname === CUSTOM_CSS_URL)
          url.searchParams.set('ss-v', String(customCssRevision));
        el.setAttribute('href', url.pathname + url.search);
      }
    }
    parts.push(el.outerHTML);
  }
  return parts.join('\n');
}

export function thumbnailSrcdoc(
  stylesHtml: string,
  sectionHtml: string,
  scale: number,
  canvas: { width: number; height: number } = THUMB_CANVAS,
): string {
  const { width, height } = canvas;
  return `<!DOCTYPE html><html><head><base href="/deck/">${stylesHtml}<style>
html { overflow: hidden; }
body.reveal-viewport {
  margin: 0; width: ${width}px; height: ${height}px; overflow: hidden;
  transform: scale(${scale}); transform-origin: 0 0;
}
.reveal { position: relative; width: ${width}px; height: ${height}px; }
.reveal .slides {
  position: absolute; inset: 0; width: ${width}px; height: ${height}px; margin: 0;
  transform: none; pointer-events: none;
}
.reveal .slides > section {
  display: block !important; position: absolute; inset: 0; width: ${width}px; height: ${height}px;
  transform: none; opacity: 1; visibility: visible;
}
${PLACEHOLDER_CSS}
</style></head><body class="reveal-viewport"><div class="reveal"><div class="slides">${sectionHtml}</div></div></body></html>`;
}

/**
 * An empty slide canvas for the slide list: the slide's HTML is written into `.slides` later
 * (`writeSlideThumb`), so the frame only reloads when the styles or the size change. Everything
 * is visible: fragments (fade-outs too), slides reveal.js hid. reveal's own inline styles on the
 * section (e.g. `top` of centred slides) are kept.
 */
export function slideThumbSrcdoc(
  stylesHtml: string,
  canvas: { width: number; height: number },
  scale: number,
): string {
  const { width, height } = canvas;
  return `<!DOCTYPE html><html><head><base href="/deck/">${stylesHtml}${KATEX_CSS}<style>
html { overflow: hidden; }
body.reveal-viewport {
  margin: 0; width: ${width}px; height: ${height}px; overflow: hidden;
  transform: scale(${scale}); transform-origin: 0 0;
}
.reveal { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; }
.ss-thumb-bg, .ss-thumb-bg-content { position: absolute; inset: 0; }
.reveal .slides {
  position: absolute; inset: 0; width: ${width}px; height: ${height}px; margin: 0;
  transform: none; pointer-events: none;
}
.reveal .slides > section {
  display: block !important; left: 0; width: ${width}px;
  transform: none !important; opacity: 1 !important; visibility: visible !important;
}
.reveal .slides section .fragment {
  opacity: 1 !important; visibility: visible !important; transform: none !important;
}
${PLACEHOLDER_CSS}
</style></head><body class="reveal-viewport"><div class="reveal"><div class="ss-thumb-bg"><div class="ss-thumb-bg-content"></div></div><div class="slides"></div></div></body></html>`;
}

/** Editor-only attributes in the preview (selection, hover, tools, step preview). */
const EDITOR_ATTRS = [
  'data-ss-node',
  'data-ss-selectable',
  'contenteditable',
  'data-ss-future',
  'data-ss-layer-hl',
  'data-ss-move-target',
  'data-ss-path-hl',
];

/**
 * The slide as the preview shows it (math and code rendered, reveal's classes), without the
 * editor's own state. `previewSection` may be a vertical slide: only that slide is copied.
 */
export function thumbnailSection(previewSection: Element): string {
  const copy = previewSection.cloneNode(true) as Element;
  for (const el of Array.from(
    copy.querySelectorAll('[data-ss-ghost], [data-ss-tool-overlay], [data-ss-tool-surface]'),
  ))
    el.remove();
  for (const el of [copy, ...Array.from(copy.querySelectorAll('*'))]) {
    for (const name of EDITOR_ATTRS) el.removeAttribute(name);
  }
  copy.removeAttribute('hidden');
  copy.removeAttribute('aria-hidden');
  return copy.outerHTML;
}

/** Write a slide (from `thumbnailSection`) and its background into a `slideThumbSrcdoc` frame. */
export function writeSlideThumb(
  doc: Document,
  html: string,
  background: SlideBackground | null,
): boolean {
  const slides = doc.querySelector('.slides');
  const bg = doc.querySelector<HTMLElement>('.ss-thumb-bg');
  const content = doc.querySelector<HTMLElement>('.ss-thumb-bg-content');
  if (!slides || !bg || !content) return false;
  // The frame is sandboxed without scripts; innerHTML never runs scripts anyway.
  slides.innerHTML = html;
  bg.style.background = background?.gradient ?? '';
  bg.style.backgroundColor = background?.color ?? '';
  content.style.backgroundImage = background?.image ?? '';
  content.style.backgroundSize = background?.size ?? '';
  content.style.backgroundPosition = background?.position ?? '';
  content.style.backgroundRepeat = background?.repeat ?? '';
  content.style.opacity = background?.opacity ?? '';
  return true;
}
