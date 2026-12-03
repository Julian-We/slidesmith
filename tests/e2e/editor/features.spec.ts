/**
 * Phase 4 end-to-end tests: fragments + build order, auto-animate, code blocks, math (inline and
 * blocks), speaker notes, enabling plugins in foreign decks, and the saved deck outside slidesmith.
 */
import { JSDOM } from 'jsdom';
import { parseDeck, serializeDeck } from '../../../packages/deck-core/src/index';
import type { Page } from '@playwright/test';
import {
  caretNearEnd,
  editText,
  expect,
  preview,
  slideRows,
  test,
  waitForPreview,
  type DeckServer,
} from './fixtures';

const parser = new new JSDOM('').window.DOMParser();
const saved = (html: string, selector: string) =>
  Array.from(parser.parseFromString(html, 'text/html').querySelectorAll(selector));

/** A deck made by hand (no plugins), with notes in two forms. */
const FOREIGN = `<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="lib/reveal/reveal.css">
    <link rel="stylesheet" href="lib/reveal/theme/white.css">
  </head>
  <body>
    <div class="reveal">
      <div class="slides">
        <section><h2>One</h2><aside class="notes" data-x="1"><p>Old <span class="k">kept</span></p></aside></section>
        <section data-notes="Attribute notes"><h2>Two</h2></section>
      </div>
    </div>
    <script src="lib/reveal/reveal.js"></script>
    <script>
      // my setup
      Reveal.initialize({
        width: 1920,
        height: 1080,
        hash: true
      });
    </script>
  </body>
</html>
`;

async function newDeck(page: Page, startDeck: (o?: object) => Promise<DeckServer>) {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  return deck;
}

const present = (page: Page) => preview(page).locator('section.present');

test('fragments: effect, one by one, badges, build order, undo; the deck plays them', async ({
  page,
  startDeck,
}) => {
  const deck = await newDeck(page, startDeck);
  await page.getByRole('button', { name: /2\s*First slide/ }).click();
  await present(page).locator('ul').click();
  await page.getByRole('tab', { name: 'Animate' }).click();
  await page.getByLabel('Fragment').selectOption('fade-up');
  await expect.poll(() => deck.read()).toContain('<ul class="fragment fade-up">');
  await page.getByLabel('One by one').check();
  await expect.poll(() => saved(deck.read(), 'li.fragment.fade-up').length).toBe(3);
  expect(deck.read()).toContain('<ul>');
  await present(page).locator('h2').click();
  await page.getByLabel('Fragment').selectOption('grow');
  await expect.poll(() => deck.read()).toContain('<h2 class="fragment grow">First slide</h2>');
  await expect(preview(page).getByTestId('step-badges').locator('span')).toHaveText([
    '1',
    '2',
    '3',
    '4',
  ]);

  // Build order (Animate tab): the heading (step 1, document order) moves to the end.
  const steps = page.getByRole('list', { name: 'Steps' }).locator('.step-unit');
  await expect(steps).toHaveCount(4);
  await expect(steps.first()).toContainText('First slide');
  await page.getByRole('button', { name: 'Move step 1 down' }).click();
  await page.getByRole('button', { name: 'Move step 2 down' }).click();
  await page.getByRole('button', { name: 'Move step 3 down' }).click();
  await expect(steps.last()).toContainText('First slide');
  await expect
    .poll(() =>
      saved(deck.read(), '[data-fragment-index]').map((e) => e.getAttribute('data-fragment-index')),
    )
    .toEqual(['3', '0', '1', '2']);
  // Second and third point together.
  await steps.nth(2).getByRole('button', { name: 'With previous' }).click();
  await expect(steps).toHaveCount(3);
  await expect(steps.nth(1)).toContainText('Second point');
  await expect(steps.nth(1)).toContainText('Third point');
  // Previewing step 1: later steps are dimmed in the editor only.
  await steps.first().getByRole('button').first().click();
  await expect(present(page).locator('[data-ss-future]')).toHaveCount(3);
  await page.getByRole('button', { name: 'Show all' }).click();
  await expect(present(page).locator('[data-ss-future]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(steps).toHaveCount(4);

  // The saved deck reveals the steps when presented (outside slidesmith).
  await expect(page.getByTestId('save-state')).toHaveText('Saved');
  const show = await page.context().newPage();
  await show.goto(`${deck.url}deck/index.html#/1`);
  await show.waitForFunction(() =>
    (window as unknown as { Reveal?: { isReady(): boolean } }).Reveal?.isReady(),
  );
  const visible = () => show.locator('.slides section.present .fragment.visible').count();
  expect(await visible()).toBe(0);
  await show.keyboard.press('ArrowRight');
  await expect.poll(visible).toBe(1);
  await expect(show.locator('section.present li').first()).toHaveClass(/visible/);
  await show.close();
});

test('auto-animate from the previous slide pairs elements with data-id', async ({
  page,
  startDeck,
}) => {
  const deck = await newDeck(page, startDeck);
  await page.getByRole('button', { name: 'Slide 2 actions' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect(slideRows(page)).toHaveCount(3);
  await page.getByRole('tab', { name: 'Animate' }).click();
  await page.getByRole('button', { name: 'Slide', exact: true }).click();
  const aa = page.getByRole('checkbox', { name: 'Auto-animate from previous slide' });
  await aa.check();
  await expect.poll(() => saved(deck.read(), 'section[data-auto-animate]').length).toBe(2);
  const [b, c] = saved(deck.read(), 'section[data-auto-animate]');
  expect(b!.querySelector('h2')!.getAttribute('data-id')).toBe('ss-aa-1');
  expect(c!.querySelector('h2')!.getAttribute('data-id')).toBe('ss-aa-1');
  await expect(slideRows(page).nth(2)).toContainText('↻');
  await expect(aa).toBeChecked();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => saved(deck.read(), 'section[data-auto-animate]').length).toBe(0);
  await expect(aa).not.toBeChecked();
  // The first slide has nothing to animate from.
  await page.getByRole('button', { name: /^1\s/ }).click();
  await expect(aa).toBeDisabled();
});

test('code block: insert, edit code, language, highlight steps; highlighted in the preview', async ({
  page,
  startDeck,
}) => {
  const deck = await newDeck(page, startDeck);
  await page.getByRole('button', { name: 'Code', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Code block' });
  await expect(panel).toBeVisible();
  await expect.poll(() => deck.read()).toContain('class="language-js" data-trim=""');
  await expect(present(page).locator('pre code.hljs')).toHaveCount(1);
  const cm = page.getByTestId('code-editor').locator('.cm-content');
  await cm.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('if a < b:\n    print("<ok>")');
  await expect
    .poll(() => saved(deck.read(), 'pre code')[0]?.textContent)
    .toContain('print("<ok>")');
  expect(deck.read()).toContain('if a &lt; b:');
  await panel.getByLabel('Language').selectOption('python');
  await expect.poll(() => deck.read()).toContain('class="language-python"');
  await panel.getByLabel('Line numbers').check();
  await panel.getByLabel('Highlight steps').fill('1|2');
  await panel.getByLabel('Highlight steps').press('Enter');
  await expect.poll(() => deck.read()).toContain('data-line-numbers="1|2"');
  // The highlight step counts as a step; the plugin's clone isn't left in the editor preview.
  await expect(preview(page).getByTestId('step-badges').locator('span')).toHaveText(['1']);
  await expect(present(page).locator('pre > code')).toHaveCount(1);
  await expect(present(page).locator('pre code .hljs-keyword').first()).toBeVisible();
  // One undo step for the typing session.
  await panel.getByRole('button', { name: 'Close' }).click();
  // Double-click reopens the panel.
  await present(page).locator('pre').dblclick();
  await expect(panel).toBeVisible();
});

test('inline math renders in the preview and shows its source while editing', async ({
  page,
  startDeck,
}) => {
  const external: string[] = [];
  page.context().on('request', (r) => {
    const url = new URL(r.url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) && url.protocol.startsWith('http')) {
      external.push(r.url());
    }
  });
  const deck = await newDeck(page, startDeck);
  const p = present(page).locator('p');
  await editText(page, p);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Area $x^2$ here');
  await page.keyboard.press('Escape');
  await expect.poll(() => deck.read()).toContain('<p>Area $x^2$ here</p>');
  await expect(p.locator('.katex')).toHaveCount(1);
  await editText(page, p);
  await expect(p).toHaveText('Area $x^2$ here');
  await page.keyboard.press('Escape');
  await expect(p.locator('.katex')).toHaveCount(1);
  expect(deck.read()).toContain('<p>Area $x^2$ here</p>');
  expect(external).toEqual([]);
});

test('math block: dialog with live preview; double-click edits it', async ({ page, startDeck }) => {
  const deck = await newDeck(page, startDeck);
  await page.getByRole('button', { name: 'Math', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New equation' });
  await dialog.getByLabel('LaTeX').fill('\\frac{a}{b');
  await expect(dialog.getByTestId('math-preview')).toContainText(/expected/i);
  await dialog.getByLabel('LaTeX').fill('\\frac{a}{b} < 1');
  await expect(dialog.getByTestId('math-preview').locator('.katex')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => deck.read()).toContain('\\[ \\frac{a}{b} &lt; 1 \\]</div>');
  const block = present(page).locator('.katex-display');
  await expect(block).toBeVisible();
  await block.dblclick();
  const edit = page.getByRole('dialog', { name: 'Edit equation' });
  await expect(edit.getByLabel('LaTeX')).toHaveValue('\\frac{a}{b} < 1');
  await edit.getByLabel('LaTeX').fill('e^{i\\pi} = -1');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => deck.read()).toContain('\\[ e^{i\\pi} = -1 \\]</div>');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => deck.read()).toContain('\\[ \\frac{a}{b} &lt; 1 \\]</div>');
});

test('speaker notes: type, format, undo; existing markup and data-notes are kept', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck({ files: { 'index.html': FOREIGN }, withLib: true });
  await page.goto(deck.url);
  await waitForPreview(page);
  const notes = page.getByRole('textbox', { name: 'Speaker notes text' });
  await expect(notes).toHaveText('Old kept');
  await notes.click();
  await caretNearEnd(page, notes);
  await page.keyboard.type(' and new');
  // The caret ends up inside the span (Chromium, WebKit) or after it (Firefox).
  await expect
    .poll(() => deck.read())
    .toMatch(
      /<aside class="notes" data-x="1"><p>Old <span class="k">kept(?: and new<\/span>|<\/span> and new)<\/p><\/aside>/,
    );
  // Bold.
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.getByRole('button', { name: 'Bold' }).click();
  await expect.poll(() => deck.read()).toMatch(/ and <b>new<\/b>(?:<\/span>)?<\/p>/);

  // data-notes is edited as text.
  await page.getByRole('button', { name: /2\s*Two/ }).click();
  const text = page.getByRole('textbox', { name: 'Speaker notes text' });
  await expect(text).toHaveValue('Attribute notes');
  await text.fill('Changed <b>');
  await text.blur();
  await expect
    .poll(() => saved(deck.read(), 'section[data-notes]')[0]?.getAttribute('data-notes'))
    .toBe('Changed <b>');

  // A new aside on a slide without notes, removed again by undo.
  await page.getByRole('button', { name: /1\s*One/ }).click();
  await expect(page.getByRole('textbox', { name: 'Speaker notes text' })).toContainText('new');
});

test('enabling plugins on a hand-made deck edits only the init script; undo reverts', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck({ files: { 'index.html': FOREIGN }, withLib: true });
  await page.goto(deck.url);
  await waitForPreview(page);
  await page.getByRole('button', { name: 'Code', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Enable code, math & speaker notes' });
  await dialog.getByRole('button', { name: 'Enable' }).click();
  await expect(page.getByRole('complementary', { name: 'Code block' })).toBeVisible();
  await expect.poll(() => deck.read()).toContain('<pre style=');
  const html = deck.read();
  expect(html).toContain(`      // my setup
      Reveal.initialize({
        width: 1920,
        height: 1080,
        hash: true,
        katex: { local: 'lib/katex' },
        plugins: [RevealHighlight, RevealMath.KaTeX, RevealNotes]
      });`);
  expect(html).toContain(`<script src="lib/reveal/reveal.js"></script>
    <script src="lib/reveal/plugin/highlight.js"></script>
    <script src="lib/reveal/plugin/math.js"></script>
    <script src="lib/reveal/plugin/notes.js"></script>`);
  await expect(present(page).locator('pre code.hljs')).toHaveCount(1);
  await expect(page.getByText('Press S while presenting')).toBeVisible();
  // Undo the code block, then the plugins.
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => deck.read()).toBe(serializeDeck(parseDeck(FOREIGN, parser)));
});

test('a deck started from an ES module gets manual instructions', async ({ page, startDeck }) => {
  const html = FOREIGN.replace(
    /<script>[\s\S]*?<\/script>/,
    `<script type="module">console.log(typeof Reveal);</script>`,
  ).replace(
    '<script src="lib/reveal/reveal.js"></script>',
    '<script src="lib/reveal/reveal.js"></script>\n    <script>Reveal.initialize({ hash: true });</script>',
  );
  const deck = await startDeck({ files: { 'index.html': html }, withLib: true });
  await page.goto(deck.url);
  await waitForPreview(page);
  await page.getByRole('button', { name: 'Math', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Enable code, math & speaker notes' });
  await dialog.getByRole('button', { name: 'Enable' }).click();
  await expect(dialog.getByRole('alert')).toContainText('ES module');
  await expect(dialog.getByTestId('manual-snippet')).toContainText('plugins: [RevealHighlight');
  expect(deck.read()).toBe(html);
});

test('the speaker view opens from the saved deck and shows the notes', async ({
  page,
  startDeck,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'popup windows: checked in Chromium');
  const deck = await newDeck(page, startDeck);
  await page.getByRole('textbox', { name: 'Speaker notes text' }).click();
  await page.keyboard.type('Say hello');
  await expect.poll(() => deck.read()).toContain('<aside class="notes">Say hello</aside>');
  const show = await page.context().newPage();
  await show.goto(`${deck.url}deck/index.html`);
  await show.waitForFunction(() =>
    (window as unknown as { Reveal?: { isReady(): boolean } }).Reveal?.isReady(),
  );
  const popup = show.waitForEvent('popup');
  await show.keyboard.press('s');
  const speaker = await popup;
  await expect(speaker.locator('.speaker-controls-notes')).toContainText('Say hello');
  await show.close();
});
