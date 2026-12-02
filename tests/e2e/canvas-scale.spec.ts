/**
 * Risk check 1: free positioning inside reveal.js's scaled canvas.
 *
 * Coordinates are stored in slide-canvas pixels (1920×1080). Dragging/resizing on screen must
 * convert screen pixels by reveal's scale, and stored coordinates must render at
 * slide origin + value × scale, at scales below and above 1.
 */
import { expect, test, type Page } from '@playwright/test';

const viewports = [
  { width: 960, height: 540 },
  { width: 1280, height: 720 },
  { width: 2560, height: 1440 },
];

interface Layout {
  scale: number;
  slides: { x: number; y: number };
  box: { x: number; y: number; width: number; height: number };
  style: { left: number; top: number; width: number; height: number };
}

async function layout(page: Page): Promise<Layout> {
  return page.evaluate(() => {
    const box = document.getElementById('box')!;
    // The current slide is the box's offsetParent; its origin is the canvas origin on screen.
    const section = box.closest('section')!.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    const px = (v: string) => parseFloat(v);
    return {
      scale: Reveal.getScale(),
      slides: { x: section.x, y: section.y },
      box: { x: b.x, y: b.y, width: b.width, height: b.height },
      style: {
        left: px(box.style.left),
        top: px(box.style.top),
        width: px(box.style.width),
        height: px(box.style.height),
      },
    };
  });
}

function expectRenderedAt(l: Layout) {
  expect(l.box.x).toBeCloseTo(l.slides.x + l.style.left * l.scale, 0);
  expect(l.box.y).toBeCloseTo(l.slides.y + l.style.top * l.scale, 0);
  expect(l.box.width).toBeCloseTo(l.style.width * l.scale, 0);
  expect(l.box.height).toBeCloseTo(l.style.height * l.scale, 0);
}

/** Moveable rounds resize results to whole pixels, so allow ±1 canvas pixel. */
function expectWithinOnePx(actual: number, expected: number) {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(1);
}

async function dragBy(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 5 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 5 });
  await page.mouse.up();
}

for (const viewport of viewports) {
  test(`drag and resize map to canvas pixels at ${viewport.width}×${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto('/tests/e2e/pages/canvas-spike.html');
    await page.waitForFunction(() => (window as unknown as { spikeReady?: boolean }).spikeReady);

    const before = await layout(page);
    test.info().annotations.push({ type: 'reveal scale', description: before.scale.toFixed(4) });
    expectRenderedAt(before);

    // Drag the box by a fixed number of screen pixels.
    const dx = 120;
    const dy = 60;
    await dragBy(
      page,
      { x: before.box.x + before.box.width / 2, y: before.box.y + before.box.height / 2 },
      dx,
      dy,
    );
    const dragged = await layout(page);
    expect(dragged.style.left).toBeCloseTo(100 + dx / before.scale, 0);
    expect(dragged.style.top).toBeCloseTo(100 + dy / before.scale, 0);
    expectRenderedAt(dragged);

    // Resize from the bottom-right handle.
    const handle = await page.locator('.moveable-control.moveable-se').boundingBox();
    expect(handle).not.toBeNull();
    await dragBy(
      page,
      { x: handle!.x + handle!.width / 2, y: handle!.y + handle!.height / 2 },
      80,
      40,
    );
    const resized = await layout(page);
    expectWithinOnePx(resized.style.width, 400 + 80 / before.scale);
    expectWithinOnePx(resized.style.height, 200 + 40 / before.scale);
    expectRenderedAt(resized);
  });
}
