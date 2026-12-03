/**
 * Static slide thumbnails (template picker): a slide rendered with the deck's own stylesheets
 * (theme, custom.css) but without reveal.js. The section is forced visible on a 1920×1080 canvas
 * and the page is scaled down to the thumbnail size.
 */
import { findRevealAssets, rewriteRevealAssets } from '@slidesmith/deck-core';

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
export function deckStylesHtml(doc: Document, revealExternal: boolean): string {
  const copy = doc.cloneNode(true) as Document;
  if (revealExternal) rewriteRevealAssets(findRevealAssets(copy), '/vendor/reveal/');
  const parts: string[] = [];
  for (const el of Array.from(copy.head.querySelectorAll('link[href], style'))) {
    if (el.localName === 'link') {
      if (!/\bstylesheet\b/i.test(el.getAttribute('rel') ?? '')) continue;
      const href = el.getAttribute('href')!;
      if (!/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(href)) {
        const url = new URL(href, `${window.location.origin}/deck/`);
        el.setAttribute('href', url.pathname + url.search);
      }
    }
    parts.push(el.outerHTML);
  }
  return parts.join('\n');
}

export function thumbnailSrcdoc(stylesHtml: string, sectionHtml: string, scale: number): string {
  const { width, height } = THUMB_CANVAS;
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
