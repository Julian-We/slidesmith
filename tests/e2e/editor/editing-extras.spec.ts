/**
 * Editing extras: Option/Alt-drag duplicates, Shift locks the aspect ratio, number fields apply
 * arrow steps at once, shape handles come back after clicking a selected shape, TIFF/PDF import.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import type { Page } from '@playwright/test';
import { makePdf, makeTiff } from '../../fixtures/make-files';
import { expect, preview, test, waitForPreview, type DeckServer } from './fixtures';

const parser = new new JSDOM('').window.DOMParser();
const doc = (html: string) => parser.parseFromString(html, 'text/html');
const present = (page: Page) => preview(page).locator('section.present');
const num = (style: string | null | undefined, prop: string) => {
  const m = new RegExp(`(?:^|;)\\s*${prop}:\\s*(-?[\\d.]+)`).exec(style ?? '');
  return m ? Number(m[1]) : NaN;
};

async function canvas(page: Page) {
  const box = (await preview(page).locator('.reveal .slides').boundingBox())!;
  const k = box.width / 1920;
  return (x: number, y: number) => ({ x: box.x + x * k, y: box.y + y * k });
}

async function newDeck(page: Page, startDeck: () => Promise<DeckServer>) {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  await page.getByRole('tab', { name: 'Design' }).click();
  return {
    ...deck,
    shapes: () => Array.from(doc(deck.read()).querySelectorAll('[data-ss-shape]')),
  };
}

/** Insert a rectangle (320×200) centred on canvas point (x, y). */
async function addRect(page: Page, x: number, y: number) {
  const at = await canvas(page);
  await page.getByRole('button', { name: 'Shape' }).click();
  await page.getByRole('menuitem', { name: 'Rectangle', exact: true }).click();
  await page.mouse.click(at(x, y).x, at(x, y).y);
}

async function dragBy(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 5 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 5 });
  await page.mouse.up();
}

test('Option/Alt-drag duplicates; Shift keeps the aspect ratio', async ({ page, startDeck }) => {
  const deck = await newDeck(page, startDeck);
  await addRect(page, 500, 400);
  await expect.poll(() => deck.shapes().length).toBe(1);
  // About 340 (centred on the click); exact values depend on where screen pixels fall.
  const left0 = num(deck.shapes()[0]!.getAttribute('style'), 'left');
  expect(Math.abs(left0 - 340)).toBeLessThanOrEqual(3);
  const at = await canvas(page);

  // Alt-drag: the original stays, the copy lands where it was dropped and is selected.
  await page.keyboard.down('Alt');
  await dragBy(page, at(500, 400), at(800, 400).x - at(500, 400).x, 0);
  await page.keyboard.up('Alt');
  await expect.poll(() => deck.shapes().length).toBe(2);
  const [orig, copy] = deck.shapes();
  expect(num(orig!.getAttribute('style'), 'left')).toBe(left0);
  // One screen pixel is about 3 canvas px at the test window's slide scale.
  expect(Math.abs(num(copy!.getAttribute('style'), 'left') - (left0 + 300))).toBeLessThanOrEqual(3);
  expect(copy!.querySelector('svg')!.getAttribute('data-ss-svg')).not.toBe(
    orig!.querySelector('svg')!.getAttribute('data-ss-svg'),
  );
  await expect(page.getByLabel('X', { exact: true })).toHaveValue(
    String(num(copy!.getAttribute('style'), 'left')),
  );
  await expect(preview(page).locator('[data-ss-ghost]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => deck.shapes().length).toBe(1);

  // Shift + resize: fixed aspect ratio (320 × 200).
  await present(page).locator('[data-ss-shape]').click();
  const se = preview(page).locator('.moveable-control.moveable-se');
  const h = (await se.boundingBox())!;
  await page.keyboard.down('Shift');
  await dragBy(page, { x: h.x + h.width / 2, y: h.y + h.height / 2 }, 120, 20);
  await page.keyboard.up('Shift');
  await expect
    .poll(() => num(deck.shapes()[0]!.getAttribute('style'), 'width'))
    .toBeGreaterThan(400);
  await expect
    .poll(() => {
      const s = deck.shapes()[0]!.getAttribute('style');
      return Math.round((num(s, 'width') / num(s, 'height')) * 100) / 100;
    })
    .toBe(1.6);
});

test('number fields apply arrow steps at once (one undo step); shape handles come back', async ({
  page,
  startDeck,
}) => {
  const deck = await newDeck(page, startDeck);
  await addRect(page, 500, 400);
  await expect.poll(() => deck.shapes().length).toBe(1);
  const left0 = num(deck.shapes()[0]!.getAttribute('style'), 'left');
  const x = page.getByLabel('X', { exact: true });
  await x.focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => num(deck.shapes()[0]!.getAttribute('style'), 'left')).toBe(left0 + 3);
  await expect(x).toBeFocused();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => num(deck.shapes()[0]!.getAttribute('style'), 'left')).toBe(left0);
  // Typing still waits for Enter (Undo cleared the selection).
  await present(page).locator('[data-ss-shape]').click();
  await x.fill('400');
  await page.waitForTimeout(300);
  expect(num(deck.shapes()[0]!.getAttribute('style'), 'left')).toBe(left0);
  await x.press('Enter');
  await expect.poll(() => num(deck.shapes()[0]!.getAttribute('style'), 'left')).toBe(400);

  // A rectangle's radius handle survives a click on the selected shape.
  const handles = preview(page).locator('[data-ss-tool-overlay] circle');
  await expect(handles).toHaveCount(1);
  await present(page).locator('[data-ss-shape]').click();
  await expect(handles).toHaveCount(1);
});

test('TIFF import: PNG on the slide, original kept, ImageJ calibration', async ({
  page,
  startDeck,
}) => {
  const deck = await newDeck(page, startDeck);
  await page.getByTestId('image-input').setInputFiles({
    name: 'cells.tif',
    mimeType: 'image/tiff',
    buffer: makeTiff(40, 20, 4),
  });
  const img = () => doc(deck.read()).querySelector('img[src="assets/cells.png"]');
  await expect.poll(img).not.toBeNull();
  expect(existsSync(join(deck.dir, 'assets/cells.tif'))).toBe(true);
  expect(JSON.parse(img()!.getAttribute('data-ss-scale')!)).toMatchObject({
    unit: 'µm',
    width: 10,
  });
  const shown = present(page).locator('img');
  await expect.poll(() => shown.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(40);
  // Red left half, blue right half.
  const px = await shown.evaluate((el: HTMLImageElement) => {
    const c = document.createElement('canvas');
    c.width = 40;
    c.height = 20;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(el, 0, 0);
    return [
      Array.from(ctx.getImageData(5, 5, 1, 1).data),
      Array.from(ctx.getImageData(35, 5, 1, 1).data),
    ];
  });
  expect(px).toEqual([
    [255, 0, 0, 255],
    [0, 0, 255, 255],
  ]);
  await expect(page.getByTestId('image-scale')).toContainText('10 µm');
});

test('an existing TIFF image converts to PNG from the Design tab', async ({ page, startDeck }) => {
  const deck = await newDeck(page, startDeck);
  writeFileSync(join(deck.dir, 'assets/old.tif'), makeTiff(30, 30, 3));
  const html = deck
    .read()
    .replace(
      '</section>',
      '<img src="assets/old.tif" alt="" style="position: absolute; left: 100px; top: 100px; width: 300px; height: 300px; max-width: none; max-height: none"></section>',
    );
  deck.write('index.html', html);
  await page.reload();
  await waitForPreview(page);
  await page.getByRole('tab', { name: 'Design' }).click();
  await present(page)
    .locator('img')
    .click({ position: { x: 10, y: 10 } });
  const group = page.getByRole('region', { name: 'TIFF image' });
  await group.getByRole('button', { name: 'Convert to PNG' }).click();
  const img = () => doc(deck.read()).querySelector('img[src="assets/old.png"]');
  await expect.poll(img).not.toBeNull();
  expect(num(img()!.getAttribute('style'), 'width')).toBe(300);
  expect(JSON.parse(img()!.getAttribute('data-ss-scale')!)).toMatchObject({
    unit: 'µm',
    width: 10,
  });
  await expect(group).toHaveCount(0);
});

const hasPoppler = (() => {
  try {
    execFileSync('pdftocairo', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

test('PDF import: pick a page, inserted as an SVG image', async ({ page, startDeck }) => {
  test.skip(!hasPoppler, 'needs poppler (pdftocairo); covered by the launcher test in Docker');
  const deck = await newDeck(page, startDeck);
  await page.getByTestId('image-input').setInputFiles({
    name: 'figure.pdf',
    mimeType: 'application/pdf',
    buffer: makePdf(2),
  });
  const dialog = page.getByRole('dialog', { name: 'Import PDF page' });
  await dialog.getByLabel('Page').fill('2');
  await dialog.getByRole('button', { name: 'Import' }).click();
  await expect
    .poll(() => doc(deck.read()).querySelector('img[src="assets/figure-p2.svg"]'))
    .not.toBeNull();
  expect(existsSync(join(deck.dir, 'assets/figure.pdf'))).toBe(true);
});
