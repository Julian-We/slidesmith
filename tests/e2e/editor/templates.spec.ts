/**
 * Phase 3 end-to-end tests: template picker (built-in + user templates), placeholders, image
 * placeholders, theme switching, the custom-CSS editor and "Save as template".
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import type { Page } from '@playwright/test';
import { parseDeck, serializeDeck, setTheme } from '../../../packages/deck-core/src/index';
import { editText, expect, fixture, preview, slideRows, test, waitForPreview } from './fixtures';

const parser = new new JSDOM('').window.DOMParser();

const BUILTINS = [
  'Title',
  'Section header',
  'Title + bullets',
  'Two columns',
  'Image + caption',
  'Quote',
  'Code',
  'SVG figure + caption',
  'Blank',
];

async function newDeck(
  page: Page,
  startDeck: Parameters<Parameters<typeof test>[2]>[0]['startDeck'],
  opts = {},
) {
  const deck = await startDeck(opts);
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  return deck;
}

function picker(page: Page) {
  return page.getByRole('dialog', { name: /New (vertical )?slide/ });
}

async function addFromTemplate(page: Page, name: string) {
  await page.getByRole('button', { name: 'New slide' }).click();
  await picker(page).getByRole('button', { name, exact: true }).click();
  await expect(picker(page)).toHaveCount(0);
}

/** Elements of the saved deck. */
function saved(html: string, selector: string): Element[] {
  return Array.from(parser.parseFromString(html, 'text/html').querySelectorAll(selector));
}

async function makePng(page: Page, width: number, height: number): Promise<Buffer> {
  const url = await page.evaluate(
    ([w, h]) => {
      const c = document.createElement('canvas');
      c.width = w!;
      c.height = h!;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#e35';
      ctx.fillRect(0, 0, w!, h!);
      return c.toDataURL('image/png');
    },
    [width, height],
  );
  return Buffer.from(url.split(',')[1]!, 'base64');
}

test('the picker shows the built-ins in the deck theme; keyboard picks; one undo step', async ({
  page,
  startDeck,
}) => {
  const deck = await newDeck(page, startDeck);
  await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('moon');
  await expect.poll(() => deck.read()).toContain('lib/reveal/theme/moon.css');

  await page.getByRole('button', { name: 'New slide' }).click();
  const dialog = picker(page);
  await expect(dialog.locator('.tpl-section').first().locator('.tpl-name')).toHaveText(BUILTINS);
  await expect(dialog.getByText('None yet.')).toBeVisible();
  // Thumbnails use the deck's theme: same heading colour as the slide in the preview.
  const thumb = page.frameLocator('iframe[title="Title + bullets preview"]');
  const thumbColor = await thumb.locator('h2').evaluate((el) => getComputedStyle(el).color);
  const previewColor = await preview(page)
    .locator('section.present h1')
    .evaluate((el) => getComputedStyle(el).color);
  expect(thumbColor).toBe(previewColor);

  // The first template has focus; → and Enter pick the second.
  await expect(dialog.getByRole('button', { name: 'Title', exact: true })).toBeFocused();
  const before = deck.read();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect.poll(() => deck.read()).toContain('data-placeholder="Section title"');
  await expect(slideRows(page)).toHaveText([
    /1\s*Untitled/,
    /2\s*\(Section title\)/,
    /3\s*First slide/,
  ]);
  // data-template-name is not copied into the deck.
  expect(deck.read()).not.toContain('data-template-name');

  // The picker remembers the template used last.
  await page.getByRole('button', { name: 'New slide' }).click();
  await expect(
    picker(page).getByRole('button', { name: 'Section header', exact: true }),
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(picker(page)).toHaveCount(0);

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => deck.read()).toBe(before);
});

test('placeholders: prompt only in the editor, typed text saved, unfilled hidden when presenting', async ({
  page,
  startDeck,
}) => {
  const deck = await newDeck(page, startDeck);
  await addFromTemplate(page, 'Title + bullets');
  await expect.poll(() => deck.read()).toContain('<li data-placeholder="First point"></li>');
  const li = preview(page).locator('section.present li').first();
  await expect
    .poll(() => li.evaluate((el) => getComputedStyle(el, '::before').content))
    .toBe('"First point"');

  const h2 = preview(page).locator('section.present h2');
  await editText(page, h2);
  await page.keyboard.type('Agenda');
  await page.keyboard.press('Escape');
  await expect
    .poll(() => deck.read())
    .toMatch(/<h2 data-placeholder="Title" style="[^"]*">Agenda<\/h2>/);
  await expect(slideRows(page).nth(1)).toHaveText(/2\s*Agenda/);

  // Presenting without the editor: the filled title shows, the empty list items don't.
  const show = await page.context().newPage();
  await show.goto(`${deck.url}deck/index.html#/1`);
  await show.waitForFunction(() =>
    (window as unknown as { Reveal?: { isReady(): boolean } }).Reveal?.isReady(),
  );
  const shown = await show.evaluate(() => {
    const s = document.querySelectorAll('.slides > section')[1]!;
    return {
      h2: getComputedStyle(s.querySelector('h2')!).display,
      li: Array.from(s.querySelectorAll('li')).map((l) => getComputedStyle(l).display),
      before: getComputedStyle(s.querySelector('li')!, '::before').content,
    };
  });
  expect(shown).toEqual({ h2: 'block', li: ['none', 'none', 'none'], before: 'none' });
  await show.close();
});

test('an image placeholder is filled by double-click + file picker, fitted into its box', async ({
  page,
  startDeck,
}) => {
  const deck = await newDeck(page, startDeck);
  await addFromTemplate(page, 'Image + caption');
  await expect.poll(() => deck.read()).toContain('data-ss-image-placeholder');
  const box = preview(page).locator('section.present [data-ss-image-placeholder]');
  const chooser = page.waitForEvent('filechooser');
  await box.dblclick();
  await (
    await chooser
  ).setFiles({
    name: 'wide.png',
    mimeType: 'image/png',
    buffer: await makePng(page, 400, 100),
  });
  await expect.poll(() => deck.read()).toContain('src="assets/wide.png"');
  const html = deck.read();
  expect(saved(html, '[data-ss-image-placeholder]')).toHaveLength(0);
  // Box 1200×660 at (360, 190); the 4:1 image becomes 1200×300, centred vertically.
  expect(saved(html, 'img[src="assets/wide.png"]')[0]!.getAttribute('style')).toBe(
    'position: absolute; left: 360px; top: 370px; width: 1200px; height: 300px; max-width: none; max-height: none',
  );
  await expect(page.getByRole('spinbutton', { name: 'W' })).toHaveValue('1200');

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => saved(deck.read(), '[data-ss-image-placeholder]').length).toBe(1);

  // "Choose image…" in the selection bar does the same.
  await box.click();
  const chooser2 = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose image…' }).click();
  await (
    await chooser2
  ).setFiles({
    name: 'tall.png',
    mimeType: 'image/png',
    buffer: await makePng(page, 100, 200),
  });
  await expect.poll(() => deck.read()).toContain('src="assets/tall.png"');
  expect(saved(deck.read(), 'img[src="assets/tall.png"]')[0]!.getAttribute('style')).toContain(
    'left: 795px; top: 190px; width: 330px; height: 660px',
  );
});

test('theme switch updates the preview and the file; undo restores it', async ({
  page,
  startDeck,
}) => {
  const deck = await newDeck(page, startDeck);
  const background = () =>
    preview(page)
      .locator('body')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect.poll(background).toBe('rgb(255, 255, 255)');
  // The file as slidesmith saves it (the first save normalizes the starter's formatting).
  const before = serializeDeck(parseDeck(deck.read(), parser));
  await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('moon');
  await expect.poll(() => deck.read()).toBe(before.replace('theme/white.css', 'theme/moon.css'));
  await waitForPreview(page);
  await expect.poll(background).toBe('rgb(0, 43, 54)');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => deck.read()).toBe(before);
  await expect(page.getByRole('combobox', { name: 'Theme', exact: true })).toHaveValue('white');
});

test('the custom CSS editor saves theme/custom.css with live preview and detects outside changes', async ({
  page,
  startDeck,
}) => {
  const deck = await newDeck(page, startDeck);
  await page.getByRole('button', { name: 'Custom CSS' }).click();
  const editor = page.getByTestId('css-editor').locator('.cm-content');
  await expect(editor).toContainText('--r-main-font-size');
  await editor.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('.reveal h1 { color: rgb(1, 2, 3); }');
  await expect
    .poll(() => deck.read('theme/custom.css'))
    .toBe('.reveal h1 { color: rgb(1, 2, 3); }');
  await expect(page.getByTestId('css-save-state')).toHaveText('Saved');
  await expect
    .poll(() =>
      preview(page)
        .locator('section.present h1')
        .evaluate((el) => getComputedStyle(el).color),
    )
    .toBe('rgb(1, 2, 3)');
  // index.html is not touched by CSS edits.
  expect(deck.read()).not.toContain('rgb(1, 2, 3)');

  deck.write('theme/custom.css', '/* edited elsewhere */');
  await page.keyboard.type(' p { color: red; }');
  await expect(page.getByText('was changed outside slidesmith')).toBeVisible();
  expect(deck.read('theme/custom.css')).toBe('/* edited elsewhere */');
  await page.getByRole('button', { name: 'Overwrite with mine' }).click();
  await expect
    .poll(() => deck.read('theme/custom.css'))
    .toBe('.reveal h1 { color: rgb(1, 2, 3); } p { color: red; }');
});

test('the custom CSS editor offers to add the link when the deck has none', async ({
  page,
  startDeck,
}) => {
  const html = fixture('decks/minimal.html').replace(
    '<section>Slide 1</section>',
    '<section><h2>Slide 1</h2></section>',
  );
  const deck = await startDeck({ files: { 'index.html': html }, withLib: true });
  await page.goto(deck.url);
  await waitForPreview(page);
  await page.getByRole('button', { name: 'Custom CSS' }).click();
  await expect(page.getByText('will be created when you start typing')).toBeVisible();
  await page.getByRole('button', { name: 'Add to deck' }).click();
  await expect.poll(() => deck.read()).toContain('<link rel="stylesheet" href="theme/custom.css">');
  await expect(page.getByRole('button', { name: 'Add to deck' })).toHaveCount(0);
  await page.getByTestId('css-editor').locator('.cm-content').click();
  await page.keyboard.type('.reveal h2 { color: rgb(9, 8, 7); }');
  await expect.poll(() => existsSync(join(deck.dir, 'theme/custom.css'))).toBe(true);
  await expect
    .poll(() =>
      preview(page)
        .locator('section.present h2')
        .evaluate((el) => getComputedStyle(el).color),
    )
    .toBe('rgb(9, 8, 7)');
});

test('save a slide as a template, use it in another deck (image moves to assets/), delete it', async ({
  page,
  startDeck,
}) => {
  const first = await newDeck(page, startDeck);
  await page.getByRole('button', { name: /2\s*First slide/ }).click();
  await page.getByTestId('image-input').setInputFiles({
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: await makePng(page, 200, 100),
  });
  await expect.poll(() => first.read()).toContain('assets/logo.png');
  await page.getByRole('button', { name: 'Slide 2 actions' }).click();
  await page.getByRole('menuitem', { name: 'Save as template…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save as template' });
  await expect(dialog.getByLabel('Name')).toHaveValue('First slide');
  await dialog.getByLabel('Name').fill('Logo slide');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  const file = join(first.templatesDir, 'Logo slide.html');
  await expect.poll(() => existsSync(file)).toBe(true);
  const template = readFileSync(file, 'utf8');
  expect(template).toContain('data-template-name="Logo slide"');
  expect(template).toContain('<li data-placeholder="First point"></li>');
  expect(template).toMatch(
    /<img src="data:image\/png;base64,[^"]+"[^>]* data-asset-name="logo.png"/,
  );

  // Saving again under the same name asks before replacing.
  await page.getByRole('button', { name: 'Slide 2 actions' }).click();
  await page.getByRole('menuitem', { name: 'Save as template…' }).click();
  await dialog.getByLabel('Name').fill('Logo slide');
  await dialog.getByLabel('Turn text into placeholders').uncheck();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await dialog.getByRole('button', { name: 'Replace it' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => readFileSync(file, 'utf8')).toContain('<li>First point</li>');

  // A second deck with the same config folder.
  const page2 = await page.context().newPage();
  const second = await newDeck(page2, startDeck, { templatesDir: first.templatesDir });
  await page2.getByRole('button', { name: 'New slide' }).click();
  const mine = picker(page2).getByRole('region', { name: 'My templates' });
  await mine.getByRole('button', { name: 'Logo slide', exact: true }).click();
  await expect.poll(() => second.read()).toContain('src="assets/logo.png"');
  expect(
    readFileSync(join(second.dir, 'assets/logo.png')).equals(
      readFileSync(join(first.dir, 'assets/logo.png')),
    ),
  ).toBe(true);
  expect(second.read()).not.toContain('data:image');
  expect(second.read()).not.toContain('data-asset-name');

  // Delete it from the picker.
  await page2.getByRole('button', { name: 'New slide' }).click();
  page2.once('dialog', (d) => void d.accept());
  await picker(page2).getByRole('button', { name: 'Delete template Logo slide' }).click();
  await expect(picker(page2).getByText('None yet.')).toBeVisible();
  expect(readdirSync(first.templatesDir)).toEqual([]);
  await page2.close();
});

test('broken user templates are listed but cannot be used', async ({ page, startDeck }) => {
  const deck = await startDeck();
  writeFileSync(join(deck.templatesDir, 'two.html'), '<section>a</section><section>b</section>');
  writeFileSync(
    join(deck.templatesDir, 'ok.html'),
    '<section data-template-name="Fine"><h2 onclick="alert(1)">Hi</h2><script>window.hacked = 1</script></section>',
  );
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  await page.getByRole('button', { name: 'New slide' }).click();
  const mine = picker(page).getByRole('region', { name: 'My templates' });
  await expect(mine.getByRole('button', { name: 'Two', exact: true })).toBeDisabled();
  await mine.getByRole('button', { name: 'Fine', exact: true }).click();
  await expect.poll(() => deck.read()).toContain('<h2>Hi</h2>');
  expect(deck.read()).not.toContain('hacked');
  expect(deck.read()).not.toContain('onclick');
});

test('switching the theme of the kitchen-sink deck changes only the theme link', async ({
  page,
  startDeck,
}) => {
  const embryo = fixture('embryo.svg')
    .replace(/<\?xml[^>]*\?>\s*/, '')
    .replace(/<!DOCTYPE[^>]*>\s*/, '');
  const source = fixture('decks/kitchen-sink.html').replace('<!-- EMBRYO_SVG -->', embryo);
  const deck = await startDeck({ files: { 'index.html': source }, withLib: true });
  await page.goto(deck.url);
  await waitForPreview(page);
  await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('serif');
  const expected = parseDeck(source, parser);
  setTheme(expected, 'serif');
  await expect.poll(() => deck.read()).toBe(serializeDeck(expected));
});
