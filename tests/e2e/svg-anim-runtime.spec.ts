/**
 * The svg-anim runtime on a plain reveal.js deck (no slidesmith): entry runs, click runs
 * interleaved with a text fragment, staggered moves through nested transforms, glow, a zoomed
 * appear, stepping backwards, and coming back to a slide.
 */
import { expect, test, type Page } from '@playwright/test';

type RevealWindow = {
  Reveal: {
    isReady(): boolean;
    slide(h: number, v?: number, f?: number): void;
    next(): void;
    prev(): void;
  };
};

async function open(page: Page) {
  await page.goto('/tests/e2e/pages/svg-anim-runtime.html');
  await page.waitForFunction(() => (window as unknown as RevealWindow).Reveal?.isReady());
}

/** Screen centres of the three cells, in root SVG units relative to the SVG's top-left. */
const cells = (page: Page) =>
  page.evaluate(() => {
    const svg = document.querySelector('#anim svg')!;
    const box = svg.getBoundingClientRect();
    const k = 1000 / box.width;
    return [1, 2, 3].map((n) => {
      const r = document.getElementById(`svg1-cells--${n}`)!.getBoundingClientRect();
      return [
        Math.round((r.left + r.width / 2 - box.left) * k * 10) / 10,
        Math.round((r.top + r.height / 2 - box.top) * k * 10) / 10,
      ];
    });
  });

const fill = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.querySelector('#svg1-gut rect')!).fill);
const glow = (page: Page) =>
  page.evaluate(() => {
    const flood = document.querySelector('#anim filter[data-ss-glow] feFlood');
    return flood ? Number(getComputedStyle(flood).floodOpacity) : 0;
  });
const dot = (page: Page) =>
  page.evaluate(() => Number(getComputedStyle(document.getElementById('svg1-dot')!).opacity));

test('entry, click steps with text fragments, backwards, and returning', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ArrowRight');
  // Entry run: the gut turns red; the dot starts hidden (its first step is an appear).
  await expect.poll(() => fill(page)).toBe('rgb(255, 0, 0)');
  expect(await dot(page)).toBe(0);
  // Cell centres: (100,100)·0.5 + (200,100) − (100,50) = (150,100), then +100 per cell.
  expect(await cells(page)).toEqual([
    [150, 100],
    [250, 100],
    [350, 100],
  ]);

  await page.keyboard.press('ArrowRight'); // text fragment
  await expect(page.locator('#anim p')).toHaveClass(/visible/);
  expect((await cells(page))[0]).toEqual([150, 100]);

  await page.keyboard.press('ArrowRight'); // cells move one by one + glow
  await page.waitForTimeout(120);
  const mid = await cells(page);
  expect(mid[0]![0]).toBeGreaterThan(150);
  expect(mid[2]![0]).toBe(350); // the third cell waits for its stagger
  await expect
    .poll(() => cells(page))
    .toEqual([
      [250, 100],
      [350, 100],
      [450, 100],
    ]);
  await expect.poll(() => glow(page)).toBe(1);

  await page.keyboard.press('ArrowRight'); // the dot zooms in
  await expect.poll(() => dot(page)).toBe(1);

  // Backwards: the dot hides again, then the cells move back and the glow fades.
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => dot(page)).toBe(0);
  await page.keyboard.press('ArrowLeft');
  await expect
    .poll(() => (cells(page) as Promise<number[][]>).then((c) => c[0]))
    .toEqual([150, 100]);
  await expect.poll(() => glow(page)).toBe(0);

  // Forward to the end, next slide, then back: the slide shows its final state at once.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('section.present h2')).toHaveText('After');
  await page.keyboard.press('ArrowLeft');
  await expect
    .poll(() => cells(page))
    .toEqual([
      [250, 100],
      [350, 100],
      [450, 100],
    ]);
  expect(await dot(page)).toBe(1);
  expect(await fill(page)).toBe('rgb(255, 0, 0)');
});
