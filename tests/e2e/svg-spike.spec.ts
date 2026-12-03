/**
 * Phase 5a risk checks (3 browsers):
 * 1. The same inline SVG on several slides: with shared ids, `url(#…)` resolves to the first copy
 *    in the document, which breaks (Chromium, Firefox) once reveal hides that slide with
 *    `display:none`. Referenced definitions therefore get per-copy ids (slide 8 here); group ids
 *    (animation targets) stay shared.
 * 2. A native reveal fragment on a group with a transform attribute keeps the group's position.
 * 3. Glow: CSS `drop-shadow` on SVG groups doesn't render in WebKit; an SVG filter whose
 *    `flood-opacity` is animated works everywhere.
 */
import { inflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';

type RevealWindow = {
  Reveal: {
    isReady(): boolean;
    slide(h: number, v?: number, f?: number): void;
    next(): void;
    prev(): void;
  };
};

/** Minimal PNG decoder (8-bit RGB/RGBA, non-interlaced): returns a pixel reader. */
function decodePng(buf: Buffer) {
  let pos = 8;
  let width = 0;
  let height = 0;
  let channels = 4;
  const idat: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      channels = data[9] === 6 ? 4 : 3;
    } else if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]!;
      const a = x >= channels ? out[y * stride + x - channels]! : 0;
      const b = y > 0 ? out[(y - 1) * stride + x]! : 0;
      const c = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels]! : 0;
      let p = 0;
      if (filter === 1) p = a;
      else if (filter === 2) p = b;
      else if (filter === 3) p = (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * stride + x] = (v + p) & 0xff;
    }
  }
  return (x: number, y: number) => {
    const i = y * stride + x * channels;
    return [out[i]!, out[i + 1]!, out[i + 2]!];
  };
}

async function pixels(page: Page) {
  const shot = await page.locator('.slides > section.present svg').screenshot();
  return decodePng(shot);
}

async function open(page: Page) {
  await page.setViewportSize({ width: 800, height: 400 });
  await page.goto('/tests/e2e/pages/svg-spike.html');
  await page.waitForFunction(() => (window as unknown as RevealWindow).Reveal?.isReady());
}

const near = (rgb: number[], target: number[], tol = 40) =>
  rgb.every((v, i) => Math.abs(v - target[i]!) <= tol);

test('shared ids: gradient, clip path and marker render on the second slide', async ({ page }) => {
  await open(page);
  for (const slide of [0, 1, 7]) {
    await page.evaluate((h) => (window as unknown as RevealWindow).Reveal.slide(h), slide);
    await page.waitForTimeout(100);
    const px = await pixels(page);
    expect(
      near(px(50, 50), [255, 0, 0]),
      `${`gradient on slide ${slide + 1}`}: ${px(50, 50)}`,
    ).toBe(true);
    expect(
      near(px(250, 50), [0, 160, 0]),
      `${`clipped rect visible on slide ${slide + 1}`}: ${px(250, 50)}`,
    ).toBe(true);
    expect(
      near(px(350, 150), [255, 255, 255]),
      `${`clip cuts on slide ${slide + 1}`}: ${px(350, 150)}`,
    ).toBe(true);
    expect(
      near(px(160, 160), [0, 0, 255]),
      `${`marker on slide ${slide + 1}`}: ${px(160, 160)}`,
    ).toBe(true);
  }
});

test('native fragment on a transformed group keeps its position', async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as unknown as RevealWindow).Reveal.slide(2));
  const rect = () =>
    page.locator('#moved').evaluate((g) => {
      const r = g.getBoundingClientRect();
      const svg = (g as SVGElement).ownerSVGElement!.getBoundingClientRect();
      return [
        Math.round(r.left - svg.left),
        Math.round(r.top - svg.top),
        getComputedStyle(g).opacity,
      ];
    });
  expect((await rect()).slice(0, 2)).toEqual([100, 50]);
  expect((await rect())[2]).toBe('0');
  await page.evaluate(() => (window as unknown as RevealWindow).Reveal.next());
  await expect.poll(async () => (await rect())[2]).toBe('1');
  expect((await rect()).slice(0, 2)).toEqual([100, 50]);
  const px = await pixels(page);
  expect(near(px(125, 75), [0, 0, 0]), `got ${px(125, 75)}`).toBe(true);
});

test('SVG filter glow (fallback): renders and its flood opacity animates', async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as unknown as RevealWindow).Reveal.slide(2));
  await page.waitForTimeout(100);
  let px = await pixels(page);
  expect(px(247, 145), `no glow at start: ${px(247, 145)}`).toEqual([255, 255, 255]);
  await page.evaluate(async () => {
    const flood = document.getElementById('ss-flood-1')!;
    const a = flood.animate([{ floodOpacity: 0 }, { floodOpacity: 1 }], {
      duration: 200,
      fill: 'forwards',
    });
    await a.finished;
  });
  await page.waitForTimeout(50);
  px = await pixels(page);
  const halo = px(247, 145);
  expect(halo[0]! - halo[2]!, `reddish halo, got ${halo}`).toBeGreaterThan(30);
});
