/**
 * Phase 9b right column: the icon rail (panels, title, hide/show, editors as rail entries, template
 * mode), adjustable widths (live, remembered, reset, keyboard; thumbnails grow), folding, help on
 * demand, the selection header and Animate in sections.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import {
  expect,
  preview,
  repo,
  slideRows,
  test,
  waitForPreview,
  type DeckServer,
} from './fixtures';

const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' });
const railTab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const title = (page: Page) => page.locator('.panel-title');

async function newDeck(page: Page, startDeck: () => Promise<DeckServer>) {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  return deck;
}

const width = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => Math.round(el.getBoundingClientRect().width));

test('the rail switches panels, hides and shows, and hosts the editors', async ({
  page,
  startDeck,
}) => {
  await newDeck(page, startDeck);
  await expect(title(page)).toHaveText('Design');
  for (const name of ['Animate', 'Layers', 'Setup', 'AI']) {
    await railTab(page, name).click();
    await expect(railTab(page, name)).toHaveAttribute('aria-selected', 'true');
    await expect(title(page)).toHaveText(name);
  }
  // Up/Down move along the rail.
  await railTab(page, 'AI').focus();
  await page.keyboard.press('ArrowUp');
  await expect(railTab(page, 'Setup')).toHaveAttribute('aria-selected', 'true');
  await expect(railTab(page, 'Setup')).toBeFocused();

  // Editors: from the rail and the toolbar; the toolbar button closes its own editor again.
  await railTab(page, 'Edit HTML').click();
  await expect(page.getByTestId('html-editor')).toBeVisible();
  await expect(inspector(page)).toHaveCount(0);
  await railTab(page, 'Custom CSS').click();
  await expect(page.getByRole('complementary', { name: 'Custom CSS' })).toBeVisible();
  await page.getByRole('button', { name: 'Design…' }).click();
  await expect(page.getByRole('complementary', { name: 'Theme' })).toBeVisible();
  await expect(railTab(page, 'Theme')).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Design…' }).click();
  await expect(inspector(page)).toBeVisible();
  await expect(title(page)).toHaveText('Setup');

  // Hiding keeps the rail; the slide gets wider.
  const stage = await width(page, '.stage');
  await page.getByRole('button', { name: 'Hide panel' }).click();
  await expect(inspector(page)).toHaveCount(0);
  await expect(railTab(page, 'Design')).toBeVisible();
  await expect.poll(() => width(page, '.stage')).toBeGreaterThan(stage + 100);
  await railTab(page, 'Layers').click();
  await expect(inspector(page)).toBeVisible();
  await expect(title(page)).toHaveText('Layers');

  // The code panel returns to the previous panel when it closes.
  await page.getByRole('button', { name: 'Code' }).click();
  const dialog = page.getByRole('dialog', { name: /plugins/i });
  if (await dialog.isVisible().catch(() => false)) await dialog.getByRole('button').last().click();
  const code = page.getByRole('complementary', { name: 'Code block' });
  await expect(code).toBeVisible();
  await code.getByRole('button', { name: 'Close' }).click();
  await expect(title(page)).toHaveText('Layers');
});

test('template mode hides the deck-wide rail entries', async ({ page, startDeck }) => {
  await newDeck(page, startDeck);
  await expect(railTab(page, 'Theme')).toBeVisible();
  await page.getByRole('button', { name: 'New slide' }).click();
  await page.getByRole('button', { name: 'New template' }).click();
  await expect(page.getByText('Editing template')).toBeVisible();
  await expect(railTab(page, 'Theme')).toHaveCount(0);
  await expect(railTab(page, 'Custom CSS')).toHaveCount(0);
  await expect(railTab(page, 'Edit HTML')).toBeVisible();
});

test('column widths: drag live, remembered, reset, keyboard; thumbnails grow', async ({
  page,
  startDeck,
}) => {
  await newDeck(page, startDeck);
  const right = page.getByRole('separator', { name: 'Resize inspector' });
  const list = page.getByRole('separator', { name: 'Resize slide list' });
  const col = () => width(page, '.right-column');
  expect(await col()).toBe(300); // the e2e fixture pins the pre-9b width

  // Drag the inspector's edge 100 px to the left.
  const box = (await right.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 60, box.y + 200, { steps: 4 });
  await expect.poll(col).toBeGreaterThan(340); // live while dragging
  await page.mouse.move(box.x + box.width / 2 - 100, box.y + 200, { steps: 4 });
  await page.mouse.up();
  await expect.poll(col).toBe(400);
  await page.reload();
  await waitForPreview(page);
  await expect.poll(col).toBe(400);
  // Keyboard: ArrowLeft widens by 16 px (Shift: 64).
  await right.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(col).toBe(416);
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(col).toBe(352);
  // Double-click: back to the default (360).
  await right.dblclick();
  await expect.poll(col).toBe(360);

  // The slide list: wider list, wider thumbnails (applied on release).
  const thumb = () => width(page, '.slide-list [data-testid="slide-thumb"]');
  expect(await thumb()).toBeLessThanOrEqual(98);
  const lb = (await list.boundingBox())!;
  await page.mouse.move(lb.x + lb.width / 2, lb.y + 300);
  await page.mouse.down();
  await page.mouse.move(lb.x + lb.width / 2 + 120, lb.y + 300, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => width(page, '.slide-list')).toBeGreaterThan(340);
  await expect.poll(thumb).toBeGreaterThan(200);
  await expect(slideRows(page)).toHaveCount(2);
});

test('selection header, folding, help on demand, Animate in sections', async ({
  page,
  startDeck,
}) => {
  await newDeck(page, startDeck);
  const header = page.getByTestId('selection-header');
  await expect(header).toHaveText('Slide 1');
  await page.getByTestId('image-input').setInputFiles({
    name: 'embryo.svg',
    mimeType: 'image/svg+xml',
    buffer: readFileSync(join(repo, 'tests/fixtures/embryo.svg')),
  });
  await expect(preview(page).locator('svg[data-ss-svg]')).toHaveCount(1);
  await expect(header).toHaveText('Inline SVG · embryo.svg');

  // Fold "Arrange", remembered across reloads.
  const fold = inspector(page).getByRole('button', { name: 'Arrange', exact: true });
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(inspector(page).getByRole('button', { name: 'Bring to front' })).toHaveCount(0);

  // Animate: no Object/Slide switch, all sections at once; ⓘ shows the build order help.
  await railTab(page, 'Animate').click();
  await expect(header).toHaveText('Inline SVG · embryo.svg');
  await expect(page.getByRole('button', { name: 'Slide', exact: true })).toHaveCount(0);
  for (const name of ['Build order', 'Auto-animate', 'Transition'])
    await expect(inspector(page).getByRole('region', { name })).toBeVisible();
  const help = inspector(page).getByRole('button', { name: 'About Build order' });
  await expect(inspector(page)).not.toContainText('The order in which elements appear');
  await help.click();
  await expect(inspector(page)).toContainText('The order in which elements appear');

  await page.reload();
  await waitForPreview(page);
  await railTab(page, 'Design').click();
  await preview(page).locator('svg[data-ss-svg]').click();
  await expect(header).toHaveText('Inline SVG · embryo.svg');
  await expect(
    inspector(page).getByRole('button', { name: 'Arrange', exact: true }),
  ).toHaveAttribute('aria-expanded', 'false');
});
