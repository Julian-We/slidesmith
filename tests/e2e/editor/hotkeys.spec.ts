/**
 * Phase 9b hotkeys: panel keys (1–8, again = hide), tool keys with the focus on the slide or in
 * the editor, nothing while typing, and the Keyboard shortcuts dialog (reassign, conflict,
 * remove, reset, remembered).
 */
import type { Page } from '@playwright/test';
import { JSDOM } from 'jsdom';
import { expect, preview, test, waitForPreview, type DeckServer } from './fixtures';

const parser = new new JSDOM('').window.DOMParser();
const shapes = (html: string) =>
  parser.parseFromString(html, 'text/html').querySelectorAll('[data-ss-shape]').length;
const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' });
const railTab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });

async function newDeck(page: Page, startDeck: () => Promise<DeckServer>) {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  return deck;
}

/** Click an empty corner of the slide: the preview gets the keyboard focus, nothing selected. */
async function focusSlide(page: Page) {
  const box = (await preview(page).locator('.reveal .slides').boundingBox())!;
  await page.mouse.click(box.x + 8, box.y + box.height - 8);
}

test('panel and tool hotkeys work from the slide and the editor, not while typing', async ({
  page,
  startDeck,
}) => {
  const deck = await newDeck(page, startDeck);
  await focusSlide(page);

  await page.keyboard.press('2');
  await expect(railTab(page, 'Animate')).toHaveAttribute('aria-selected', 'true');
  await expect(inspector(page).getByRole('heading', { name: 'Animate', level: 2 })).toBeVisible();
  // The same key again hides the panel (the rail stays).
  await page.keyboard.press('2');
  await expect(inspector(page)).toHaveCount(0);
  await expect(railTab(page, 'Design')).toBeVisible();
  await page.keyboard.press('1');
  await expect(railTab(page, 'Design')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('8');
  await expect(page.getByTestId('html-editor')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Close' }).first().click();
  await expect(railTab(page, 'Design')).toHaveAttribute('aria-selected', 'true');

  // R: rectangle tool (click = default size).
  await focusSlide(page);
  await page.keyboard.press('r');
  await expect(page.getByRole('button', { name: 'Shape', exact: true })).toHaveAttribute(
    'data-tool',
    'rect',
  );
  const box = (await preview(page).locator('.reveal .slides').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.75);
  await expect.poll(() => shapes(deck.read())).toBe(1);

  // T: a text box, also with the focus in the editor page (here: the rail).
  await railTab(page, 'Design').focus();
  const before = (deck.read().match(/>Text</g) ?? []).length;
  await page.keyboard.press('t');
  await expect.poll(() => (deck.read().match(/>Text</g) ?? []).length).toBe(before + 1);

  // S opens the Shape menu; its tools show their keys.
  await page.keyboard.press('Escape');
  await railTab(page, 'Design').focus();
  await page.keyboard.press('s');
  const menu = page.getByRole('menu', { name: 'Shapes' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Ellipse' })).toContainText('O');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // Typing in the notes doesn't trigger anything.
  const notes = page.locator('.notes-body');
  await notes.click();
  await page.keyboard.type('r2t');
  await expect(notes).toContainText('r2t');
  await expect(railTab(page, 'Design')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Shape', exact: true })).not.toHaveAttribute(
    'data-tool',
  );
});

test('the Keyboard shortcuts dialog changes keys, resolves conflicts and remembers them', async ({
  page,
  startDeck,
}) => {
  await newDeck(page, startDeck);
  const open = async () => {
    await page.getByRole('button', { name: 'slidesmith', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Keyboard shortcuts…' }).click();
    return page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  };
  let dialog = await open();
  // Design → D.
  await dialog.getByRole('button', { name: 'Design: 1', exact: true }).click();
  await expect(
    dialog.getByRole('button', { name: 'Design: press a key', exact: true }),
  ).toBeFocused();
  await page.keyboard.press('d');
  await expect(dialog.getByRole('button', { name: 'Design: D', exact: true })).toBeVisible();
  // Ellipse → R: R belongs to Rectangle, so the dialog asks first.
  await dialog.getByRole('button', { name: 'Ellipse: O', exact: true }).click();
  await page.keyboard.press('r');
  await expect(dialog.getByRole('alert')).toContainText('R is used by Rectangle');
  await dialog.getByRole('button', { name: 'Use here', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Ellipse: R', exact: true })).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: 'Rectangle: no key', exact: true }),
  ).toBeVisible();
  // Backspace removes a key.
  await dialog.getByRole('button', { name: 'Math: M', exact: true }).click();
  await page.keyboard.press('Backspace');
  await expect(dialog.getByRole('button', { name: 'Math: no key', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Remembered; the new key works and shows in the rail tooltip.
  await page.reload();
  await waitForPreview(page);
  await page.getByRole('tab', { name: 'Animate', exact: true }).click();
  await focusSlide(page);
  await page.keyboard.press('d');
  await expect(railTab(page, 'Design')).toHaveAttribute('aria-selected', 'true');
  await expect(railTab(page, 'Design')).toHaveAttribute('data-shortcut', 'D');
  await page.keyboard.press('r');
  await expect(page.getByRole('button', { name: 'Shape', exact: true })).toHaveAttribute(
    'data-tool',
    'ellipse',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Shape', exact: true })).not.toHaveAttribute(
    'data-tool',
  );

  dialog = await open();
  await dialog.getByRole('button', { name: 'Reset to defaults', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Design: 1', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Rectangle: R', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
