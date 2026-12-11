/**
 * Phase 9a: the editor's appearance (System / Light / Dark from the app menu, remembered in the
 * browser; slides unaffected) and the styled tooltips of icon buttons.
 */
import type { Page } from '@playwright/test';
import { expect, preview, test, waitForPreview } from './fixtures';

const topbarBg = (page: Page) =>
  page.locator('.topbar').evaluate((el) => getComputedStyle(el).backgroundColor);
const slideBg = (page: Page) =>
  preview(page)
    .locator('body')
    .evaluate((el) => getComputedStyle(el).backgroundColor);

async function choose(page: Page, name: 'System' | 'Light' | 'Dark') {
  await page.getByRole('button', { name: 'slidesmith', exact: true }).click();
  const item = page.getByRole('menuitemradio', { name, exact: true });
  await item.click();
  await expect(page.getByRole('menu', { name: 'slidesmith' })).toHaveCount(0);
}

test('the app menu switches the editor between system, light and dark', async ({
  page,
  startDeck,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  const html = page.locator('html');
  await expect(html).not.toHaveAttribute('data-appearance');
  expect(await topbarBg(page)).toBe('rgb(255, 255, 255)');
  const slide = await slideBg(page);

  await choose(page, 'Dark');
  await expect(html).toHaveAttribute('data-appearance', 'dark');
  await expect.poll(() => topbarBg(page)).toBe('rgb(29, 29, 32)');
  expect(await slideBg(page)).toBe(slide);
  await page.getByRole('button', { name: 'slidesmith', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Dark' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('Escape');

  // Remembered; the HTML editor follows.
  await page.reload();
  await waitForPreview(page);
  await expect(html).toHaveAttribute('data-appearance', 'dark');
  await page.getByRole('button', { name: 'Edit HTML' }).click();
  await expect
    .poll(() => page.locator('.cm-editor').evaluate((el) => getComputedStyle(el).backgroundColor))
    .toBe('rgb(29, 29, 32)');

  // Light while the system is dark; System follows the system again.
  await page.emulateMedia({ colorScheme: 'dark' });
  await choose(page, 'Light');
  await expect(html).toHaveAttribute('data-appearance', 'light');
  await expect.poll(() => topbarBg(page)).toBe('rgb(255, 255, 255)');
  await expect
    .poll(() => page.locator('.cm-editor').evaluate((el) => getComputedStyle(el).backgroundColor))
    .toBe('rgb(255, 255, 255)');
  await choose(page, 'System');
  await expect(html).not.toHaveAttribute('data-appearance');
  await expect.poll(() => topbarBg(page)).toBe('rgb(29, 29, 32)');
});

test('icon buttons show their name in a tooltip on hover and keyboard focus', async ({
  page,
  startDeck,
  browserName,
}) => {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  const tip = page.locator('.ss-tooltip');

  await page.getByRole('button', { name: 'Image', exact: true }).hover();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('Image');
  await expect(tip).toContainText('drop / paste');
  await page.locator('.notes-pane').hover();
  await expect(tip).toBeHidden();

  // Keyboard: the first enabled tool after the app menu is "Text box". WebKit on macOS only
  // tabs to buttons with Option held (its "Press Tab to highlight each item" default).
  await page.getByRole('button', { name: 'slidesmith', exact: true }).focus();
  await page.keyboard.press(
    browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab',
  );
  await expect(page.getByRole('button', { name: 'Text box' })).toBeFocused();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('Text box');
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
});
