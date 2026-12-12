/**
 * Phase 5b in the editor: a motion path drawn with the pen (stored hidden in the SVG), point
 * editing, snap, a loop step, the per-slide layer state (fields, canvas drag, reset), and
 * "Duplicate with end state" with the cross-slide morph in Play slide.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import type { Page } from '@playwright/test';
import { expect, preview, repo, test, waitForPreview } from './fixtures';

const parser = new new JSDOM('').window.DOMParser();
const embryo = readFileSync(join(repo, 'tests/fixtures/embryo.svg'));
const doc = (html: string) => parser.parseFromString(html, 'text/html');
const tab = (page: Page, name: string) => page.getByRole('tab', { name }).click();
const present = (page: Page) => preview(page).locator('section.present');
const animOf = (section: Element | null) => {
  const script = section?.querySelector(':scope > script.ss-anim');
  return script ? (JSON.parse(script.textContent!) as { steps: Record<string, unknown>[] }) : null;
};
/** First point of path data. */
const firstPoint = (d: string | null | undefined) => {
  const m = /^M\s*(-?[\d.]+)[ ,]+(-?[\d.]+)/.exec(d ?? '');
  return m ? [Number(m[1]), Number(m[2])] : null;
};

test('motion paths, loops, layer states and duplicate with end state', async ({
  page,
  startDeck,
}) => {
  test.setTimeout(90_000);
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  await page.getByTestId('image-input').setInputFiles({
    name: 'embryo.svg',
    mimeType: 'image/svg+xml',
    buffer: embryo,
  });
  await expect.poll(() => deck.read()).toContain('data-ss-svg="svg1"');
  const slide = () => doc(deck.read()).querySelector('.slides > section')!;

  await tab(page, 'Animate');
  await page.getByRole('combobox', { name: 'Layer' }).selectOption('svg1-PGCs');
  await page.getByRole('button', { name: '+ Add animation' }).click();

  // The SVG has no paths yet: choosing "Follow path" starts the pen.
  await page.getByLabel('Effect').selectOption('path');
  await expect(page.getByRole('status').filter({ hasText: 'Click to add points' })).toBeVisible();
  const svgBox = (await present(page).locator('svg[data-ss-svg]').boundingBox())!;
  const k = svgBox.width / 1449; // client px per root unit
  const at = (fx: number, fy: number) => ({
    x: svgBox.x + svgBox.width * fx,
    y: svgBox.y + svgBox.height * fy,
  });
  const p1 = at(0.2, 0.5);
  await page.mouse.click(p1.x, p1.y);
  const p2 = at(0.5, 0.3);
  await page.mouse.move(p2.x, p2.y);
  await page.mouse.down();
  await page.mouse.move(p2.x + 60, p2.y, { steps: 5 });
  await page.mouse.up();
  const p3 = at(0.8, 0.6);
  await page.mouse.click(p3.x, p3.y);
  await page.keyboard.press('Enter');

  await expect
    .poll(() => animOf(slide())?.steps[0])
    .toMatchObject({
      type: 'path',
      path: 'svg1-ss-path-1',
    });
  const path = () => slide().querySelector('[id="svg1-ss-path-1"]');
  expect(path()!.getAttribute('visibility')).toBe('hidden');
  expect(path()!.getAttribute('d')).toMatch(/^M [\d.]+ [\d.]+ C [\d. ]+ C [\d. ]+$/);
  const start = firstPoint(path()!.getAttribute('d'))!;
  expect(Math.abs(start[0]! - 0.2 * 1449)).toBeLessThan(3 / k); // within 3 px
  expect(Math.abs(start[1]! - 0.5 * 588)).toBeLessThan(3 / k);
  // The open step shows its path dashed on the canvas.
  await expect(present(page).locator('[id="svg1-ss-path-1"]')).toHaveAttribute(
    'data-ss-path-hl',
    '',
  );

  await page.getByLabel('Snap onto path').check();
  await expect.poll(() => animOf(slide())?.steps[0]?.snap).toBe(true);

  // Point editing: drag the first point 100 px to the right.
  await page.getByRole('button', { name: 'Edit points…' }).click();
  // Measured again: the page layout may have shifted since drawing.
  const box2 = (await present(page).locator('svg[data-ss-svg]').boundingBox())!;
  const q1 = {
    x: box2.x + start[0]! * (box2.width / 1449),
    y: box2.y + start[1]! * (box2.height / 588),
  };
  await page.mouse.move(q1.x, q1.y);
  await page.mouse.down();
  await page.mouse.move(q1.x + 50, q1.y, { steps: 4 });
  await page.mouse.move(q1.x + 100, q1.y, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(() => firstPoint(path()?.getAttribute('d'))?.[0])
    .toBeGreaterThan(start[0]! + 100 / k - 5);
  await page.getByRole('button', { name: 'Done editing points' }).click();

  // ▶ plays the path.
  const animations = () =>
    present(page)
      .locator('#svg1-PGCs')
      .evaluate((el) => el.getAnimations().length);
  await page.getByRole('button', { name: 'Preview: PGCs: Follow path' }).click();
  await expect.poll(animations).toBeGreaterThan(0);

  // A loop step.
  await page.getByRole('button', { name: '+ Add animation' }).click();
  await page.getByLabel('Effect').selectOption('loop');
  await page.getByRole('combobox', { name: 'Loop', exact: true }).selectOption('spin');
  await expect
    .poll(() => animOf(slide())?.steps[1])
    .toMatchObject({ type: 'loop', loop: 'spin', target: 'svg1-PGCs' });
  await expect(
    page.getByRole('list', { name: 'Animation steps' }).getByRole('button', {
      name: 'PGCs: Loop (spin), On click',
    }),
  ).toBeVisible();

  // Layer state on this slide (Design tab): real attributes, reset restores the markup.
  const original = doc(deck.read()).querySelector('#svg1-PGCs')!.getAttribute('transform');
  await tab(page, 'Design');
  const layerGroup = page.getByRole('region', { name: 'SVG layer on this slide' });
  await expect(layerGroup.getByRole('combobox', { name: 'Layer' })).toHaveValue('svg1-PGCs');
  await layerGroup.getByLabel('Offset X').fill('50');
  await layerGroup.getByLabel('Offset X').press('Enter');
  const pgcs = () => doc(deck.read()).querySelector('#svg1-PGCs')!;
  await expect.poll(() => pgcs().getAttribute('data-ss-state')).toContain('"dx":50');
  expect(pgcs().getAttribute('transform')).not.toBe(original);
  expect(pgcs().getAttribute('data-ss-orig-transform')).toBe(original ?? '');

  // Stroke colour: only shapes with a stroke get it (the cells all have one).
  await layerGroup.getByLabel('Stroke value').fill('#ff0000');
  await layerGroup.getByLabel('Stroke value').press('Enter');
  await expect
    .poll(() => doc(deck.read()).querySelector('#svg1-PGCs--2')!.getAttribute('style'))
    .toMatch(/stroke:\s*#ff0000/);
  expect(pgcs().getAttribute('data-ss-state')).toContain('"stroke":"#ff0000"');
  await expect(present(page).locator('#svg1-PGCs--2')).toHaveCSS('stroke', 'rgb(255, 0, 0)');

  // Drag on the canvas adds to the offset.
  await layerGroup.getByRole('button', { name: 'Drag on canvas…' }).click();
  const cell = present(page).locator('#svg1-PGCs--2');
  const box = (await cell.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  const dx = () => JSON.parse(pgcs().getAttribute('data-ss-state') ?? '{"dx":0}').dx as number;
  await expect.poll(dx).toBeGreaterThan(50 + 80 / k - 8);
  await layerGroup.getByRole('button', { name: 'Done dragging' }).click();
  await layerGroup.getByRole('button', { name: 'Reset' }).click();
  await expect.poll(() => pgcs().hasAttribute('data-ss-state')).toBe(false);
  expect(pgcs().getAttribute('transform')).toBe(original);
  expect(pgcs().hasAttribute('data-ss-orig-transform')).toBe(false);
  expect(doc(deck.read()).querySelector('#svg1-PGCs--2')!.getAttribute('style')).not.toMatch(
    /#ff0000/,
  );

  // Duplicate with end state: the copy shows where the path ends, without steps.
  await tab(page, 'Animate');
  await page.getByRole('button', { name: 'Duplicate with end state' }).click();
  const sections = () => Array.from(doc(deck.read()).querySelectorAll('.slides > section'));
  await expect.poll(() => sections()[1]?.querySelector('svg') !== null).toBe(true);
  const copy = sections()[1]!;
  expect(copy.hasAttribute('data-auto-animate')).toBe(true);
  expect(sections()[0]!.hasAttribute('data-auto-animate')).toBe(true);
  expect(animOf(copy)).toBeNull();
  expect(copy.querySelector('[data-svg-step]')).toBeNull();
  const state = JSON.parse(copy.querySelector('#svg1-PGCs')!.getAttribute('data-ss-state')!) as {
    dx: number;
    dy: number;
  };
  expect(Math.abs(state.dx) + Math.abs(state.dy)).toBeGreaterThan(50);
  // The SVG copies are paired, so reveal.js doesn't fade the figure in as "unmatched".
  const pair = copy.querySelector('svg')!.getAttribute('data-id');
  expect(pair).toBeTruthy();
  expect(sections()[0]!.querySelector('svg')!.getAttribute('data-id')).toBe(pair);
  expect(animOf(sections()[0]!)?.steps).toHaveLength(2);

  // Play slide on the copy morphs the group from the previous slide's end state.
  await expect(present(page).locator('#svg1-PGCs')).toHaveAttribute('data-ss-state', /dx/);
  await page.getByRole('button', { name: 'Play slide' }).click();
  await expect.poll(animations, { intervals: [50] }).toBeGreaterThan(0);
  await expect(preview(page).locator('html')).not.toHaveClass(/ss-playing/, { timeout: 15_000 });

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => sections().length).toBe(2);
});

/** A deck whose first slide already auto-animates (paired heading) and has an SVG step. */
const pairedDeck = `<!DOCTYPE html>
<html lang="en"><head>
  <meta charset="utf-8">
  <link rel="stylesheet" href="lib/reveal/reveal.css">
  <link rel="stylesheet" href="lib/reveal/theme/white.css" id="theme">
</head><body>
  <div class="reveal"><div class="slides">
    <section data-auto-animate="">
      <h1 data-id="ss-aa-1">Title</h1>
      <svg data-ss-svg="svg1" viewBox="0 0 200 100" style="position: absolute; left: 100px; top: 300px; width: 800px; height: 400px;">
        <g id="svg1-dot"><circle cx="20" cy="50" r="10" style="fill: teal; stroke: black; stroke-width: 2px"/></g>
      </svg>
      <span class="fragment" data-svg-step="a1" hidden=""></span>
      <script type="application/json" class="ss-anim">{"version": 1, "steps": [{"id": "a1", "target": "svg1-dot", "trigger": "click", "type": "move", "by": [100, 0]}]}</script>
    </section>
    <section><h2>Other</h2></section>
  </div></div>
  <script src="lib/reveal/reveal.js"></script>
  <script src="lib/svg-anim/svg-anim.js"></script>
  <script>
    Reveal.initialize({ width: 1920, height: 1080, center: false, plugins: [SlidesmithSvgAnim] });
  </script>
</body></html>
`;

test('duplicate with end state from a slide that already auto-animates', async ({
  page,
  startDeck,
}) => {
  // reveal.js used to auto-animate from the removed old slide in the preview and throw, which
  // also skipped the autosave (the page-error fixture fails the test on such errors).
  const deck = await startDeck({ files: { 'index.html': pairedDeck }, withLib: true });
  await page.goto(deck.url);
  await waitForPreview(page);
  await page.getByRole('button', { name: 'Slide 1 actions' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate with end state' }).click();
  const sections = () => Array.from(doc(deck.read()).querySelectorAll('.slides > section'));
  await expect.poll(() => sections().length).toBe(3);
  const [first, copy] = sections();
  expect(copy!.querySelector('h1')!.getAttribute('data-id')).toBe('ss-aa-1');
  const pair = copy!.querySelector('svg')!.getAttribute('data-id');
  expect(pair).toMatch(/^ss-aa-/);
  expect(first!.querySelector('svg')!.getAttribute('data-id')).toBe(pair);
  expect(
    JSON.parse(copy!.querySelector('#svg1-dot')!.getAttribute('data-ss-state')!),
  ).toMatchObject({ dx: 100, dy: 0 });
  await expect(present(page).locator('#svg1-dot')).toHaveAttribute('data-ss-state', /"dx":100/);
});

test('pen: a shaky double-click and Esc finish the path and keep it', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  await page.getByTestId('image-input').setInputFiles({
    name: 'embryo.svg',
    mimeType: 'image/svg+xml',
    buffer: embryo,
  });
  await expect.poll(() => deck.read()).toContain('data-ss-svg="svg1"');
  const slide = () => doc(deck.read()).querySelector('.slides > section')!;
  await tab(page, 'Animate');
  await page.getByRole('combobox', { name: 'Layer' }).selectOption('svg1-PGCs');
  await page.getByRole('button', { name: '+ Add animation' }).click();
  await page.getByLabel('Effect').selectOption('path');
  const box = (await present(page).locator('svg[data-ss-svg]').boundingBox())!;
  const at = (fx: number, fy: number) => ({
    x: box.x + box.width * fx,
    y: box.y + box.height * fy,
  });
  const p1 = at(0.2, 0.5);
  await page.mouse.click(p1.x, p1.y);
  const p2 = at(0.5, 0.3);
  await page.mouse.move(p2.x, p2.y);
  await page.mouse.down();
  await page.mouse.move(p2.x + 60, p2.y, { steps: 5 });
  await page.mouse.up();
  // Double-click at the end point whose first press moves 4 px (a tiny drag): the browser
  // doesn't report a double-click (detail stays 1), the pen still finishes.
  const p3 = at(0.8, 0.6);
  await page.mouse.move(p3.x, p3.y);
  await page.mouse.down();
  await page.mouse.move(p3.x + 4, p3.y, { steps: 2 });
  await page.mouse.up();
  await page.mouse.down();
  await page.mouse.up();
  const d = (id: string) => slide().querySelector(`[id="${id}"]`)?.getAttribute('d');
  await expect.poll(() => d('svg1-ss-path-1')).toMatch(/^M [\d.]+ [\d.]+ C [\d. ]+ C [\d. ]+$/);
  await expect(page.getByRole('status').filter({ hasText: 'Click to add points' })).toBeHidden();

  // Esc keeps the path drawn so far and leaves the pen.
  await page.getByRole('button', { name: '✎ Draw new path' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Click to add points' })).toBeVisible();
  const q1 = at(0.3, 0.8);
  await page.mouse.click(q1.x, q1.y);
  const q2 = at(0.6, 0.8);
  await page.mouse.click(q2.x, q2.y);
  await page.keyboard.press('Escape');
  await expect.poll(() => d('svg1-ss-path-2')).toMatch(/^M [\d.]+ [\d.]+ L [\d.]+ [\d.]+$/);
  await expect.poll(() => animOf(slide())?.steps[0]?.path).toBe('svg1-ss-path-2');
  await expect(page.getByRole('status').filter({ hasText: 'Click to add points' })).toBeHidden();
});
