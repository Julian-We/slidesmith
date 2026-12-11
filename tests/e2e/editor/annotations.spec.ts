/**
 * Phase 5c-2 in the editor: annotation shapes (brace, label callout, bubble, rings, highlighter,
 * block arrows) with their handles and fields, and scale bars linked to a calibrated image.
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import type { Page } from '@playwright/test';
import { expect, preview, test, waitForPreview, type DeckServer } from './fixtures';

const parser = new new JSDOM('').window.DOMParser();
const doc = (html: string) => parser.parseFromString(html, 'text/html');
const tab = (page: Page, name: string) => page.getByRole('tab', { name }).click();
const present = (page: Page) => preview(page).locator('section.present');

async function canvas(page: Page) {
  const box = (await preview(page).locator('.reveal .slides').boundingBox())!;
  const k = box.width / 1920;
  return (x: number, y: number) => ({ x: box.x + x * k, y: box.y + y * k });
}

async function drag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  opts: { shift?: boolean } = {},
) {
  await page.mouse.move(from.x, from.y);
  if (opts.shift) await page.keyboard.down('Shift');
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2 + 6, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  if (opts.shift) await page.keyboard.up('Shift');
}

async function chooseShape(page: Page, name: string) {
  await page.getByRole('button', { name: 'Shape' }).click();
  await page
    .getByRole('menu', { name: 'Shapes' })
    .getByRole('menuitem', { name, exact: true })
    .click();
}

const num = (style: string | null | undefined, prop: string) => {
  const m = new RegExp(`(?:^|;)\\s*${prop}:\\s*(-?[\\d.]+)`).exec(style ?? '');
  return m ? Number(m[1]) : NaN;
};
const params = (el: Element) =>
  JSON.parse(el.getAttribute('data-ss-shape')!) as Record<string, unknown>;

async function newDeck(page: Page, startDeck: () => Promise<DeckServer>) {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  await tab(page, 'Design');
  return {
    ...deck,
    shapes: () => Array.from(doc(deck.read()).querySelectorAll('[data-ss-shape]')),
  };
}

test('annotation shapes: brace, label callout, bubble, rings, highlighter, block arrow', async ({
  page,
  startDeck,
}) => {
  test.setTimeout(90_000);
  const deck = await newDeck(page, startDeck);
  const panel = page.getByRole('region', { name: 'Shape' });
  let at = await canvas(page);

  // Curly brace (tall box → points left); move its tip, then point it right.
  await chooseShape(page, 'Curly brace');
  await drag(page, at(200, 200), at(260, 600));
  await expect.poll(() => deck.shapes().length).toBe(1);
  const brace = () => deck.shapes()[0]!;
  expect(params(brace())).toMatchObject({ type: 'brace', kind: 'curly', dir: 'left' });
  await drag(page, at(200, 400), at(200, 300));
  await expect.poll(() => params(brace()).tipAt as number).toBeLessThan(0.3);
  await panel.getByRole('button', { name: 'Points right' }).click();
  await expect.poll(() => params(brace()).dir).toBe('right');

  // Label callout: drag from the point to annotate to where the text goes; type; move the target.
  await page.keyboard.press('Escape');
  at = await canvas(page);
  await chooseShape(page, 'Label callout');
  await drag(page, at(800, 700), at(1000, 500));
  await expect.poll(() => deck.shapes().length).toBe(2);
  const label = () => deck.shapes()[1]!;
  expect(params(label())).toMatchObject({ type: 'label', target: [-80, 236], marker: 'circle' });
  expect(label().querySelector('[data-ss-leader]')).not.toBeNull();
  await drag(page, at(800, 700), at(700, 800));
  await expect.poll(() => params(label()).target).toEqual([-180, 336]);
  await present(page).locator('[data-ss-shape]').nth(1).dblclick();
  await expect(
    present(page).locator('[data-ss-shape]').nth(1).locator('[data-ss-shape-text]'),
  ).toHaveAttribute('contenteditable', 'true');
  await page.keyboard.type('PGCs');
  await page.keyboard.press('Escape');
  await expect.poll(() => label().querySelector('[data-ss-shape-text]')?.textContent).toBe('PGCs');
  await panel.getByLabel('Marker').selectOption('triangle');
  await expect.poll(() => params(label()).marker).toBe('triangle');

  // Speech bubble by click; drag its tail tip.
  await page.keyboard.press('Escape');
  at = await canvas(page);
  await chooseShape(page, 'Speech bubble');
  await page.mouse.click(at(1400, 300).x, at(1400, 300).y);
  await expect.poll(() => deck.shapes().length).toBe(3);
  const bubble = () => deck.shapes()[2]!;
  // Centred on the click (1240, 220); one screen pixel is about 3 canvas px in the test window.
  const bl = num(bubble().getAttribute('style'), 'left');
  const bt = num(bubble().getAttribute('style'), 'top');
  expect(Math.abs(bl - 1240)).toBeLessThanOrEqual(3);
  await drag(page, at(bl + 80, bt + 240), at(1500, 500));
  await expect
    .poll(() => {
      const t = params(bubble()).target as [number, number] | undefined;
      if (!t) return Infinity;
      const [tx, ty] = t;
      return Math.max(Math.abs(tx - (1500 - bl)), Math.abs(ty - (500 - bt)));
    })
    .toBeLessThanOrEqual(3);

  // Hand-drawn ring: Redraw changes only the seed.
  await page.keyboard.press('Escape');
  at = await canvas(page);
  await chooseShape(page, 'Hand-drawn ring');
  await page.mouse.click(at(600, 900).x, at(600, 900).y);
  await expect.poll(() => deck.shapes().length).toBe(4);
  const ring = () => deck.shapes()[3]!;
  const seed = params(ring()).seed;
  expect(seed).toBeGreaterThan(0);
  const style = ring().getAttribute('style');
  await panel.getByRole('button', { name: 'Redraw' }).click();
  await expect.poll(() => params(ring()).seed).not.toBe(seed);
  expect(ring().getAttribute('style')).toBe(style);
  expect(ring().querySelector('g')!.getAttribute('style')).toContain('#d55e00');

  // Highlighter with Shift: one straight, translucent stroke that multiplies.
  await page.keyboard.press('Escape');
  at = await canvas(page);
  await chooseShape(page, 'Highlighter');
  await drag(page, at(300, 1000), at(900, 1010), { shift: true });
  await expect.poll(() => deck.shapes().length).toBe(5);
  const hl = () => deck.shapes()[4]!;
  expect(params(hl()).type).toBe('highlight');
  expect(hl().querySelector('g > path')!.getAttribute('d')).toMatch(
    /^M [\d.]+ [\d.]+ L [\d.]+ [\d.]+$/,
  );
  const hlSvg = present(page).locator('[data-ss-shape]').nth(4).locator('svg');
  await expect(hlSvg).toHaveCSS('mix-blend-mode', 'multiply');
  await expect(hlSvg.locator('g')).toHaveCSS('opacity', '0.45');

  // Block arrow → chevron.
  await page.keyboard.press('Escape');
  at = await canvas(page);
  await chooseShape(page, 'Block arrow');
  await page.mouse.click(at(1500, 800).x, at(1500, 800).y);
  await expect.poll(() => deck.shapes().length).toBe(6);
  await panel.getByLabel('Kind').selectOption('chevron');
  await expect.poll(() => params(deck.shapes()[5]!).kind).toBe('chevron');
});

async function makePng(page: Page, w: number, h: number): Promise<Buffer> {
  const url = await page.evaluate(
    ([w, h]) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#cde';
      ctx.fillRect(0, 0, w, h);
      return c.toDataURL('image/png');
    },
    [w, h] as const,
  );
  return Buffer.from(url.split(',')[1]!, 'base64');
}

test('scale bars: calibrate an image, linked bar follows resizes and values; manual bar', async ({
  page,
  startDeck,
}) => {
  test.setTimeout(90_000);
  const deck = await newDeck(page, startDeck);
  await page.getByTestId('image-input').setInputFiles({
    name: 'cells.png',
    mimeType: 'image/png',
    buffer: await makePng(page, 800, 400),
  });
  const img = () => doc(deck.read()).querySelector('img[src="assets/cells.png"]')!;
  await expect
    .poll(() => doc(deck.read()).querySelector('img[src="assets/cells.png"]'))
    .not.toBeNull();
  const b = img().getAttribute('style');
  const left = num(b, 'left');
  const top = num(b, 'top');
  const width = num(b, 'width');
  expect(width).toBeGreaterThan(400);

  // Set scale: 400 canvas px on the image are 100 µm.
  const group = page.getByRole('region', { name: 'Image scale' });
  await expect(group).toBeVisible();
  await group.getByRole('button', { name: 'Set scale…' }).click();
  let at = await canvas(page);
  await page.mouse.click(at(left + 100, top + 50).x, at(left + 100, top + 50).y);
  await page.mouse.click(at(left + 500, top + 50).x, at(left + 500, top + 50).y);
  await group.getByLabel('Real distance').fill('100');
  await group.getByLabel('Unit').fill('µm');
  await group.getByRole('button', { name: 'Set', exact: true }).click();
  const scale = () =>
    JSON.parse(img().getAttribute('data-ss-scale') ?? 'null') as {
      key: string;
      unit: string;
      width: number;
    } | null;
  await expect.poll(() => scale()?.key).toBe('s1');
  // Each measured point can be off by a screen pixel (about 3 canvas px here).
  expect(Math.abs(scale()!.width - (100 * width) / 400)).toBeLessThan(((100 * width) / 400) * 0.02);
  await expect(group.getByTestId('image-scale')).toContainText('µm');
  /** Canvas px per µm from the stored calibration (bar lengths follow it, not the ideal 4). */
  const pxPerUnit = () => num(img().getAttribute('style'), 'width') / scale()!.width;

  // A scale bar drawn on the image is linked: 180 px ≈ 45 µm → 50 µm → 200 px.
  at = await canvas(page);
  await chooseShape(page, 'Scale bar');
  await drag(page, at(left + 200, top + 300), at(left + 380, top + 300));
  const bar = () => doc(deck.read()).querySelector('[data-ss-shape]')!;
  await expect
    .poll(() => doc(deck.read()).querySelector('[data-ss-shape]') && params(bar()).ref)
    .toBe('s1');
  expect(params(bar())).toMatchObject({ type: 'scalebar', value: 50, unit: 'µm' });
  expect(
    Math.abs(num(bar().getAttribute('style'), 'width') - 50 * pxPerUnit()),
  ).toBeLessThanOrEqual(1);
  await expect(present(page).locator('[data-ss-scale-label]')).toHaveText('50 µm');
  // Linked bars only have left/right handles.
  await expect(preview(page).locator('.moveable-control.moveable-se')).toHaveCount(0);

  // The bar's length field: 25 µm → 100 px.
  const panel = page.getByRole('region', { name: 'Shape' });
  await panel.getByLabel('Length').fill('25');
  await panel.getByLabel('Length').press('Enter');
  await expect
    .poll(() => Math.abs(num(bar().getAttribute('style'), 'width') - 25 * pxPerUnit()))
    .toBeLessThanOrEqual(1);
  await expect(present(page).locator('[data-ss-scale-label]')).toHaveText('25 µm');

  // Resize the image to twice its width: the bar follows.
  await present(page).locator('img').click();
  await page.getByLabel('W', { exact: true }).fill(String(width * 2));
  await page.getByLabel('W', { exact: true }).press('Enter');
  await expect.poll(() => num(img().getAttribute('style'), 'width')).toBe(width * 2);
  await expect
    .poll(() => Math.abs(num(bar().getAttribute('style'), 'width') - 25 * pxPerUnit()))
    .toBeLessThanOrEqual(1);
  expect(pxPerUnit()).toBeGreaterThan(7.5);

  // A manual bar elsewhere (not on the image).
  await page.keyboard.press('Escape');
  at = await canvas(page);
  await chooseShape(page, 'Scale bar');
  await page.mouse.click(at(1750, 1040).x, at(1750, 1040).y);
  await expect.poll(() => doc(deck.read()).querySelectorAll('[data-ss-shape]').length).toBe(2);
  const manual = doc(deck.read()).querySelectorAll('[data-ss-shape]')[1]!;
  expect(params(manual).ref).toBeUndefined();
  expect(num(manual.getAttribute('style'), 'width')).toBe(200);

  // Without slidesmith: the bar and its label render.
  const offline = await page.context().newPage();
  await offline.goto(pathToFileURL(join(deck.dir, 'index.html')).href);
  await offline.waitForFunction(() =>
    (window as unknown as { Reveal?: { isReady(): boolean } }).Reveal?.isReady(),
  );
  await expect(offline.locator('section.present [data-ss-scale-label]').first()).toHaveText(
    '25 µm',
  );
  await expect(offline.locator('section.present [data-ss-shape] g > path').first()).toHaveCSS(
    'fill',
    'rgb(34, 34, 34)',
  );
  await offline.close();
});
