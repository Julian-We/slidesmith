/**
 * Inspector sidebar: Design (alt text), Animate → Slide (transition), Layers (restacking a flow
 * slide), Setup (reveal options in the init script, slide background), plus readable insertion,
 * the HTML editor's Format button and "Untitled" slide names.
 */
import { JSDOM } from 'jsdom';
import type { Page } from '@playwright/test';
import { expect, preview, slideRows, test, waitForPreview, type DeckServer } from './fixtures';

const parser = new new JSDOM('').window.DOMParser();
const saved = (html: string, selector: string) =>
  Array.from(parser.parseFromString(html, 'text/html').querySelectorAll(selector));
const initScript = (html: string) =>
  saved(html, 'script:not([src])').find((s) => s.textContent!.includes('Reveal.initialize'))!
    .textContent!;
const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' });
const tab = (page: Page, name: string) => page.getByRole('tab', { name }).click();
const present = (page: Page) => preview(page).locator('section.present');

async function newDeck(page: Page, startDeck: (o?: object) => Promise<DeckServer>) {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  return deck;
}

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

test('inspector: tabs, hide/show, panels open in its place', async ({ page, startDeck }) => {
  await newDeck(page, startDeck);
  await expect(page.getByRole('tab', { name: 'Design' })).toHaveAttribute('aria-selected', 'true');
  await expect(inspector(page)).toContainText('Click an element');
  // Arrow keys move between tabs.
  await page.getByRole('tab', { name: 'Design' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Animate' })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: 'Edit HTML' }).click();
  await expect(inspector(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Inspector' }).click();
  await expect(inspector(page)).toBeVisible();
  await expect(page.getByTestId('html-editor')).toHaveCount(0);

  await page.getByRole('button', { name: 'Hide inspector' }).click();
  await expect(inspector(page)).toHaveCount(0);
  // Remembered across reloads.
  await page.reload();
  await waitForPreview(page);
  await expect(inspector(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Inspector' }).click();
  await expect(page.getByRole('tab', { name: 'Animate' })).toHaveAttribute('aria-selected', 'true');
});

test('setup: deck options land in the init script and show in the preview', async ({
  page,
  startDeck,
}) => {
  const deck = await newDeck(page, startDeck);
  await page.getByRole('button', { name: /2\s*First slide/ }).click();
  await tab(page, 'Setup');
  await expect(preview(page).locator('.reveal .controls .navigate-left')).toBeVisible();

  await page.getByLabel('Slide numbers').selectOption('c/t');
  await expect.poll(() => initScript(deck.read())).toContain("slideNumber: 'c/t',");
  const number = preview(page).locator('.reveal .slide-number');
  await expect(number).toHaveText(/2\s*\/\s*2/);
  // New decks use the plain number style (theme colour, no box) from theme/custom.css.
  await expect(page.getByLabel('Number style')).toHaveValue('plain');
  await expect(number).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(number).toHaveCSS('color', 'rgb(34, 34, 34)');
  await page.getByLabel('Number style').selectOption('box');
  await expect.poll(() => deck.read('theme/custom.css')).not.toContain('slide-number');
  expect(deck.read('theme/custom.css')).toContain('[data-placeholder]:empty');
  await expect(number).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.4)');
  await page.getByLabel('Number style').selectOption('plain');
  await expect.poll(() => deck.read('theme/custom.css')).toContain('.reveal .slide-number {');
  await expect(number).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

  await page.getByLabel('Navigation arrows').uncheck();
  await expect.poll(() => initScript(deck.read())).toContain('controls: false,');
  await expect(preview(page).locator('.reveal .controls .navigate-left')).toBeHidden();
  await page.getByLabel('Progress bar').uncheck();
  await page.getByLabel('Transition').selectOption('fade');
  await expect.poll(() => initScript(deck.read())).toContain("transition: 'fade',");
  expect(initScript(deck.read())).toContain('progress: false,');
  // Only the init script changed; undo goes back one setting at a time.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => initScript(deck.read())).not.toContain('transition');
  await expect(page.getByLabel('Transition')).toHaveValue('slide');
});

test('setup: slide background colour and image; transition per slide', async ({
  page,
  startDeck,
}) => {
  const deck = await newDeck(page, startDeck);
  await page.getByRole('button', { name: /2\s*First slide/ }).click();
  await tab(page, 'Setup');
  const color = page.getByRole('textbox', { name: 'Background colour', exact: true });
  await color.fill('#123456');
  await color.press('Enter');
  await expect.poll(() => saved(deck.read(), 'section[data-background-color]').length).toBe(1);
  expect(saved(deck.read(), 'section')[1]!.getAttribute('data-background-color')).toBe('#123456');
  await expect(preview(page).locator('.backgrounds .slide-background.present')).toHaveCSS(
    'background-color',
    'rgb(18, 52, 86)',
  );
  await expect(page.getByLabel('Background colour picker')).toHaveValue('#123456');

  await page.getByTestId('background-image-input').setInputFiles({
    name: 'bg.png',
    mimeType: 'image/png',
    buffer: await makePng(page),
  });
  await expect
    .poll(() => saved(deck.read(), 'section')[1]!.getAttribute('data-background-image'))
    .toBe('assets/bg.png');
  expect(saved(deck.read(), 'section')[1]!.getAttribute('data-background-size')).toBe('cover');
  await page.getByLabel('Image size').selectOption('contain');
  await expect
    .poll(() => saved(deck.read(), 'section')[1]!.getAttribute('data-background-size'))
    .toBe('contain');
  await page.getByRole('button', { name: 'Remove background image' }).click();
  await expect.poll(() => saved(deck.read(), 'section[data-background-image]').length).toBe(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => saved(deck.read(), 'section[data-background-image]').length).toBe(1);

  await tab(page, 'Animate');
  await page.getByRole('button', { name: 'Slide', exact: true }).click();
  await page.getByLabel('Effect').selectOption('zoom');
  await expect
    .poll(() => saved(deck.read(), 'section')[1]!.getAttribute('data-transition'))
    .toBe('zoom');
  await page.getByLabel('Effect').selectOption('');
  await expect.poll(() => saved(deck.read(), 'section[data-transition]').length).toBe(0);
});

test('setup: decks with an unusual init script explain why options are off', async ({
  page,
  startDeck,
}) => {
  const html = `<!DOCTYPE html><html><head><link rel="stylesheet" href="lib/reveal/reveal.css"></head><body><div class="reveal"><div class="slides"><section><h2>A</h2></section></div></div><script src="lib/reveal/reveal.js"></script><script>const config = { width: 1920, height: 1080 }; Reveal.initialize(config);</script></body></html>`;
  await startDeck({ files: { 'index.html': html }, withLib: true }).then((d) => page.goto(d.url));
  await waitForPreview(page);
  await tab(page, 'Setup');
  await expect(inspector(page)).toContainText('can’t edit here');
  await expect(page.getByLabel('Slide numbers')).toHaveCount(0);
  // Slide settings still work (they are attributes of the slide).
  await expect(page.getByRole('textbox', { name: 'Background colour', exact: true })).toBeEnabled();
});

test('layers: front-to-back list, select, restack freezes a flow slide in one step', async ({
  page,
  startDeck,
}) => {
  const deck = await newDeck(page, startDeck);
  await page.getByRole('button', { name: /2\s*First slide/ }).click();
  await tab(page, 'Layers');
  const rows = page.getByRole('list', { name: 'Layers' }).locator('li');
  await expect(rows).toHaveText([/List: First point/, /First slide/]);

  await rows.nth(1).getByRole('button', { name: 'First slide', exact: true }).click();
  await expect(rows.nth(1)).toHaveClass(/selected/);
  await expect(present(page).locator('h2')).toBeVisible();

  await page.getByRole('button', { name: 'Move up: First slide' }).click();
  await expect(rows).toHaveText([/First slide/, /List: First point/]);
  await expect
    .poll(() => saved(deck.read(), 'section')[1]!.querySelector('h2')!.getAttribute('style'))
    .toMatch(/^position: absolute; left: \d+px; top: \d+px; width: \d+px; z-index: 2$/);
  expect(saved(deck.read(), 'section')[1]!.querySelector('ul')!.getAttribute('style')).toMatch(
    /z-index: 1$/,
  );
  // DOM order unchanged; one undo step reverts freeze and order.
  expect(saved(deck.read(), 'section')[1]!.firstElementChild!.localName).toBe('h2');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => saved(deck.read(), 'section [style]').length).toBe(0);
  await expect(rows).toHaveText([/List: First point/, /First slide/]);
});

test('design: alt text for images', async ({ page, startDeck }) => {
  const deck = await newDeck(page, startDeck);
  await page.getByTestId('image-input').setInputFiles({
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: await makePng(page),
  });
  await expect.poll(() => deck.read()).toContain('src="assets/photo.png"');
  const alt = page.getByLabel('Alt text');
  await alt.fill('A black box');
  await alt.press('Enter');
  await expect.poll(() => deck.read()).toContain('alt="A black box"');
});

test('readable HTML: inserts on their own line, Format, Untitled', async ({ page, startDeck }) => {
  const deck = await newDeck(page, startDeck);
  await page.getByRole('button', { name: /2\s*First slide/ }).click();
  await page.getByRole('button', { name: 'New slide' }).click();
  await page.getByRole('button', { name: 'Blank', exact: true }).click();
  await expect(slideRows(page)).toHaveCount(3);
  await expect(slideRows(page).nth(2)).toHaveText(/3\s*Untitled/);
  await page.getByRole('button', { name: 'Text box' }).click();
  await expect
    .poll(() => deck.read())
    .toMatch(/\n {8}<section>\n {10}<p style="[^"]+">Text<\/p>\n {8}<\/section>\n/);
  // A text box is not a heading: still untitled.
  await expect(slideRows(page).nth(2)).toHaveText(/3\s*Untitled/);

  await page.getByRole('button', { name: 'Edit HTML' }).click();
  const editor = page.getByTestId('html-editor').locator('.cm-content');
  await expect(editor).toContainText('Text');
  await editor.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(
    '<section><h2>Mixed <b>bold</b> text</h2><ul><li>a</li><li>b <i>c</i></li></ul></section>',
  );
  await page.getByRole('button', { name: 'Format' }).click();
  await expect(editor.locator('.cm-line')).toHaveText([
    '<section>',
    '          <h2>Mixed <b>bold</b> text</h2>',
    '          <ul>',
    '            <li>a</li>',
    '            <li>b <i>c</i></li>',
    '          </ul>',
    '        </section>',
  ]);
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect
    .poll(() => deck.read())
    .toContain(
      '        <section>\n          <h2>Mixed <b>bold</b> text</h2>\n          <ul>\n            <li>a</li>',
    );
  await expect(slideRows(page).nth(2)).toHaveText(/3\s*Mixed bold text/);
});
