/**
 * Phase 7 exports, downloaded from the editor and opened from file:// without slidesmith: the
 * offline folder (.zip with only the used files) and the single HTML file (everything inlined,
 * math pre-rendered). Every request of the exported deck must stay on file:/data:.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { JSDOM } from 'jsdom';
import type { Page } from '@playwright/test';
import {
  addAnimStep,
  createStarterDeck,
  getSlideAt,
  parseDeck,
  serializeDeck,
  STARTER_CUSTOM_CSS,
} from '../../../packages/deck-core/src/index';
import { expect, test, waitForPreview, type DeckServer } from './fixtures';

const parser = new new JSDOM('').window.DOMParser();
const PIC = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30" viewBox="0 0 40 30"><rect width="40" height="30" fill="teal"/></svg>`;
// 1×1 PNG.
const DOT = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const REMOTE = 'https://example.invalid/remote.png';

function exportDeck(): string {
  const doc = parseDeck(createStarterDeck({ title: 'Export' }), parser);
  const section = getSlideAt(doc, [0])!;
  section.innerHTML = `
          <h1>Energy $E=mc^2$</h1>
          <img id="pic" src="assets/pic.svg" alt="" style="position: absolute; left: 100px; top: 400px; width: 200px; height: 150px">
          <img id="dot" src="assets/dot.png" alt="" style="position: absolute; left: 400px; top: 400px; width: 20px; height: 20px">
          <img id="remote" src="${REMOTE}" alt="">
          <pre><code class="language-js" data-trim>const answer = 42;</code></pre>
          <svg data-ss-svg="svg1" viewBox="0 0 100 100" style="position: absolute; left: 1000px; top: 300px; width: 400px; height: 400px"><g id="svg1-a"><circle cx="20" cy="50" r="10" fill="red"/></g></svg>
          <aside class="notes">Speaker notes</aside>
        `;
  addAnimStep(section, {
    target: 'svg1-a',
    trigger: 'click',
    type: 'move',
    by: [50, 0],
    duration: 300,
  });
  return serializeDeck(doc);
}

async function setup(page: Page, startDeck: (o?: object) => Promise<DeckServer>) {
  const deck = await startDeck({
    withLib: true,
    files: {
      'index.html': exportDeck(),
      'theme/custom.css': `${STARTER_CUSTOM_CSS}\n.reveal h1 { background-image: url(../assets/paper.svg); }\n`,
      'assets/pic.svg': PIC,
      'assets/paper.svg': PIC,
      'assets/unused.png': 'not used',
      'assets/original.tif': 'converted original',
    },
  });
  writeFileSync(join(deck.dir, 'assets/dot.png'), DOT);
  await page.goto(deck.url);
  await waitForPreview(page);
  return deck;
}

/** Download through the Export menu; returns the file's path and suggested name. */
async function download(page: Page, item: RegExp) {
  await page.getByRole('button', { name: 'Export ▾' }).click();
  await page.getByRole('menuitem', { name: item }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('export-summary')).toBeVisible({ timeout: 20_000 });
  const waiting = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download' }).click();
  const dl = await waiting;
  return { dialog, path: (await dl.path())!, name: dl.suggestedFilename() };
}

/** Minimal unzip (central directory; stored or deflated entries). */
function unzip(bytes: Buffer): Map<string, Buffer> {
  const end = bytes.length - 22;
  expect(bytes.readUInt32LE(end)).toBe(0x06054b50);
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    const method = bytes.readUInt16LE(at + 10);
    const csize = bytes.readUInt32LE(at + 20);
    const nameLen = bytes.readUInt16LE(at + 28);
    const offset = bytes.readUInt32LE(at + 42);
    const name = bytes.subarray(at + 46, at + 46 + nameLen).toString('utf8');
    const start = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28);
    const body = bytes.subarray(start, start + csize);
    out.set(name, method === 8 ? inflateRawSync(body) : Buffer.from(body));
    at += 46 + nameLen;
  }
  return out;
}

/** Open an exported deck from disk, recording every request and error. */
async function openOffline(page: Page, file: string) {
  const other = await page.context().newPage();
  const requests: string[] = [];
  const failed: string[] = [];
  const errors: string[] = [];
  other.on('request', (r) => requests.push(r.url()));
  other.on('requestfailed', (r) => failed.push(r.url()));
  other.on('pageerror', (e) => errors.push(String(e)));
  await other.route(/^https?:/, (route) => route.abort());
  await other.goto(pathToFileURL(file).href);
  await other.waitForFunction(() =>
    (window as unknown as { Reveal?: { isReady(): boolean } }).Reveal?.isReady(),
  );
  return { other, requests, failed, errors };
}

/** The checks both exports must pass. */
async function checkDeck(other: Page, customCssUrl: RegExp) {
  await expect(other.locator('section.present h1 .katex')).toHaveCount(1);
  await expect(other.locator('section.present pre code.hljs')).toHaveCount(1);
  await expect
    .poll(() => other.locator('#pic').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(40);
  await expect
    .poll(() => other.locator('#dot').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(1);
  // Theme + custom.css applied.
  await expect(other.locator('.reveal')).toHaveCSS('font-family', /Source Sans/);
  await expect(other.locator('section.present h1')).toHaveCSS('background-image', customCssUrl);
  // The SVG step plays on → (svg-anim runtime).
  await other.keyboard.press('ArrowRight');
  await expect
    .poll(() =>
      other.evaluate(() => document.querySelector('[id="svg1-a"]')?.getAnimations().length ?? 0),
    )
    .toBeGreaterThan(0);
}

test('offline folder export: only used files, opens from disk', async ({ page, startDeck }) => {
  test.setTimeout(60_000);
  await setup(page, startDeck);
  const { dialog, path, name } = await download(page, /Offline folder/);
  expect(name).toMatch(/^slidesmith-e2e-[\w-]+\.zip$/);
  await expect(dialog.getByRole('alert')).toContainText(REMOTE);
  const base = name.replace(/\.zip$/, '');
  const entries = unzip(readFileSync(path));
  const files = Array.from(entries.keys());
  expect(files.every((f) => f.startsWith(`${base}/`))).toBe(true);
  const rel = files.map((f) => f.slice(base.length + 1));
  expect(rel).toEqual(
    expect.arrayContaining([
      'index.html',
      'theme/custom.css',
      'assets/pic.svg',
      'assets/paper.svg',
      'assets/dot.png',
      'lib/reveal/reveal.js',
      'lib/reveal/theme/white.css',
      'lib/reveal/plugin/highlight/monokai.css',
      'lib/katex/dist/katex.min.css',
      'lib/katex/dist/contrib/auto-render.min.js',
      'lib/svg-anim/svg-anim.js',
    ]),
  );
  expect(rel.some((f) => /^lib\/katex\/dist\/fonts\/.+\.woff2$/.test(f))).toBe(true);
  expect(rel).not.toContain('assets/unused.png');
  expect(rel).not.toContain('assets/original.tif');
  expect(rel.some((f) => f.startsWith('lib/reveal/theme/') && !f.endsWith('white.css'))).toBe(
    false,
  );
  expect(entries.get(`${base}/assets/dot.png`)).toEqual(DOT);

  const out = mkdtempSync(join(tmpdir(), 'slidesmith-export-'));
  try {
    for (const [f, data] of entries) {
      mkdirSync(dirname(join(out, f)), { recursive: true });
      writeFileSync(join(out, f), data);
    }
    const { other, requests, failed, errors } = await openOffline(
      page,
      join(out, base, 'index.html'),
    );
    await checkDeck(other, /assets\/paper\.svg/);
    expect(requests.filter((u) => !/^(file|data):/.test(u))).toEqual([REMOTE]);
    expect(failed).toEqual([REMOTE]);
    expect(errors).toEqual([]);
    await other.close();
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('single-file export: everything inlined, opens alone from disk', async ({
  page,
  startDeck,
}) => {
  test.setTimeout(60_000);
  await setup(page, startDeck);
  const { dialog, path, name } = await download(page, /Single HTML file/);
  expect(name).toMatch(/\.html$/);
  await expect(dialog.getByTestId('export-summary')).toContainText(/\d+(\.\d)? (KB|MB)/);
  await expect(dialog.getByRole('alert')).toContainText(REMOTE);

  const out = mkdtempSync(join(tmpdir(), 'slidesmith-export-'));
  try {
    const file = join(out, name);
    writeFileSync(file, readFileSync(path));
    const html = readFileSync(file, 'utf8');
    expect(html).not.toMatch(/\s(?:src|href)="(?:lib|assets|theme)\//);
    expect(html).not.toContain('plugin/math.js');
    const { other, requests, failed, errors } = await openOffline(page, file);
    await checkDeck(other, /^url\("data:image\/svg\+xml;base64,/);
    // The speaker view (notes plugin) works from the single file.
    const popup = other.waitForEvent('popup');
    await other.keyboard.press('s');
    const speaker = await popup;
    await expect(speaker.locator('.speaker-controls-notes')).toContainText('Speaker notes');
    await speaker.close();
    expect(requests.filter((u) => !/^(file|data):/.test(u))).toEqual([REMOTE]);
    // Nothing but the page itself comes from disk (Firefox doesn't report the page load).
    const href = pathToFileURL(file).href;
    expect(requests.filter((u) => u.startsWith('file:') && u !== href)).toEqual([]);
    expect(failed).toEqual([REMOTE]);
    expect(errors).toEqual([]);
    await other.close();
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('a deck loading reveal.js from a CDN exports with the bundled copy', async ({
  page,
  startDeck,
}) => {
  await page.route(/cdn\.jsdelivr\.net/, (route) => route.abort());
  const cdnDeck = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>CDN deck</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/reveal.js@5.1.0/dist/reveal.css">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/reveal.js@5.1.0/dist/theme/black.css">
</head><body><div class="reveal"><div class="slides"><section><h2>From a CDN</h2></section></div></div>
<script src="https://cdn.jsdelivr.net/npm/reveal.js@5.1.0/dist/reveal.js"></script>
<script>Reveal.initialize({ hash: true });</script>
</body></html>`;
  const deck = await startDeck({ files: { 'index.html': cdnDeck } });
  await page.goto(deck.url);
  await waitForPreview(page);
  const { path, name } = await download(page, /Offline folder/);
  const base = name.replace(/\.zip$/, '');
  const entries = unzip(readFileSync(path));
  const index = entries.get(`${base}/index.html`)!.toString('utf8');
  expect(index).toContain('<script src="lib/reveal/reveal.js"></script>');
  expect(index).toContain('href="lib/reveal/theme/black.css"');
  // The deck folder has no lib/: the files come from the bundled copy.
  expect(entries.get(`${base}/lib/reveal/reveal.js`)!.length).toBeGreaterThan(1000);
  expect(entries.has(`${base}/lib/reveal/theme/black.css`)).toBe(true);
  // The deck itself is unchanged.
  expect(deck.read()).toBe(cdnDeck);
});
