/**
 * Phase 8b-5b: template mode — editing a template on the canvas (copy of a built-in, new, own),
 * autosaved to the template file, placeholders, image placeholders, rename, Done.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { createStarterDeck } from '../../../packages/deck-core/src/index';
import { expect, preview, slideRows, test, waitForPreview } from './fixtures';

const picker = (page: Page) => page.getByRole('dialog', { name: /New (vertical )?slide/ });
const bar = (page: Page) => page.getByRole('region', { name: 'Template mode' });

async function makePng(page: Page): Promise<Buffer> {
  const url = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 40;
    c.height = 20;
    c.getContext('2d')!.fillRect(0, 0, 40, 20);
    return c.toDataURL('image/png');
  });
  return Buffer.from(url.split(',')[1]!, 'base64');
}

test('edit a copy of a built-in: autosaved template, placeholders, undo, Done', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  await expect(page.getByTestId('save-state')).toHaveText('Saved');
  const index = deck.read();
  const file = join(deck.templatesDir, 'Title-copy.html');
  const tpl = () => (existsSync(file) ? readFileSync(file, 'utf8') : '');

  await page.getByRole('button', { name: 'New slide' }).click();
  await picker(page)
    .getByRole('button', { name: 'Edit a copy of template Title', exact: true })
    .click();
  await expect(bar(page)).toBeVisible();
  await expect(bar(page).getByLabel('Template name')).toHaveValue('Title (copy)');
  await expect.poll(tpl).toContain('data-template-name="Title (copy)"');
  // Only the template; deck-only tools are gone.
  await expect(slideRows(page)).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'New slide' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Present', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Design…' })).toHaveCount(0);

  // Move the subtitle and change its prompt.
  await preview(page).locator('section.present p').click();
  await page.getByRole('tab', { name: 'Design' }).click();
  const x = page.getByRole('spinbutton', { name: 'X' });
  await x.fill('300');
  await x.press('Enter');
  await expect.poll(tpl).toContain('left: 300px');
  await expect(page.getByRole('checkbox', { name: 'Placeholder' })).toBeChecked();
  const prompt = page.getByRole('textbox', { name: 'Prompt' });
  await prompt.fill('Speaker name');
  await prompt.press('Enter');
  await expect.poll(tpl).toContain('data-placeholder="Speaker name"');

  // A new text box becomes a placeholder.
  await page.getByRole('button', { name: 'Text box' }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('checkbox', { name: 'Placeholder' }).check();
  await expect.poll(tpl).toContain('data-placeholder="Text"');

  // Image placeholder box; Undo removes it again.
  await page.getByRole('button', { name: 'Image placeholder' }).click();
  await expect.poll(tpl).toContain('data-ss-image-placeholder="Image"');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(tpl).not.toContain('data-ss-image-placeholder');
  expect(tpl()).not.toContain('<script');
  expect(deck.read()).toBe(index);

  // Done: back to the deck, whose undo history is its own again.
  await bar(page).getByRole('button', { name: 'Done' }).click();
  await expect(bar(page)).toHaveCount(0);
  await expect(slideRows(page)).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  expect(deck.read()).toBe(index);

  // The edited template inserts with its new layout and placeholders.
  await page.getByRole('button', { name: 'New slide' }).click();
  await picker(page).getByRole('button', { name: 'Title (copy)', exact: true }).click();
  await expect.poll(() => deck.read()).toContain('data-placeholder="Speaker name"');
  expect(deck.read()).toMatch(/<p data-placeholder="Speaker name" style="[^"]*left: 300px/);
});

test('new template in a 4:3 deck: picture embedded, rename, edit again', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck({
    files: {
      'index.html': createStarterDeck({ title: 'Four', size: { width: 1440, height: 1080 } }),
    },
    withLib: true,
  });
  writeFileSync(
    join(deck.templatesDir, 'Taken.html'),
    '<section data-template-name="Taken"><h2>Taken</h2></section>',
  );
  await page.goto(deck.url);
  await waitForPreview(page);
  const read = (name: string) => {
    const f = join(deck.templatesDir, name);
    return existsSync(f) ? readFileSync(f, 'utf8') : '';
  };

  await page.getByRole('button', { name: 'New slide' }).click();
  await picker(page).getByRole('button', { name: 'New template' }).click();
  await expect(bar(page).getByLabel('Template name')).toHaveValue('New template');
  await expect.poll(() => read('New template.html')).toContain('data-template-name');

  await page.getByTestId('image-input').setInputFiles({
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: await makePng(page),
  });
  await expect.poll(() => read('New template.html')).toContain('src="data:image/png;base64,');
  const saved = read('New template.html');
  expect(saved).toContain('data-template-size="1440x1080"');
  expect(saved).toContain('data-asset-name="logo.png"');

  // A taken name is refused; a free one renames the file.
  const name = bar(page).getByLabel('Template name');
  await name.fill('Taken');
  await name.press('Enter');
  await expect(bar(page).getByRole('alert')).toHaveText('A template with that name exists.');
  expect(read('Taken.html')).toContain('<h2>Taken</h2>');
  await name.fill('Hero');
  await name.press('Enter');
  await expect.poll(() => read('Hero.html')).toContain('data-template-name="Hero"');
  await expect.poll(() => existsSync(join(deck.templatesDir, 'New template.html'))).toBe(false);
  await bar(page).getByRole('button', { name: 'Done' }).click();
  await expect(bar(page)).toHaveCount(0);

  // Editing a user template edits that file (no copy).
  await page.getByRole('button', { name: 'New slide' }).click();
  await picker(page).getByRole('button', { name: 'Edit template Hero' }).click();
  await expect(bar(page).getByLabel('Template name')).toHaveValue('Hero');
  await expect(preview(page).locator('section.present img')).toHaveCount(1);
  expect(readdirSync(deck.templatesDir).sort()).toEqual(['Hero.html', 'Taken.html']);
  await bar(page).getByRole('button', { name: 'Done' }).click();
  await expect(bar(page)).toHaveCount(0);
});
