/**
 * Phase 8b-4: per-deck slide size — choosing it on the create screen, changing it in Setup
 * (positioned content scaled, pictures keep their ratio, one undo step), templates and
 * thumbnails at the deck's ratio, PDF pages at the slide size.
 */
import type { Page } from '@playwright/test';
import { JSDOM } from 'jsdom';
import { createStarterDeck, parseDeck, serializeDeck } from '../../../packages/deck-core/src/index';
import { expect, preview, slideRows, test, waitForPreview } from './fixtures';

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function deckSource(): string {
  return createStarterDeck({ title: 'Size' }).replace(
    /(<div class="slides">)[\s\S]*?(\n {6}<\/div>)/,
    `$1
        <section id="one">
          <h2 style="position: absolute; left: 200px; top: 100px; width: 800px; color: rgb(200, 0, 0)">Title</h2>
          <img src="${PNG}" alt="" style="position: absolute; left: 400px; top: 300px; width: 800px; height: 400px; max-width: none; max-height: none">
        </section>
        <section id="two"><h2>Flow</h2></section>$2`,
  );
}

const canvas = (page: Page) =>
  page.locator('iframe.preview-frame').evaluate((f) => {
    const c = (f as HTMLIFrameElement).contentWindow as unknown as {
      Reveal: { getConfig(): { width: number; height: number } };
    };
    const { width, height } = c.Reveal.getConfig();
    return `${width}x${height}`;
  });

/** Width / height of the editor's preview frame (follows the slide ratio). */
const frameRatio = (page: Page) =>
  page.locator('iframe.preview-frame').evaluate((f) => {
    const r = f.getBoundingClientRect();
    return Math.round((r.width / r.height) * 100) / 100;
  });

test('Setup → Slide size scales positioned content; Undo restores it', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck({ files: { 'index.html': deckSource() }, withLib: true });
  await page.goto(deck.url);
  await waitForPreview(page);
  await page.getByRole('tab', { name: 'Setup' }).click();
  await expect(page.getByTestId('slide-size')).toHaveText('16:9 · 1920×1080');
  // As slidesmith writes it (the first save normalizes the end of the file).
  const original = serializeDeck(parseDeck(deck.read(), new new JSDOM('').window.DOMParser()));

  await page.getByRole('button', { name: 'Change…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Slide size' });
  await dialog.getByRole('radio', { name: /^4:3 / }).check();
  await expect(dialog.getByTestId('slide-size-summary')).toContainText('1 slide has positioned');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('slide-size')).toHaveText('4:3 · 1440×1080');
  await waitForPreview(page);
  await expect.poll(() => canvas(page)).toBe('1440x1080');
  await expect.poll(() => frameRatio(page)).toBe(1.33);

  await expect.poll(() => deck.read()).toContain('width: 1440,');
  const html = deck.read();
  expect(
    await page.evaluate(
      ([h]) => {
        const p = new DOMParser().parseFromString(h!, 'text/html');
        return [
          p.querySelector('#one h2')!.getAttribute('style'),
          p.querySelector('#one img')!.getAttribute('style'),
        ];
      },
      [html],
    ),
  ).toEqual([
    'position: absolute; left: 150px; top: 100px; width: 600px; color: rgb(200, 0, 0)',
    // 800×400 × 0.75, centred in the 600×400 box.
    'position: absolute; left: 300px; top: 350px; width: 600px; height: 300px; max-width: none; max-height: none',
  ]);
  // The preview shows the scaled element.
  await expect(preview(page).locator('#one h2')).toHaveCSS('width', '600px');
  // Slide thumbnails follow the ratio (96 px wide → 72 px tall).
  await expect
    .poll(() =>
      slideRows(page)
        .first()
        .getByTestId('slide-thumb')
        .locator('iframe')
        .evaluate((el) => Math.round(el.getBoundingClientRect().height)),
    )
    .toBe(72);

  // One undo step restores the size and every position.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('slide-size')).toHaveText('16:9 · 1920×1080');
  await expect.poll(() => deck.read()).toBe(original);
  await waitForPreview(page);
  await expect.poll(() => canvas(page)).toBe('1920x1080');

  // Custom size.
  await page.getByRole('button', { name: 'Change…' }).click();
  await dialog.getByRole('radio', { name: 'Custom' }).check();
  await dialog.getByLabel('Width').fill('100');
  await expect(dialog.getByRole('alert')).toContainText('whole pixels');
  await expect(dialog.getByRole('button', { name: 'Apply' })).toBeDisabled();
  await dialog.getByLabel('Width').fill('1600');
  await dialog.getByLabel('Height').fill('900');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByTestId('slide-size')).toHaveText('Custom · 1600×900');
  await expect.poll(() => deck.read()).toContain('height: 900,');

  // Portrait: the editor's frame turns portrait too (not a letterboxed landscape frame).
  await page.getByRole('button', { name: 'Change…' }).click();
  await dialog.getByRole('radio', { name: /^Portrait 9:16 / }).check();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByTestId('slide-size')).toHaveText('Portrait 9:16 · 1080×1920');
  await expect.poll(() => frameRatio(page)).toBe(0.56);
  await waitForPreview(page);
  await expect.poll(() => canvas(page)).toBe('1080x1920');
});

test('create a deck at 4:3; templates are previewed and inserted at that size', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByLabel('Slide size').selectOption({ label: '4:3 (1440×1080)' });
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  expect(deck.read()).toContain('width: 1440,');
  await expect.poll(() => canvas(page)).toBe('1440x1080');

  await page.getByRole('button', { name: 'New slide' }).click();
  const picker = page.getByRole('dialog', { name: 'New slide' });
  const thumb = picker.getByRole('button', { name: 'Title', exact: true }).locator('.tpl-thumb');
  const box = await thumb.boundingBox();
  expect(Math.round((box!.width / box!.height) * 100) / 100).toBeCloseTo(4 / 3, 1);
  await picker.getByRole('button', { name: 'Title', exact: true }).click();
  await expect(picker).toHaveCount(0);
  // Positioned template elements fit inside the 1440 px canvas.
  const right = await preview(page)
    .locator('section.present [style*="left"]')
    .evaluateAll((els) =>
      Math.max(
        ...els.map((el) => {
          const s = (el as HTMLElement).style;
          return parseFloat(s.left) + parseFloat(s.width);
        }),
      ),
    );
  expect(right).toBeLessThanOrEqual(1440);
});

test('PDF pages have the slide size', async ({ page, startDeck, browserName }) => {
  test.skip(browserName !== 'chromium', 'page.pdf() is Chromium only');
  const deck = await startDeck({
    files: {
      'index.html': deckSource().replace('width: 1920,', 'width: 1440,'),
    },
    withLib: true,
  });
  await page.goto(deck.url);
  await waitForPreview(page);
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: /PDF \(print\)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Export PDF' });
  const popup = page.waitForEvent('popup');
  await dialog.getByRole('button', { name: 'Open print view' }).click();
  const tab = await popup;
  await expect(tab.locator('html[data-ss-print-ready]')).toBeAttached({ timeout: 15_000 });
  await tab.emulateMedia({ media: 'print' });
  const pdf = (await tab.pdf({ preferCSSPageSize: true, printBackground: true })).toString(
    'latin1',
  );
  const box = /\/MediaBox\s*\[([^\]]*)\]/.exec(pdf)![1]!.trim().split(/\s+/).map(Number);
  // 1440×1080 px = 1080×810 pt.
  expect(Math.round(box[2]!)).toBe(1080);
  expect(Math.round(box[3]!)).toBe(810);
  await tab.close();
});
