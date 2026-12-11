/**
 * Phase 8b-5a: theme designer — colours, fonts (bundled + own file), sizes as a marked block in
 * theme/custom.css, live in the preview, undoable (also the number style), reset.
 */
import { readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { setCssBlock } from '../../../packages/deck-core/src/index';
import { expect, preview, repo, test, waitForPreview } from './fixtures';

const fontLoaded = (page: Page, family: string) =>
  page.locator('iframe.preview-frame').evaluate(async (f, name) => {
    const doc = (f as HTMLIFrameElement).contentDocument!;
    await doc.fonts.ready;
    return [...doc.fonts].some((x) => x.family.replace(/"/g, '') === name && x.status === 'loaded');
  }, family);

const undo = (page: Page) => page.getByRole('button', { name: 'Undo' }).click();
const redo = (page: Page) => page.getByRole('button', { name: 'Redo' }).click();

test('design the theme: colours, bundled font, size; undo/redo; reset', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  const original = deck.read('theme/custom.css');
  const css = () => deck.read('theme/custom.css');
  const reveal = preview(page).locator('.reveal');
  const h1 = preview(page).locator('section.present h1').first();

  await page.getByRole('button', { name: 'Design…' }).click();
  const panel = page.getByRole('complementary', { name: 'Theme' });
  await expect(panel).toBeVisible();

  // Text colour (typed), shown live and saved into the block.
  const text = panel.getByRole('textbox', { name: 'Text value' });
  await text.fill('#123456');
  await text.press('Enter');
  await expect(reveal).toHaveCSS('color', 'rgb(18, 52, 86)');
  await expect.poll(css).toContain('--r-main-color: #123456;');
  expect(css()).toContain('/* slidesmith: theme (Theme → Design theme…) */');

  // A bundled font is copied into lib/fonts/ and loads from there.
  await panel.getByRole('combobox', { name: 'Headings font' }).selectOption('bundled:inter');
  await expect(h1).toHaveCSS('font-family', /Inter/);
  await expect.poll(css).toContain('--r-heading-font: "Inter", sans-serif;');
  expect(css()).toContain('url("../lib/fonts/inter/inter-latin-400-normal.woff2")');
  expect(existsSync(join(deck.dir, 'lib/fonts/inter/inter-latin-400-normal.woff2'))).toBe(true);
  expect(existsSync(join(deck.dir, 'lib/fonts/inter/LICENSE'))).toBe(true);
  await expect.poll(() => fontLoaded(page, 'Inter')).toBe(true);
  await expect(preview(page).locator('style[data-ss-theme-preview]')).toHaveCount(0);

  // Body size.
  const size = panel.getByRole('spinbutton', { name: 'Body (px)' });
  await size.fill('50');
  await size.press('Enter');
  await expect(reveal).toHaveCSS('font-size', '50px');
  await expect.poll(css).toContain('--r-main-font-size: 50px;');

  // Only the block changed.
  expect(setCssBlock(css(), 'theme', '')).toBe(original);

  // Something else in custom.css (as from the CSS editor) survives undo/redo; a later rule that
  // overrides a panel value is pointed out.
  await expect(panel.getByTestId('theme-overridden')).toHaveCount(0);
  deck.write(
    'theme/custom.css',
    `${css()}.mine { color: red; }\n:root { --r-main-color: #ff0000; }\n`,
  );

  await undo(page);
  await expect.poll(css).not.toContain('--r-main-font-size: 50px;');
  await expect(reveal).toHaveCSS('font-size', '64px');
  await expect(size).toHaveValue('64');
  await expect(panel.getByTestId('theme-overridden')).toContainText('Text');
  await expect(reveal).toHaveCSS('color', 'rgb(255, 0, 0)');
  await undo(page);
  await expect.poll(css).not.toContain('Inter');
  await expect(panel.getByRole('combobox', { name: 'Headings font' })).toHaveValue('');
  expect(css()).toContain('--r-main-color: #123456;');
  await redo(page);
  await expect.poll(css).toContain('--r-heading-font: "Inter", sans-serif;');
  await expect(panel.getByRole('combobox', { name: 'Headings font' })).toHaveValue('bundled:inter');
  expect(css()).toContain('.mine { color: red; }');

  // Reset removes the block (one undo step).
  await panel.getByRole('button', { name: 'Reset to base theme' }).click();
  await expect.poll(css).not.toContain('slidesmith: theme');
  expect(css()).toBe(`${original}.mine { color: red; }\n:root { --r-main-color: #ff0000; }\n`);
  await expect(panel.getByTestId('theme-overridden')).toHaveCount(0);
  await undo(page);
  await expect.poll(css).toContain('--r-main-color: #123456;');
});

test('own font file; number style is undoable', async ({ page, startDeck }) => {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  const css = () => deck.read('theme/custom.css');

  await page.getByRole('button', { name: 'Design…' }).click();
  const panel = page.getByRole('complementary', { name: 'Theme' });
  const font = readFileSync(join(repo, 'build/vendor/fonts/lato/lato-latin-400-normal.woff2'));
  // "Add font file…" in the list opens this input (selectOption gives no user activation for
  // the file chooser, so the test sets the file directly).
  await panel
    .getByLabel('Body font file')
    .setInputFiles({ name: 'Brand Sans.woff2', mimeType: 'font/woff2', buffer: font });
  await expect(panel.getByRole('combobox', { name: 'Body font' })).toHaveValue(
    'file:assets/Brand-Sans.woff2',
  );
  await expect.poll(css).toContain('url("../assets/Brand-Sans.woff2") format("woff2")');
  expect(css()).toContain('--r-main-font: "Brand Sans", sans-serif;');
  await expect(preview(page).locator('.reveal')).toHaveCSS('font-family', /Brand Sans/);
  await expect.poll(() => fontLoaded(page, 'Brand Sans')).toBe(true);

  // Rename the family.
  const family = panel.getByRole('textbox', { name: 'Family name' });
  await family.fill('Brand');
  await family.press('Enter');
  await expect.poll(css).toContain('--r-main-font: "Brand", sans-serif;');

  // Number style (Setup) goes on the undo stack too.
  await panel.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('tab', { name: 'Setup' }).click();
  await page.getByLabel('Slide numbers').selectOption('c/t');
  await expect(page.getByLabel('Number style')).toHaveValue('plain');
  await page.getByLabel('Number style').selectOption('box');
  await expect.poll(css).not.toContain('slide-number');
  await undo(page);
  await expect.poll(css).toContain('.reveal .slide-number {');
  await expect(page.getByLabel('Number style')).toHaveValue('plain');
  expect(css()).toContain('--r-main-font: "Brand", sans-serif;');
});
