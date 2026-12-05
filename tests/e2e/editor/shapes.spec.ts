/**
 * Phase 5c-1 in the editor: drawing shapes (drag, click), parametric resize, styling with theme
 * colours, text in shapes, lines/arrows with end-point and bend handles, pen and freehand paths,
 * convert to path + point editing, animating a shape, and auto-animate pairing.
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import type { Page } from '@playwright/test';
import { expect, preview, slideRows, test, waitForPreview, type DeckServer } from './fixtures';

const parser = new new JSDOM('').window.DOMParser();
const doc = (html: string) => parser.parseFromString(html, 'text/html');
const tab = (page: Page, name: string) => page.getByRole('tab', { name }).click();
const present = (page: Page) => preview(page).locator('section.present');

/** Canvas px (1920×1080) → page coordinates. */
async function canvas(page: Page) {
  const box = (await preview(page).locator('.reveal .slides').boundingBox())!;
  const k = box.width / 1920;
  return (x: number, y: number) => ({ x: box.x + x * k, y: box.y + y * k, k });
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}

async function chooseShape(page: Page, name: string) {
  await page.getByRole('button', { name: 'Shape ▾' }).click();
  await page
    .getByRole('menu', { name: 'Shapes' })
    .getByRole('menuitem', { name, exact: true })
    .click();
}

const num = (style: string | null | undefined, prop: string) => {
  const m = new RegExp(`(?:^|;)\\s*${prop}:\\s*(-?[\\d.]+)`).exec(style ?? '');
  return m ? Number(m[1]) : NaN;
};

async function newDeck(page: Page, startDeck: () => Promise<DeckServer>) {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  return {
    ...deck,
    shapes: () => Array.from(doc(deck.read()).querySelectorAll('[data-ss-shape]')),
  };
}

const params = (el: Element) =>
  JSON.parse(el.getAttribute('data-ss-shape')!) as Record<string, unknown>;
const body = (el: Element) => el.querySelector('g > path:not([data-ss-head])')!;

test('draw shapes, resize parametrically, style with theme colours, type text', async ({
  page,
  startDeck,
}) => {
  test.setTimeout(60_000);
  const deck = await newDeck(page, startDeck);
  await tab(page, 'Design');

  // Rectangle by drag.
  let at = await canvas(page);
  await chooseShape(page, 'Rectangle');
  await expect(page.getByRole('button', { name: 'Shape ▾' })).toHaveAttribute('data-tool', 'rect');
  await drag(page, at(200, 600), at(600, 800));
  await expect.poll(() => deck.shapes().length).toBe(1);
  const rect = () => deck.shapes()[0]!;
  expect(params(rect())).toMatchObject({ type: 'rect' });
  const style = rect().getAttribute('style');
  expect(Math.abs(num(style, 'left') - 200)).toBeLessThanOrEqual(2);
  expect(Math.abs(num(style, 'width') - 400)).toBeLessThanOrEqual(2);
  expect(Math.abs(num(style, 'height') - 200)).toBeLessThanOrEqual(2);
  expect(rect().querySelector('g')!.getAttribute('style')).toContain('var(--r-link-color');
  // The new shape is selected.
  const panel = page.getByRole('region', { name: 'Shape' });
  await expect(panel).toBeVisible();

  // Stroke from the palette, width 10.
  await panel.getByRole('button', { name: 'Stroke: #000000' }).click();
  await expect
    .poll(() => rect().querySelector('g')!.getAttribute('style'))
    .toContain('stroke: #000000');
  await panel.getByLabel('Width').fill('10');
  await panel.getByLabel('Width').press('Enter');
  await expect
    .poll(() => rect().querySelector('g')!.getAttribute('style'))
    .toContain('stroke-width: 10');

  // Resize (corner handle): geometry regenerated, stroke width unchanged, one undo step.
  const se = preview(page).locator('.moveable-control.moveable-se');
  const h = (await se.boundingBox())!;
  const before = rect().getAttribute('style');
  await drag(
    page,
    { x: h.x + h.width / 2, y: h.y + h.height / 2 },
    {
      x: h.x + h.width / 2 + 200 * at(0, 0).k,
      y: h.y + h.height / 2,
    },
  );
  await expect.poll(() => num(rect().getAttribute('style'), 'width')).toBeGreaterThan(560);
  const w = num(rect().getAttribute('style'), 'width');
  expect(rect().querySelector('svg')!.getAttribute('viewBox')).toBe(
    `0 0 ${w} ${num(rect().getAttribute('style'), 'height')}`,
  );
  expect(rect().querySelector('g')!.getAttribute('style')).toContain('stroke-width: 10');
  expect(body(rect()).getAttribute('d')).toContain(`L ${w} `);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => rect().getAttribute('style')).toBe(before);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect.poll(() => num(rect().getAttribute('style'), 'width')).toBe(w);

  // Theme colours follow a theme switch.
  const shapePath = present(page).locator('[data-ss-shape] g > path').first();
  await expect(shapePath).toHaveCSS('fill', 'rgb(42, 118, 221)');
  await page.getByLabel('Theme').selectOption('black');
  await expect(shapePath).toHaveCSS('fill', 'rgb(66, 175, 250)');

  // Text: double-click, type, Esc; alignment.
  await present(page).locator('[data-ss-shape]').dblclick();
  const text = present(page).locator('[data-ss-shape-text]');
  await expect(text).toHaveAttribute('contenteditable', 'true');
  await page.keyboard.type('Label');
  await page.keyboard.press('Escape');
  await expect.poll(() => rect().querySelector('[data-ss-shape-text]')?.textContent).toBe('Label');
  await panel.getByRole('button', { name: 'Text left' }).click();
  await expect
    .poll(() => rect().querySelector('[data-ss-shape-text]')!.getAttribute('style'))
    .toContain('justify-content: flex-start');

  // An empty text is not kept (and leaves no undo step).
  await page.keyboard.press('Escape');
  at = await canvas(page);
  await chooseShape(page, 'Star');
  await page.mouse.click(at(1400, 300).x, at(1400, 300).y);
  await expect.poll(() => deck.shapes().length).toBe(2);
  const star = () => deck.shapes()[1]!;
  expect(params(star())).toMatchObject({ type: 'star', points: 5 });
  expect(num(star().getAttribute('style'), 'width')).toBe(240);
  const html = deck.read();
  await present(page).locator('[data-ss-shape]').nth(1).dblclick();
  await expect(present(page).locator('[data-ss-shape-text]')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(present(page).locator('[data-ss-shape-text]')).toHaveCount(1);
  await expect.poll(() => deck.read()).toBe(html);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => deck.shapes().length).toBe(1);
});

test('lines and arrows: end points, bend, heads; pen and freehand; edit points', async ({
  page,
  startDeck,
}) => {
  test.setTimeout(60_000);
  const deck = await newDeck(page, startDeck);
  await tab(page, 'Design');
  let at = await canvas(page);

  // Curved arrow by drag.
  await chooseShape(page, 'Curved arrow');
  await drag(page, at(300, 500), at(900, 500));
  await expect.poll(() => deck.shapes().length).toBe(1);
  const arrow = () => deck.shapes()[0]!;
  const ends = () => {
    const p = params(arrow()) as { from: number[]; to: number[]; bend: number };
    const s = arrow().getAttribute('style');
    const l = num(s, 'left');
    const t = num(s, 'top');
    return {
      from: [p.from[0]! + l, p.from[1]! + t],
      to: [p.to[0]! + l, p.to[1]! + t],
      bend: p.bend ?? 0,
    };
  };
  expect(params(arrow())).toMatchObject({ type: 'line', end: 'triangle' });
  expect(Math.abs(ends().bend + 150)).toBeLessThan(3);
  expect(Math.abs(ends().from[1]! - 500)).toBeLessThan(3);
  expect(arrow().querySelectorAll('[data-ss-head="fill"]')).toHaveLength(1);
  // Lines have no resize handles.
  await expect(preview(page).locator('.moveable-control.moveable-se')).toHaveCount(0);

  // Drag the end point down.
  await drag(page, at(900, 500), at(900, 700));
  await expect.poll(() => Math.round(ends().to[1]!)).toBeGreaterThan(690);
  expect(Math.abs(ends().from[0]! - 300)).toBeLessThan(3);
  // Bend handle to straight (snaps when close).
  at = await canvas(page);
  const e = ends();
  const mid = { x: (e.from[0]! + e.to[0]!) / 2, y: (e.from[1]! + e.to[1]!) / 2 };
  const len = Math.hypot(e.to[0]! - e.from[0]!, e.to[1]! - e.from[1]!);
  const n = { x: (e.to[1]! - e.from[1]!) / len, y: -(e.to[0]! - e.from[0]!) / len };
  const handle = { x: mid.x + (n.x * e.bend) / 2, y: mid.y + (n.y * e.bend) / 2 };
  await drag(page, at(handle.x, handle.y), at(mid.x + 2, mid.y + 2));
  await expect.poll(() => ends().bend).toBe(0);
  // Heads.
  const panel = page.getByRole('region', { name: 'Shape' });
  await panel.getByLabel('Start').selectOption('circle');
  await expect.poll(() => arrow().querySelectorAll('[data-ss-head="fill"]').length).toBe(2);

  // Pen: three points, click the first one again → closed path.
  await page.keyboard.press('Escape');
  at = await canvas(page);
  await chooseShape(page, 'Pen');
  for (const [x, y] of [
    [1200, 200],
    [1600, 250],
    [1400, 500],
  ] as const) {
    await page.mouse.click(at(x, y).x, at(x, y).y);
  }
  await page.mouse.click(at(1200, 200).x, at(1200, 200).y);
  await expect.poll(() => deck.shapes().length).toBe(2);
  const pen = () => deck.shapes()[1]!;
  expect(params(pen())).toMatchObject({ type: 'path', closed: true });
  expect(body(pen()).getAttribute('d')).toMatch(/Z$/);
  expect(Math.abs(num(pen().getAttribute('style'), 'left') - 1200)).toBeLessThan(3);

  // Freehand: an open, smoothed path.
  await page.keyboard.press('Escape');
  at = await canvas(page);
  await chooseShape(page, 'Freehand');
  await page.mouse.move(at(200, 900).x, at(200, 900).y);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) {
    const p = at(200 + i * 30, 900 + Math.sin(i / 3) * 60);
    await page.mouse.move(p.x, p.y);
  }
  await page.mouse.up();
  await expect.poll(() => deck.shapes().length).toBe(3);
  const free = () => deck.shapes()[2]!;
  expect(params(free())).toMatchObject({ type: 'path', closed: false });
  expect(body(free()).getAttribute('d')).toContain('C ');

  // Point editing: drag the pen path's first point; the box follows.
  await page.keyboard.press('Escape');
  await present(page)
    .locator('[data-ss-shape]')
    .nth(1)
    .click({ position: { x: 60, y: 30 } });
  await panel.getByRole('button', { name: 'Edit points…' }).click();
  await expect(panel.getByRole('button', { name: 'Done editing points' })).toBeVisible();
  at = await canvas(page);
  await drag(page, at(1200, 200), at(1100, 150));
  await expect.poll(() => num(pen().getAttribute('style'), 'left')).toBeLessThan(1110);
  expect(body(pen()).getAttribute('d')).toMatch(/Z$/);
  // Still editing after the change (re-attached to the re-rendered shape).
  await expect(panel.getByRole('button', { name: 'Done editing points' })).toBeVisible();
  await panel.getByRole('button', { name: 'Done editing points' }).click();
});

test('convert to path, animate a shape, auto-animate pairs shapes', async ({ page, startDeck }) => {
  test.setTimeout(60_000);
  const deck = await newDeck(page, startDeck);
  await tab(page, 'Design');
  const at = await canvas(page);
  await chooseShape(page, 'Ellipse');
  await drag(page, at(800, 400), at(1100, 700));
  await expect.poll(() => deck.shapes().length).toBe(1);
  const shape = () => deck.shapes()[0]!;
  const panel = page.getByRole('region', { name: 'Shape' });
  const d = body(shape()).getAttribute('d');
  await panel.getByRole('button', { name: 'Convert to path' }).click();
  await expect.poll(() => params(shape()).type).toBe('path');
  expect(body(shape()).getAttribute('d')).toBe(d);
  await panel.getByRole('button', { name: 'Done editing points' }).click();

  // Animate: the shape's group is the target.
  await tab(page, 'Animate');
  const prefix = shape().querySelector('svg')!.getAttribute('data-ss-svg');
  await page.getByLabel('Layer').selectOption(`${prefix}-shape`);
  await page.getByRole('button', { name: '+ Add animation' }).click();
  await page.getByLabel('Effect').selectOption('loop');
  await expect
    .poll(() => doc(deck.read()).querySelector('script.ss-anim')?.textContent ?? '')
    .toMatch(new RegExp(`"target":\\s*"${prefix}-shape"`));

  // A per-slide layer colour from the theme palette (stored as var(), resolved by the runtime).
  await tab(page, 'Design');
  const layerGroup = page.getByRole('region', { name: 'SVG layer on this slide' });
  await layerGroup.getByRole('button', { name: 'Fill: Theme heading' }).click();
  await expect
    .poll(() => shape().querySelector('g')!.getAttribute('data-ss-state') ?? '')
    .toContain('var(--r-heading-color');

  // Without slidesmith (file://): the shape renders with the theme colours and its loop runs.
  const offline = await page.context().newPage();
  await offline.goto(pathToFileURL(join(deck.dir, 'index.html')).href);
  await offline.waitForFunction(() =>
    (window as unknown as { Reveal?: { isReady(): boolean } }).Reveal?.isReady(),
  );
  const offlinePath = offline.locator('section.present [data-ss-shape] g > path').first();
  await expect(offlinePath).toHaveCSS('fill', 'rgb(34, 34, 34)');
  await offline.keyboard.press('ArrowRight');
  await expect
    .poll(() =>
      offline.evaluate(
        () =>
          document
            .querySelector('section.present [data-ss-shape] g')!
            .getAnimations()
            .filter((a) => a.playState === 'running').length,
      ),
    )
    .toBeGreaterThan(0);
  await expect(offlinePath).toHaveCSS('fill', 'rgb(34, 34, 34)');
  await offline.close();
  await tab(page, 'Animate');

  // Duplicate the slide and turn on auto-animate: the shapes share a data-id.
  await page.getByRole('button', { name: 'Slide 1 actions' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(slideRows(page)).toHaveCount(3); // new decks have two slides
  await page.getByRole('button', { name: 'Slide', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Auto-animate from previous slide' }).check();
  await expect
    .poll(() =>
      Array.from(doc(deck.read()).querySelectorAll('[data-ss-shape]')).map((el) =>
        el.getAttribute('data-id'),
      ),
    )
    .toEqual([expect.stringMatching(/^ss-aa-\d+$/), expect.stringMatching(/^ss-aa-\d+$/)]);
  const ids = Array.from(doc(deck.read()).querySelectorAll('[data-ss-shape]')).map((el) =>
    el.getAttribute('data-id'),
  );
  expect(ids[0]).toBe(ids[1]);
});
