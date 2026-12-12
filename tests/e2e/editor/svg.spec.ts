/**
 * Phase 5a in the editor: inline SVG import, layer tree, animation steps (native fade ↔ runtime),
 * one by one, drag-to-move on the canvas, build order + badges, step preview, Play slide, undo,
 * "Make animatable" with the plugin prompt, and the saved deck playing without slidesmith.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import type { Page } from '@playwright/test';
import { expect, preview, repo, test, waitForPreview, type DeckServer } from './fixtures';

const parser = new new JSDOM('').window.DOMParser();
const embryo = readFileSync(join(repo, 'tests/fixtures/embryo.svg'));
const doc = (html: string) => parser.parseFromString(html, 'text/html');
const animOf = (html: string) => {
  const script = doc(html).querySelector('script.ss-anim');
  return script ? (JSON.parse(script.textContent!) as { steps: Record<string, unknown>[] }) : null;
};
const tab = (page: Page, name: string) => page.getByRole('tab', { name }).click();
const present = (page: Page) => preview(page).locator('section.present');

async function newDeck(page: Page, startDeck: (o?: object) => Promise<DeckServer>) {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  return deck;
}

test('import an SVG, animate its groups, preview and play', async ({ page, startDeck }) => {
  const deck = await newDeck(page, startDeck);
  await page.getByTestId('image-input').setInputFiles({
    name: 'embryo.svg',
    mimeType: 'image/svg+xml',
    buffer: embryo,
  });
  await expect.poll(() => deck.read()).toContain('data-ss-svg="svg1"');
  const saved = doc(deck.read()).querySelector('svg[data-ss-svg]')!;
  expect(saved.getAttribute('data-ss-src')).toBe('assets/embryo.svg');
  expect(saved.getAttribute('style')).toMatch(/position: absolute;.*height: \d+px/);
  expect(saved.querySelector('#svg1-PGCs--1')).not.toBeNull();
  expect(deck.read('assets/embryo.svg')).toContain('id="PGCs"');
  await expect(present(page).locator('svg[data-ss-svg]')).toBeVisible();

  // Layer tree: selecting a group outlines it on the canvas.
  await tab(page, 'Layers');
  const tree = page.getByRole('tree', { name: 'SVG layers' });
  await expect(tree.getByRole('button', { name: /^PGCs \(/ })).toBeVisible();
  await tree.getByRole('button', { name: /^PGCs \(/ }).click();
  await expect(present(page).locator('#svg1-PGCs')).toHaveAttribute('data-ss-layer-hl', '');

  // Animate: a plain click "appear" is a native reveal fragment on the group.
  await tab(page, 'Animate');
  await expect(page.getByRole('combobox', { name: 'Layer' })).toHaveValue('svg1-PGCs');
  await page.getByRole('button', { name: '+ Add animation' }).click();
  const steps = page.getByRole('list', { name: 'Animation steps' });
  await expect(steps.getByRole('button', { name: 'PGCs: Appear, On click' })).toBeVisible();
  await expect
    .poll(() => doc(deck.read()).querySelector('#svg1-PGCs')?.getAttribute('class'))
    .toBe('fragment');
  // Fragments stay visible in the editor after the slide is re-rendered.
  await expect(present(page).locator('#svg1-PGCs')).toHaveClass(/visible/);
  await expect(present(page).locator('#svg1-PGCs')).toHaveCSS('opacity', '1');

  // Move, one by one: a runtime step with a placeholder fragment.
  await page.getByLabel('Effect').selectOption('move');
  await expect
    .poll(() => animOf(deck.read())?.steps)
    .toEqual([{ id: 'a1', target: 'svg1-PGCs', trigger: 'click', type: 'move', by: [100, 0] }]);
  expect(doc(deck.read()).querySelector('#svg1-PGCs')!.hasAttribute('class')).toBe(false);
  expect(doc(deck.read()).querySelector('[data-svg-step="a1"]')!.className).toBe('fragment');
  await page.getByLabel('One by one').check();
  await expect
    .poll(() => animOf(deck.read())?.steps[0])
    .toMatchObject({ each: true, stagger: 150 });
  // Build order + badge on the group.
  await expect(
    page.getByRole('region', { name: 'Build order' }).getByRole('list', { name: 'Steps' }),
  ).toContainText('PGCs: Move');
  await expect(preview(page).getByTestId('step-badges').locator('span')).toHaveText(['1']);

  // Drag on the canvas: the distance is added to `by` (root SVG units).
  await page.getByRole('button', { name: 'Drag on canvas…' }).click();
  const cell = present(page).locator('#svg1-PGCs--2');
  await expect(present(page).locator('#svg1-PGCs')).toHaveAttribute('data-ss-move-target', '');
  const cellX = async () => Math.round((await cell.boundingBox())!.x);
  const drag = async (dx: number, dy: number) => {
    const box = (await cell.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + dx / 2, box.y + box.height / 2 + dy / 2, {
      steps: 4,
    });
    await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 4 });
    await page.mouse.up();
  };
  const byOf = () => (animOf(deck.read())?.steps[0]?.by as number[] | undefined) ?? [0, 0];
  const x0 = await cellX();
  await drag(120, 30);
  await expect.poll(() => byOf()[0]).toBeGreaterThan(150);
  expect(byOf()[1]).toBeGreaterThan(20);
  // The group stays where it was dropped (the end state is shown again after the change).
  await page.waitForTimeout(500);
  expect(Math.abs((await cellX()) - (x0 + 120))).toBeLessThan(12);
  await expect(present(page).locator('#svg1-PGCs')).toHaveAttribute('data-ss-move-target', '');
  // A second drag adds only its own distance.
  const before = byOf()[0]!;
  await drag(-60, 0);
  await expect.poll(() => byOf()[0]).toBeLessThan(before);
  await page.waitForTimeout(500);
  expect(Math.abs((await cellX()) - (x0 + 60))).toBeLessThan(12);
  await page.getByRole('button', { name: 'Done dragging' }).click();
  await expect(present(page).locator('[data-ss-move-target]')).toHaveCount(0);

  // ▶ previews the run, then the authored markup comes back.
  const animations = () =>
    present(page)
      .locator('#svg1-PGCs--1')
      .evaluate((el) => el.getAnimations().length);
  await page.getByRole('button', { name: 'Preview: PGCs: Move' }).click();
  await expect.poll(animations).toBeGreaterThan(0);
  await expect.poll(animations, { timeout: 10_000 }).toBe(0);

  // A text fragment, then Play slide: later steps hidden, played in order, then reset.
  await present(page).locator('h1').click();
  await page.getByLabel('Fragment').selectOption('fade-in');
  const h1 = present(page).locator('h1');
  await expect(h1).toHaveCSS('opacity', '1');
  await page.getByRole('tab', { name: 'Animate' }).click();
  await page.getByRole('button', { name: 'Play slide' }).click();
  const html = preview(page).locator('html');
  await expect(html).toHaveClass(/ss-playing/);
  await expect(h1).toHaveCSS('opacity', '0');
  // …and fades in at its step while Play is still running.
  await expect
    .poll(
      () =>
        h1.evaluate(
          (el) =>
            `${getComputedStyle(el).opacity} ${el.ownerDocument.documentElement.classList.contains('ss-playing')}`,
        ),
      { timeout: 10_000, intervals: [100] },
    )
    .toBe('1 true');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await expect(html).not.toHaveClass(/ss-playing/, { timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Play slide' })).toBeVisible();

  // Undo: back to a native fade, then no animation, then no SVG.
  const undo = page.getByRole('button', { name: 'Undo' });
  for (let i = 0; i < 5; i++) await undo.click();
  await expect.poll(() => animOf(deck.read())).toBeNull();
  await expect
    .poll(() => doc(deck.read()).querySelector('#svg1-PGCs')?.getAttribute('class'))
    .toBe('fragment');
  await undo.click();
  await undo.click();
  await expect.poll(() => doc(deck.read()).querySelector('svg')).toBeNull();
});

const FOREIGN = `<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="lib/reveal/reveal.css">
    <link rel="stylesheet" href="lib/reveal/theme/white.css" id="theme">
  </head>
  <body>
    <div class="reveal">
      <div class="slides">
        <section>
          <h2 class="fragment">Embryo</h2>
          <img src="assets/embryo.svg" alt="An embryo" style="position: absolute; left: 100px; top: 200px; width: 1449px; height: 588px; max-width: none; max-height: none">
        </section>
        <section><h2>End</h2></section>
      </div>
    </div>
    <script src="lib/reveal/reveal.js"></script>
    <script src="lib/reveal/plugin/notes.js"></script>
    <script>
      Reveal.initialize({ width: 1920, height: 1080, center: false, hash: false, plugins: [RevealNotes] });
    </script>
  </body>
</html>
`;

test('make an SVG image animatable; the deck plays without slidesmith', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck({
    files: { 'index.html': FOREIGN, 'assets/embryo.svg': embryo.toString('utf8') },
    withLib: true,
  });
  await page.goto(deck.url);
  await waitForPreview(page);
  await present(page).locator('img').click();
  await tab(page, 'Animate');
  await page.getByRole('button', { name: 'Make animatable' }).click();
  await expect.poll(() => deck.read()).toContain('data-ss-svg="svg1"');
  const svg = doc(deck.read()).querySelector('svg')!;
  expect(svg.getAttribute('aria-label')).toBe('An embryo');
  expect(svg.getAttribute('style')).toContain('left: 100px; top: 200px; width: 1449px');
  expect(doc(deck.read()).querySelector('img')).toBeNull();

  // The first animation asks to add the svg-anim plugin to the deck.
  await page.getByRole('combobox', { name: 'Layer' }).selectOption('svg1-PGCs');
  await page.getByRole('button', { name: '+ Add animation' }).click();
  const dialog = page.getByRole('dialog', { name: 'Enable SVG animation' });
  await dialog.getByRole('button', { name: 'Enable' }).click();
  await expect.poll(() => deck.read()).toContain('plugins: [RevealNotes, SlidesmithSvgAnim]');
  expect(deck.read()).toContain('<script src="lib/svg-anim/svg-anim.js"></script>');
  await expect(
    page
      .getByRole('list', { name: 'Animation steps' })
      .getByRole('button', { name: 'PGCs: Appear, On click' }),
  ).toBeVisible();
  await page.getByLabel('Effect').selectOption('scale');
  await page.getByLabel('Start').selectOption('entry');
  await expect
    .poll(() => animOf(deck.read())?.steps[0])
    .toMatchObject({
      type: 'scale',
      to: 1.5,
      trigger: 'entry',
    });
  await expect(page.getByText('Saved')).toBeVisible();

  // The saved deck on its own (served as a plain file): the entry animation scales the cells.
  await page.goto(`${deck.url}deck/index.html`);
  await page.waitForFunction(() =>
    (window as unknown as { Reveal?: { isReady(): boolean } }).Reveal?.isReady(),
  );
  const width = () =>
    page.locator('#svg1-PGCs').evaluate((el) => Math.round(el.getBoundingClientRect().width));
  await expect.poll(width).toBeGreaterThan(0);
  const before = await page
    .locator('#svg1-PGCs')
    .evaluate((el) => (el as SVGGraphicsElement).getBBox().width);
  // getBBox ignores transforms; the rendered width grows to about 1.5× the unscaled rendering.
  const scaleNow = () =>
    page.locator('#svg1-PGCs').evaluate((el) => {
      const svg = el.closest('svg')!;
      const k = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
      return (
        Math.round(
          (el.getBoundingClientRect().width / k / (el as SVGGraphicsElement).getBBox().width) * 10,
        ) / 10
      );
    });
  expect(before).toBeGreaterThan(0);
  await expect.poll(scaleNow).toBeCloseTo(1.5, 0);
});

test('an SVG picture outside the deck folder is copied in when made animatable', async ({
  page,
  startDeck,
}) => {
  const outside = FOREIGN.replace(/<img [^>]*>/, '<img src="/Users/someone/Downloads/embryo.svg">');
  const deck = await startDeck({ files: { 'index.html': outside }, withLib: true });
  await page.goto(deck.url);
  await waitForPreview(page);
  await present(page).locator('img').click({ force: true });
  await tab(page, 'Animate');
  await expect(page.getByText('outside the deck folder')).toBeVisible();
  await page.getByTestId('svg-replace-input').setInputFiles({
    name: 'embryo.svg',
    mimeType: 'image/svg+xml',
    buffer: embryo,
  });
  await expect.poll(() => deck.read()).toContain('data-ss-svg="svg1"');
  const svg = doc(deck.read()).querySelector('svg')!;
  expect(svg.getAttribute('data-ss-src')).toBe('assets/embryo.svg');
  // A picture in the flow keeps its natural size instead of filling the slide.
  expect([svg.getAttribute('width'), svg.getAttribute('height')]).toEqual(['1449', '588']);
  expect(deck.read('assets/embryo.svg')).toContain('id="PGCs"');
  await expect(present(page).locator('svg[data-ss-svg]')).toBeVisible();
});
