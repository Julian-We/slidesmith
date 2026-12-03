import { describe, expect, it } from 'vitest';
import { findRevealAssets, revealAssetStatus, revealCoreScript, rewriteRevealAssets } from '../src';
import { parse } from './helpers';

function page(head: string, body = '') {
  return parse(`<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`);
}

describe('reveal.js asset references', () => {
  it('recognizes a reveal.js 4/5 CDN setup and maps it to the bundled layout', () => {
    const cdn = 'https://cdn.jsdelivr.net/npm/reveal.js@4.6.0';
    const doc = page(
      `<link rel="stylesheet" href="${cdn}/dist/reset.css">
       <link rel="stylesheet" href="${cdn}/dist/reveal.css">
       <link rel="stylesheet" href="${cdn}/dist/theme/black.css" id="theme">
       <link rel="stylesheet" href="${cdn}/plugin/highlight/monokai.css">
       <link rel="stylesheet" href="css/custom.css">
       <link rel="icon" href="${cdn}/dist/reveal.css">`,
      `<script src="${cdn}/dist/reveal.js"></script>
       <script src="${cdn}/plugin/notes/notes.js"></script>
       <script src="${cdn}/plugin/highlight/highlight.js?v=1"></script>
       <script src="js/mine.js"></script>`,
    );
    const assets = findRevealAssets(doc);
    expect(assets.map((a) => a.localPath)).toEqual([
      'reset.css',
      'reveal.css',
      'theme/black.css',
      'plugin/highlight/monokai.css',
      'reveal.js',
      'plugin/notes.js',
      'plugin/highlight.js',
    ]);
    expect(revealAssetStatus(assets)).toBe('external');
    expect(revealCoreScript(assets)?.getAttribute('src')).toBe(`${cdn}/dist/reveal.js`);

    expect(rewriteRevealAssets(assets, 'lib/reveal/')).toEqual([]);
    expect(doc.querySelector('#theme')?.getAttribute('href')).toBe('lib/reveal/theme/black.css');
    expect(doc.querySelector('#theme')?.getAttribute('id')).toBe('theme');
    expect(doc.querySelector('script')?.getAttribute('src')).toBe('lib/reveal/reveal.js');
    // Unrelated references are untouched.
    expect(doc.querySelector('link[href="css/custom.css"]')).not.toBeNull();
    expect(doc.querySelector('script[src="js/mine.js"]')).not.toBeNull();
    expect(doc.querySelector('link[rel="icon"]')?.getAttribute('href')).toBe(
      `${cdn}/dist/reveal.css`,
    );
    expect(revealAssetStatus(findRevealAssets(doc))).toBe('bundled');
  });

  it('recognizes a reveal.js 6 node_modules layout and minified core', () => {
    const doc = page(
      `<link rel="stylesheet" href="node_modules/reveal.js/dist/reveal.css">
       <link rel="stylesheet" href="node_modules/reveal.js/dist/theme/white.css">`,
      `<script src="node_modules/reveal.js/dist/reveal.min.js"></script>
       <script src="node_modules/reveal.js/dist/plugin/math.js"></script>`,
    );
    expect(findRevealAssets(doc).map((a) => a.localPath)).toEqual([
      'reveal.css',
      'theme/white.css',
      'reveal.js',
      'plugin/math.js',
    ]);
  });

  it('treats ./lib/reveal/ paths as bundled', () => {
    const doc = page(
      `<link rel="stylesheet" href="./lib/reveal/reveal.css">`,
      `<script src="lib/reveal/reveal.js"></script>`,
    );
    expect(revealAssetStatus(findRevealAssets(doc))).toBe('bundled');
  });

  it('does not claim a user reset.css or theme folder without a reveal core file next to it', () => {
    const doc = page(
      `<link rel="stylesheet" href="css/reset.css"><link rel="stylesheet" href="theme/custom.css">
       <link rel="stylesheet" href="lib/reveal/reveal.css">`,
      `<script src="lib/reveal/reveal.js"></script>`,
    );
    expect(findRevealAssets(doc).map((a) => a.url)).toEqual([
      'lib/reveal/reveal.css',
      'lib/reveal/reveal.js',
    ]);
  });

  it('reports none when there is no reveal core file', () => {
    expect(revealAssetStatus(findRevealAssets(page('<link rel="stylesheet" href="a.css">')))).toBe(
      'none',
    );
    expect(findRevealAssets(page('<link rel="stylesheet" href="myreveal.css">'))).toEqual([]);
  });

  it('leaves unknown themes and plugins unchanged and reports them', () => {
    const doc = page(
      `<link rel="stylesheet" href="https://x.org/reveal/reveal.css">
       <link rel="stylesheet" href="https://x.org/reveal/theme/fancy-unknown.css">`,
      `<script src="https://x.org/reveal/reveal.js"></script>
       <script src="https://x.org/reveal/plugin/chalkboard/chalkboard.js"></script>`,
    );
    const assets = findRevealAssets(doc);
    const skipped = rewriteRevealAssets(assets, 'lib/reveal/');
    expect(skipped.map((a) => a.url)).toEqual([
      'https://x.org/reveal/theme/fancy-unknown.css',
      'https://x.org/reveal/plugin/chalkboard/chalkboard.js',
    ]);
    // The core now comes from lib/reveal/, so the leftover files no longer count as reveal assets
    // (they were reported above, when switching).
    expect(revealAssetStatus(findRevealAssets(doc))).toBe('bundled');
  });
});
