/**
 * Phase 8b-2: PDF export through reveal.js's print view in a new tab: one page per slide or per
 * build step, speaker notes pages, SVG animation states baked per page, the print bar.
 */
import type { Page } from '@playwright/test';
import { createStarterDeck } from '../../../packages/deck-core/src/index';
import { expect, retype, test, waitForPreview } from './fixtures';

const ANIM = JSON.stringify({
  version: 1,
  steps: [
    { id: 'a1', target: 'svg1-box', trigger: 'click', type: 'move', by: [200, 0], duration: 300 },
    { id: 'a2', target: 'svg1-dot', trigger: 'click', type: 'disappear', duration: 200 },
  ],
});

const SLIDES = `
        <section id="one"><h2>One</h2><aside class="notes">Notes for one</aside></section>
        <section id="two"><h2>Two</h2><p class="fragment">A</p><p class="fragment">B</p></section>
        <section id="three">
          <svg data-ss-svg="svg1" viewBox="0 0 1000 500" style="position: absolute; left: 0px; top: 0px; width: 1600px; height: 800px">
            <g id="svg1-box"><rect x="100" y="100" width="200" height="100" fill="rgb(0,0,200)" /></g>
            <g id="svg1-dot"><circle cx="800" cy="300" r="30" fill="black" /></g>
          </svg>
          <span class="fragment" data-svg-step="a1" data-fragment-index="0" hidden></span>
          <span class="fragment" data-svg-step="a2" data-fragment-index="1" hidden></span>
          <script type="application/json" class="ss-anim">${ANIM}</script>
        </section>
      `;

function deckSource(): string {
  return createStarterDeck({ title: 'Print' }).replace(
    /(<div class="slides">)[\s\S]*?(\n {6}<\/div>)/,
    `$1${SLIDES}$2`,
  );
}

/** Open the PDF dialog with the given options and return the print tab, once it is ready. */
async function openPrint(
  page: Page,
  opts: { perStep?: boolean; notes?: boolean } = {},
): Promise<Page> {
  await page.getByRole('button', { name: 'Export ▾' }).click();
  await page.getByRole('menuitem', { name: /PDF \(print\)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Export PDF' });
  await dialog.getByLabel(opts.perStep ? /One page per build step/ : /One page per slide/).check();
  await dialog.getByLabel(/Include speaker notes/).setChecked(!!opts.notes);
  const popup = page.waitForEvent('popup');
  await dialog.getByRole('button', { name: 'Open print view' }).click();
  const tab = await popup;
  const errors: string[] = [];
  tab.on('pageerror', (e) => errors.push(String(e)));
  await expect(tab.locator('html[data-ss-print-ready]')).toBeAttached({ timeout: 15_000 });
  await expect(dialog.getByRole('status')).toHaveText(/opened in a new tab/);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
  expect(errors).toEqual([]);
  return tab;
}

/** Inline transform/opacity of an SVG group on the n-th page of slide "three", no animations. */
const svgState = (tab: Page, page: number) =>
  tab
    .locator('.pdf-page')
    .filter({ has: tab.locator('section#three') })
    .nth(page)
    .evaluate((p) => {
      const box = p.querySelector('#svg1-box')!;
      const dot = p.querySelector('#svg1-dot')!;
      return {
        box: getComputedStyle(box).transform,
        dot: getComputedStyle(dot).opacity,
        animations: box.getAnimations().length + dot.getAnimations().length,
      };
    });

test('one page per slide: final states, print bar not printed, unsaved edits included', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck({ files: { 'index.html': deckSource() }, withLib: true });
  await page.goto(deck.url);
  await waitForPreview(page);
  await retype(page, '#one h2', 'One edited');
  await page.keyboard.press('Escape');

  const tab = await openPrint(page);
  await expect(tab.locator('.pdf-page')).toHaveCount(3);
  await expect(tab.locator('.pdf-page').first()).toContainText('One edited');
  // All fragments shown on the slide's single page.
  const frags = tab.locator('section#two .fragment');
  await expect(frags).toHaveCount(2);
  for (const f of await frags.all()) await expect(f).toHaveClass(/visible/);
  // The SVG at the end of its steps, as plain styles.
  expect(await svgState(tab, 0)).toEqual({
    box: 'matrix(1, 0, 0, 1, 200, 0)',
    dot: '0',
    animations: 0,
  });
  // No notes pages.
  await expect(tab.locator('.speaker-notes-pdf')).toHaveCount(0);

  // Pages keep the theme's background (the screen-only styling doesn't leak into them).
  await expect
    .poll(() =>
      tab
        .locator('.pdf-page')
        .first()
        .evaluate((p) => getComputedStyle(p).backgroundColor),
    )
    .toBe('rgb(255, 255, 255)');
  const bar = tab.locator('#ss-print-bar');
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('3 pages');
  await tab.emulateMedia({ media: 'print' });
  await expect(bar).toBeHidden();

  // The deck file never gets the print setup.
  expect(deck.read()).not.toContain('data-ss-print');
  expect(deck.read()).not.toContain("'print'");
  await tab.close();
});

test('one page per build step, with speaker notes', async ({ page, startDeck }) => {
  const deck = await startDeck({ files: { 'index.html': deckSource() }, withLib: true });
  await page.goto(deck.url);
  await waitForPreview(page);

  const tab = await openPrint(page, { perStep: true, notes: true });
  // 1 + (1 + 2 fragments) + (1 + 2 SVG steps) pages, and one notes page.
  await expect(tab.locator('.pdf-page')).toHaveCount(7);
  const notes = tab.locator('.speaker-notes-pdf[data-layout="separate-page"]');
  await expect(notes).toHaveCount(1);
  await expect(notes).toContainText('Notes for one');

  // Each page of the animated slide shows the SVG after that step.
  expect(await svgState(tab, 0)).toMatchObject({
    box: expect.stringMatching(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/),
    dot: '1',
  });
  expect(await svgState(tab, 1)).toMatchObject({ box: 'matrix(1, 0, 0, 1, 200, 0)', dot: '1' });
  expect(await svgState(tab, 2)).toMatchObject({
    box: 'matrix(1, 0, 0, 1, 200, 0)',
    dot: '0',
    animations: 0,
  });

  // The options are remembered for the next time.
  await page.getByRole('button', { name: 'Export ▾' }).click();
  await page.getByRole('menuitem', { name: /PDF \(print\)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Export PDF' });
  await expect(dialog.getByLabel(/One page per build step/)).toBeChecked();
  await expect(dialog.getByLabel(/Include speaker notes/)).toBeChecked();
  await tab.close();
});

test('the printed PDF has one page per slide at the slide size', async ({
  page,
  startDeck,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'page.pdf() is Chromium only');
  const deck = await startDeck({ files: { 'index.html': deckSource() }, withLib: true });
  await page.goto(deck.url);
  await waitForPreview(page);
  const tab = await openPrint(page);
  await tab.emulateMedia({ media: 'print' });
  const pdf = (await tab.pdf({ preferCSSPageSize: true, printBackground: true })).toString(
    'latin1',
  );
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(3);
  // 1920×1080 px = 1440×810 pt.
  const boxes = pdf.match(/\/MediaBox\s*\[[^\]]*\]/g) ?? [];
  expect(boxes).toHaveLength(3);
  for (const box of boxes) {
    const [, , w, h] = box
      .replace(/.*\[|\]/g, '')
      .trim()
      .split(/\s+/)
      .map(Number);
    expect(Math.round(w!)).toBe(1440);
    expect(Math.round(h!)).toBe(810);
  }
  await tab.close();
});
