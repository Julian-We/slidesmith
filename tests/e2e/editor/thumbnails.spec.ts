/**
 * Phase 8b-1: slide thumbnails in the sidebar (copied from the preview, sandboxed, updated per
 * slide) and the thumbnails ↔ list toggle.
 */
import type { Locator, Page } from '@playwright/test';
import { createStarterDeck } from '../../../packages/deck-core/src/index';
import { expect, preview, retype, slideRows, test, waitForPreview } from './fixtures';

const SLIDES = `
        <section id="s1"><h2>Alpha</h2><p class="fragment">Later point</p></section>
        <section id="s2"><h2>Math</h2><p>Area $x^2$</p></section>
        <section>
          <section id="v1"><h2>Down one</h2></section>
          <section id="v2"><h2>Down two</h2></section>
        </section>
        <section id="s4" data-background-color="rgb(0, 0, 128)"><h2>Dark</h2><script>document.body.setAttribute('data-ran', '1');</script></section>
      `;

function deckSource(): string {
  return createStarterDeck({ title: 'Thumbs' }).replace(
    /(<div class="slides">)[\s\S]*?(\n {6}<\/div>)/,
    `$1${SLIDES}$2`,
  );
}

const thumbOf = (page: Page, row: number): Locator =>
  slideRows(page).nth(row).getByTestId('slide-thumb').locator('iframe');
const frameOf = (page: Page, row: number) => thumbOf(page, row).contentFrame();

test('thumbnails show slides as rendered, follow edits per slide, and run no scripts', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck({ files: { 'index.html': deckSource() }, withLib: true });
  await page.goto(deck.url);
  await waitForPreview(page);

  // 6 rows (the stack row has no thumbnail), 5 thumbnails.
  await expect(slideRows(page)).toHaveCount(6);
  await expect(page.getByTestId('slide-thumb')).toHaveCount(5);
  await expect(slideRows(page).nth(2).getByTestId('slide-thumb')).toHaveCount(0);
  await expect(slideRows(page)).toHaveText([
    /1\s*Alpha/,
    /2\s*Math/,
    /3/,
    /3\.1\s*Down one/,
    /3\.2\s*Down two/,
    /4\s*Dark/,
  ]);

  // Text, with every fragment visible and no editor state.
  const s1 = frameOf(page, 0);
  await expect(s1.locator('h2')).toHaveText('Alpha');
  await expect(s1.locator('.fragment')).toHaveText('Later point');
  await expect
    .poll(() => s1.locator('.fragment').evaluate((el) => getComputedStyle(el).opacity))
    .toBe('1');
  await expect(s1.locator('[data-ss-node], [data-ss-selectable]')).toHaveCount(0);

  // Math as rendered in the preview.
  await expect(frameOf(page, 1).locator('.katex')).toHaveCount(1);

  // Vertical slides are smaller; the current slide's thumbnail is marked.
  const top = (await thumbOf(page, 0).boundingBox())!;
  const vertical = (await thumbOf(page, 3).boundingBox())!;
  expect(Math.round(top.width)).toBe(96);
  expect(Math.round(top.height)).toBe(54);
  expect(Math.round(vertical.width)).toBe(80);
  expect(vertical.x).toBeGreaterThan(top.x);

  // Background colour (drawn outside the section by reveal.js) and reveal's dark-background class.
  const s4 = frameOf(page, 5);
  await expect(s4.locator('h2')).toHaveText('Dark');
  await expect
    .poll(() => s4.locator('.ss-thumb-bg').evaluate((el) => getComputedStyle(el).backgroundColor))
    .toBe('rgb(0, 0, 128)');
  await expect(s4.locator('section')).toHaveClass(/has-dark-background/);

  // Sandboxed: the deck's script ran in the preview, not in the thumbnail.
  await expect(thumbOf(page, 5)).toHaveAttribute('sandbox', 'allow-same-origin');
  await expect(preview(page).locator('body')).toHaveAttribute('data-ran', '1');
  await expect(s4.locator('body')).not.toHaveAttribute('data-ran', '1');

  // Editing slide 1 updates its thumbnail only (slide 2's thumbnail keeps a probe attribute).
  await frameOf(page, 1)
    .locator('section')
    .evaluate((el) => el.setAttribute('data-probe', '1'));
  await retype(page, '#s1 h2', 'Alpha edited');
  await page.keyboard.press('Escape');
  await expect(s1.locator('h2')).toHaveText('Alpha edited');
  await expect(slideRows(page).nth(0)).toHaveText(/1\s*Alpha edited/);
  await expect(frameOf(page, 1).locator('section')).toHaveAttribute('data-probe', '1');

  // Undo goes back in the thumbnail too.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(s1.locator('h2')).toHaveText('Alpha');
});

test('thumbnails ↔ list toggle is remembered in the browser', async ({ page, startDeck }) => {
  const deck = await startDeck({ files: { 'index.html': deckSource() }, withLib: true });
  await page.goto(deck.url);
  await waitForPreview(page);
  const thumbsButton = page.getByRole('button', { name: 'Thumbnails', exact: true });
  const listButton = page.getByRole('button', { name: 'List', exact: true });
  await expect(thumbsButton).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('slide-thumb')).toHaveCount(5);

  await listButton.click();
  await expect(page.getByTestId('slide-thumb')).toHaveCount(0);
  await expect(slideRows(page).nth(0)).toHaveText(/1\s*Alpha/);

  await page.reload();
  await waitForPreview(page);
  await expect(listButton).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('slide-thumb')).toHaveCount(0);

  await thumbsButton.click();
  await expect(page.getByTestId('slide-thumb')).toHaveCount(5);
  await expect(frameOf(page, 0).locator('h2')).toHaveText('Alpha');
  // Nothing about the view is written into the deck.
  expect(deck.read()).toBe(deckSource());
});

test('an AI suggestion does not change the thumbnail until it is accepted', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck({ files: { 'index.html': deckSource() }, withLib: true, ai: true });
  await page.goto(deck.url);
  await waitForPreview(page);
  await page.getByRole('tab', { name: /AI/ }).click();
  deck.aiQueue({ text: '<section><h2>Suggested</h2></section>' });
  await page.getByLabel('Instruction for Claude').fill('Rename');
  await page.getByRole('button', { name: 'Edit slide' }).click();
  const bar = page.getByRole('region', { name: 'AI suggestion' });
  await expect(bar).toContainText('Suggested change to slide 1');
  await expect(preview(page).locator('section.present h2')).toHaveText('Suggested');
  // Longer than the thumbnail delay.
  await page.waitForTimeout(800);
  await expect(frameOf(page, 0).locator('h2')).toHaveText('Alpha');

  await bar.getByRole('button', { name: 'Accept' }).click();
  await expect(frameOf(page, 0).locator('h2')).toHaveText('Suggested');
});
