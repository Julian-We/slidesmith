/**
 * PDF export through the browser: a copy of the deck that starts in reveal.js's print view
 * (`view: 'print'`: one `.pdf-page` per slide or build step, `@page` = slide size). The editor
 * opens it in a new tab; the shim shows a small bar (never printed) and opens the Print dialog
 * once fonts, images and SVG animation states are ready. The deck itself is not changed.
 */
import { serializeDeck } from './deck';
import {
  findRevealAssets,
  revealAssetStatus,
  revealCoreScript,
  rewriteRevealAssets,
} from './reveal-assets';

export interface PrintOptions {
  /** One page per build step (reveal's `pdfSeparateFragments`) instead of one per slide. */
  separateFragments: boolean;
  /** Speaker notes on their own page after each slide. */
  notes: boolean;
}

export const NO_REVEAL_FOR_PRINT = "This deck doesn't load reveal.js, so it can't be printed.";

/** Seconds to wait for images before printing anyway. */
const IMAGE_WAIT_MS = 5000;

const BAR_CSS = `
#ss-print-bar {
  position: fixed; z-index: 2147483647; top: 0; left: 0; right: 0;
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
  padding: 8px 14px; background: #1f2937; color: #f9fafb;
  font: 14px/1.4 system-ui, -apple-system, sans-serif; box-shadow: 0 2px 6px rgba(0,0,0,.3);
}
#ss-print-bar button {
  font: inherit; padding: 4px 12px; border-radius: 6px; border: 0; cursor: pointer;
  background: #2563eb; color: #fff;
}
#ss-print-bar button:disabled { background: #4b5563; cursor: default; }
#ss-print-bar .ss-print-tips { opacity: .8; font-size: 13px; }
@media print { #ss-print-bar { display: none !important; } }
@media screen {
  html.reveal-print .pdf-page { box-shadow: 0 1px 8px rgba(0,0,0,.35); margin-bottom: 32px; }
}
`;

function shim(options: PrintOptions): string {
  const config = {
    view: 'print',
    pdfSeparateFragments: options.separateFragments,
    pdfMaxPagesPerSlide: 1,
    // Pages exactly the slide size (reveal adds `margin`, 4 % by default, around each slide).
    margin: 0,
    showNotes: options.notes ? 'separate-page' : false,
    hash: false,
    history: false,
  };
  return `(function () {
  var R = window.Reveal;
  if (!R || typeof R.initialize !== 'function') return;
  var style = document.createElement('style');
  style.textContent = ${JSON.stringify(BAR_CSS)};
  document.head.appendChild(style);
  var bar = document.createElement('div');
  bar.id = 'ss-print-bar';
  bar.innerHTML = '<button type="button" disabled>Print / Save as PDF</button>' +
    '<span class="ss-print-status">Preparing pages…</span>' +
    '<span class="ss-print-tips">Best in Chrome or Edge. In the Print dialog: Margins “None”, ' +
    '“Background graphics” on, then “Save as PDF”.</span>';
  var button = bar.querySelector('button');
  button.addEventListener('click', function () { window.print(); });
  // Outside <body>: the body is zoomed on screen (below), the bar keeps its size.
  function addBar() { document.documentElement.appendChild(bar); }
  if (document.body) addBar(); else document.addEventListener('DOMContentLoaded', addBar);

  function images() {
    var list = Array.prototype.slice.call(document.images);
    return Promise.all(list.map(function (img) {
      if (img.complete) return null;
      return new Promise(function (resolve) {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
      });
    }));
  }
  function svgAnim() {
    if (!R.hasPlugin || !R.hasPlugin('svg-anim')) return null;
    if (document.documentElement.hasAttribute('data-svg-anim-print')) return null;
    return new Promise(function (resolve) {
      document.addEventListener('svg-anim-print-ready', resolve, { once: true });
    });
  }
  // On screen the pages (slide size) are scaled to the window; printing is unaffected.
  var fit = document.createElement('style');
  document.head.appendChild(fit);
  function fitPages() {
    var page = document.querySelector('.pdf-page');
    if (!page) return;
    var k = Math.min(1, (window.innerWidth - 48) / page.offsetWidth);
    fit.textContent = '@media screen { html.reveal-print body { zoom: ' + k +
      '; padding: ' + (60 / k) + 'px ' + (24 / k) + 'px 0 !important; } }';
  }
  window.addEventListener('resize', fitPages);
  function frame() { return new Promise(function (r) { requestAnimationFrame(function () { r(); }); }); }
  function timeout(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  var init = R.initialize.bind(R);
  R.initialize = function (config) {
    var result = init(Object.assign({}, config || {}, ${JSON.stringify(config)}));
    R.on('pdf-ready', function () {
      fitPages();
      var ready = Promise.all([
        document.fonts ? document.fonts.ready : null,
        Promise.race([images(), timeout(${IMAGE_WAIT_MS})]),
        Promise.race([svgAnim(), timeout(${IMAGE_WAIT_MS})])
      ]).then(frame).then(frame);
      ready.then(function () {
        var pages = document.querySelectorAll('.pdf-page, .speaker-notes-pdf[data-layout="separate-page"]').length;
        bar.querySelector('.ss-print-status').textContent = pages + (pages === 1 ? ' page' : ' pages');
        button.disabled = false;
        document.documentElement.setAttribute('data-ss-print-ready', '');
        // Automated browsers (tests) only get the page, without the dialog.
        if (!navigator.webdriver) window.print();
      });
    });
    return result;
  };
})();`;
}

/** The HTML of a print copy of `doc`, loading its files from `base` (e.g. `http://…/deck/`). */
export function printDeck(doc: Document, options: PrintOptions, base: string): string {
  const copy = doc.cloneNode(true) as Document;
  const assets = findRevealAssets(copy);
  const core = revealCoreScript(assets);
  if (!core) throw new Error(NO_REVEAL_FOR_PRINT);
  // Decks loading reveal.js from elsewhere print with the bundled copy (offline).
  if (revealAssetStatus(assets) === 'external') {
    const origin = new URL(base).origin;
    rewriteRevealAssets(assets, `${origin}/vendor/reveal/`);
  }
  const existing = copy.querySelector('base[href]');
  if (existing) existing.setAttribute('href', new URL(existing.getAttribute('href')!, base).href);
  else {
    const el = copy.createElement('base');
    el.setAttribute('href', base);
    copy.head.prepend(el);
  }
  const script = copy.createElement('script');
  script.setAttribute('data-ss-print', '');
  script.textContent = shim(options);
  core.after(script);
  return serializeDeck(copy);
}
