/**
 * svg-anim runtime, Phase 5b, on a plain reveal.js deck: motion along paths (relative, snapped,
 * turning with the path), a loop that stops when stepping back, a cross-slide morph of a group
 * edited on the next slide (forward and back), and a loop pivoting where the content has moved.
 */
import { expect, test, type Page } from '@playwright/test';

/** Centre and size of an element of the current slide, in root SVG units. */
const geom = (page: Page, id: string) =>
  page.evaluate((id) => {
    const section = document.querySelector('section.present')!;
    const svg = section.querySelector('svg')!;
    const box = svg.getBoundingClientRect();
    const k = 1000 / box.width;
    const el = Array.from(section.querySelectorAll('[id]')).find((e) => e.id === id)!;
    const r = el.querySelector('circle, rect')!.getBoundingClientRect();
    const round = (n: number) => Math.round(n);
    return {
      x: round((r.left + r.width / 2 - box.left) * k),
      y: round((r.top + r.height / 2 - box.top) * k),
      w: round(r.width * k),
      h: round(r.height * k),
    };
  }, id);

test('paths, loops and morphs', async ({ page }) => {
  await page.goto('/tests/e2e/pages/svg-anim-5b.html');
  await page.waitForFunction(() =>
    (window as unknown as { Reveal?: { isReady(): boolean } }).Reveal?.isReady(),
  );
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => geom(page, 'svg1-dot')).toMatchObject({ x: 100, y: 100 });

  // Relative: the dot follows the path's shape (+300, 0) from where it is.
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(150);
  const mid = await geom(page, 'svg1-dot');
  expect(mid.x).toBeGreaterThan(110);
  expect(mid.x).toBeLessThan(390);
  await expect.poll(() => geom(page, 'svg1-dot')).toMatchObject({ x: 400, y: 100 });

  // Snap: the box's centre goes onto the path; the arrow turns with the bend (ends pointing up).
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => geom(page, 'svg1-box')).toMatchObject({ x: 400, y: 300 });
  await expect.poll(() => geom(page, 'svg1-arrow')).toMatchObject({ x: 800, y: 200, w: 20, h: 60 });

  // Loop: the box pulses (up to 1.5×) until we step back.
  await page.keyboard.press('ArrowRight');
  const sizes: number[] = [];
  for (let i = 0; i < 8; i++) {
    sizes.push((await geom(page, 'svg1-box')).w);
    await page.waitForTimeout(60);
  }
  expect(Math.max(...sizes)).toBeGreaterThan(48);
  expect((await geom(page, 'svg1-box')).x).toBe(400);
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(100);
  for (let i = 0; i < 4; i++) {
    expect(await geom(page, 'svg1-box')).toMatchObject({ x: 400, y: 300, w: 40 });
    await page.waitForTimeout(60);
  }
  await page.keyboard.press('ArrowRight');

  // Morph to the next slide: the dot goes from the end of the path (400) to its place there (200).
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('section.present')).toHaveId('next');
  await page.waitForTimeout(250);
  const during = await geom(page, 'svg1-dot');
  expect(during.x).toBeGreaterThan(210);
  expect(during.x).toBeLessThan(395);
  await expect.poll(() => geom(page, 'svg1-dot')).toMatchObject({ x: 200, y: 100 });
  await expect.poll(() => geom(page, 'svg1-box')).toMatchObject({ x: 700, y: 100, w: 40 });

  // Back: the previous slide shows its end state, morphing from this slide.
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('section.present')).toHaveId('paths');
  await page.waitForTimeout(250);
  const back = await geom(page, 'svg1-dot');
  expect(back.x).toBeGreaterThan(205);
  expect(back.x).toBeLessThan(395);
  await expect.poll(() => geom(page, 'svg1-dot')).toMatchObject({ x: 400, y: 100 });
  await expect.poll(() => geom(page, 'svg1-box')).toMatchObject({ x: 400, y: 300 });
});

test('a loop after a "one by one" path pivots where the cells are now', async ({ page }) => {
  await page.goto('/tests/e2e/pages/svg-anim-5b.html');
  await page.waitForFunction(() =>
    (window as unknown as { Reveal?: { isReady(): boolean } }).Reveal?.isReady(),
  );
  await page.evaluate(() =>
    (window as unknown as { Reveal: { slide(h: number): void } }).Reveal.slide(3),
  );
  await expect(page.locator('section.present')).toHaveId('cells');
  /** Midpoint of the two cells in root units. */
  const mid = () =>
    page.evaluate(() => {
      const svg = document.querySelector('section.present svg')!;
      const box = svg.getBoundingClientRect();
      const k = 1000 / box.width;
      const centre = (id: string) => {
        const r = document.getElementById(id)!.getBoundingClientRect();
        return [(r.left + r.width / 2 - box.left) * k, (r.top + r.height / 2 - box.top) * k];
      };
      const [a, b] = [centre('svg2-cells--1'), centre('svg2-cells--2')];
      return { x: Math.round((a[0]! + b[0]!) / 2), y: Math.round((a[1]! + b[1]!) / 2) };
    });
  expect(await mid()).toEqual({ x: 130, y: 250 });
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(400); // path done (200 ms + stagger), spin running
  for (let i = 0; i < 6; i++) {
    const m = await mid();
    expect(Math.abs(m.x - 630)).toBeLessThanOrEqual(2);
    expect(Math.abs(m.y - 250)).toBeLessThanOrEqual(2);
    await page.waitForTimeout(110);
  }
});
