/**
 * Phase 6 in the editor with the fake AI runner (never real calls): setup message without a token,
 * slide edit with focus, Show original, Refine, Accept + Undo; new slide; Reject, Cancel and bad
 * answers; speaker notes; an SVG animation proposal played and accepted (and played from file://).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, preview, repo, slideRows, test, waitForPreview } from './fixtures';

const embryo = readFileSync(join(repo, 'tests/fixtures/embryo.svg'));
const aiTab = (page: Page) => page.getByRole('tab', { name: /AI/ }).click();
const present = (page: Page) => preview(page).locator('section.present');
const bar = (page: Page) => page.getByRole('region', { name: 'AI suggestion' });
const pos = (l: number, t: number, w: number) =>
  `style="position: absolute; left: ${l}px; top: ${t}px; width: ${w}px"`;

async function create(page: Page, url: string) {
  await page.goto(url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
}

test('without a token the AI tab explains the setup', async ({ page, startDeck }) => {
  const deck = await startDeck();
  await create(page, deck.url);
  await aiTab(page);
  await expect(page.getByTestId('ai-setup')).toContainText('claude setup-token');
  await expect(page.getByRole('button', { name: 'Edit slide' })).toHaveCount(0);
  // No AI button in the notes pane either.
  await expect(page.getByRole('button', { name: 'AI', exact: true })).toHaveCount(0);
});

test('edit a slide: focus, preview on the canvas, show original, refine, accept, undo', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck({ ai: true });
  await create(page, deck.url);
  const original = deck.read();
  await present(page).locator('h1').click();
  await aiTab(page);
  await expect(page.getByText(/Focus:/)).toContainText('h1');
  await page.getByLabel('Model').selectOption('claude-haiku-5-5');

  deck.aiQueue({
    text: `\`\`\`html\n<section><h1 ${pos(160, 300, 1600)}>Sharper title</h1><p ${pos(160, 520, 1600)}>A new subtitle</p></section>\n\`\`\``,
  });
  await page.getByLabel('Instruction for Claude').fill('Make the title punchier');
  await page.getByRole('button', { name: 'Edit slide' }).click();
  await expect(bar(page)).toContainText('Suggested change to slide 1');
  await expect(present(page).locator('h1')).toHaveText('Sharper title');
  expect(deck.read()).toBe(original); // nothing written yet
  const req = deck.aiLastRequest()!;
  expect(req.model).toBe('claude-haiku-5-5');
  expect(req.prompt).toContain('Make the title punchier');
  expect(req.prompt).toContain('data-ai-focus');
  expect(req.prompt).toContain('Deck outline');

  // Locked: clicking the canvas selects nothing, the Design tab is read-only.
  await present(page).locator('h1').click();
  await expect(preview(page).locator('.moveable-control-box:visible')).toHaveCount(0);

  await bar(page).getByRole('button', { name: 'Show original' }).click();
  await expect(present(page).locator('h1')).not.toHaveText('Sharper title');
  await bar(page).getByRole('button', { name: 'Show original' }).click();
  await expect(present(page).locator('h1')).toHaveText('Sharper title');

  deck.aiQueue({
    text: `<section><h1 ${pos(160, 300, 1600)}>Short title</h1><p ${pos(160, 520, 1600)}>A new subtitle</p></section>`,
  });
  await bar(page).getByLabel('Refine the suggestion').fill('shorter');
  await bar(page).getByRole('button', { name: 'Refine' }).click();
  await expect(present(page).locator('h1')).toHaveText('Short title');
  const refineReq = deck.aiLastRequest()!;
  expect(refineReq.prompt).toContain('Your previous suggestion');
  expect(refineReq.prompt).toContain('Sharper title');
  expect(refineReq.prompt).toContain('2. shorter');

  await bar(page).getByRole('button', { name: 'Accept' }).click();
  await expect(bar(page)).toHaveCount(0);
  await expect.poll(() => deck.read()).toContain('>Short title</h1>');
  expect(deck.read()).toContain('A new subtitle');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => deck.read()).not.toContain('Short title');
  expect(deck.read()).toContain('<p>Subtitle</p>');
  // Recent instructions are remembered (browser only).
  await expect(page.getByRole('button', { name: 'Make the title punchier' })).toBeVisible();
});

test('new slide after, reject, cancel, invalid answers and errors', async ({ page, startDeck }) => {
  const deck = await startDeck({ ai: true });
  await create(page, deck.url);
  await aiTab(page);
  const original = deck.read();
  const instruction = page.getByLabel('Instruction for Claude');

  // Reject leaves everything as it was.
  deck.aiQueue({ text: '<section><h1>Rejected</h1></section>' });
  await instruction.fill('Something');
  await page.getByRole('button', { name: 'Edit slide' }).click();
  await expect(present(page).locator('h1')).toHaveText('Rejected');
  await bar(page).getByRole('button', { name: 'Reject' }).click();
  await expect(bar(page)).toHaveCount(0);
  await expect(present(page).locator('h1')).not.toHaveText('Rejected');
  expect(deck.read()).toBe(original);

  // Cancel while running.
  deck.aiQueue({ text: '<section><h1>Too late</h1></section>', delayMs: 10_000 });
  await page.getByRole('button', { name: 'Edit slide' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Asking Claude' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Asking Claude' })).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);

  // An answer without a <section>, and a usage-limit error.
  deck.aiQueue({ text: 'Sorry, I cannot help with that.' });
  await page.getByRole('button', { name: 'Edit slide' }).click();
  await expect(page.getByRole('alert')).toContainText('contains no <section>');
  deck.aiQueue({ error: { code: 'ai-limit', message: 'Usage limit reached: resets at 5pm' } });
  await page.getByRole('button', { name: 'Edit slide' }).click();
  await expect(page.getByRole('alert')).toContainText('Usage limit reached');
  await page.getByRole('button', { name: 'Dismiss' }).click();

  // New slide after the current one: shown as a new slide, accepted as one undo step.
  deck.aiQueue({
    text: `<section><h2 ${pos(120, 80, 1680)}>PGC migration</h2><ul ${pos(120, 260, 1680)}><li class="fragment">Hindgut</li><li class="fragment">Genital ridge</li></ul></section>`,
  });
  await instruction.fill('Three bullet points on PGC migration');
  await page.getByRole('button', { name: 'New slide after' }).click();
  await expect(bar(page)).toContainText('new slide after slide 1');
  await expect(present(page).locator('h2')).toHaveText('PGC migration');
  await expect(slideRows(page)).toHaveCount(2);
  await bar(page).getByRole('button', { name: 'Accept' }).click();
  await expect(slideRows(page)).toHaveCount(3);
  await expect.poll(() => deck.read()).toContain('PGC migration');
  await expect(slideRows(page).nth(1)).toHaveAttribute('aria-current', 'true');
  const html = deck.read();
  expect(html.indexOf('PGC migration')).toBeLessThan(html.indexOf('First slide'));
  expect(deck.aiLastRequest()!.prompt).toContain('Write a NEW slide');
});

test('speaker notes: draft, accept (sanitized)', async ({ page, startDeck }) => {
  const deck = await startDeck({ ai: true });
  await create(page, deck.url);
  deck.aiQueue({
    text: '<p onclick="x()">Welcome everyone, <strong>today</strong> we look at embryos.</p><script>alert(1)</script>',
  });
  await page.getByRole('button', { name: 'AI', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Draft from slide' }).click();
  const proposal = page.getByRole('region', { name: 'Suggested notes' });
  await expect(proposal).toContainText('Welcome everyone');
  expect(deck.aiLastRequest()!.prompt).toContain('Draft speaker notes');
  await proposal.getByRole('button', { name: 'Accept' }).click();
  await expect(proposal).toHaveCount(0);
  await expect.poll(() => deck.read()).toContain('<strong>today</strong>');
  const html = deck.read();
  expect(html).toContain('<aside class="notes">');
  expect(html).not.toContain('alert(1)');
  expect(html).not.toContain('onclick');
  await expect(page.getByLabel('Speaker notes text')).toContainText('Welcome everyone');
});

test('SVG animation: suggest, play, accept; plays from file://', async ({ page, startDeck }) => {
  test.setTimeout(90_000);
  const deck = await startDeck({ ai: true });
  await create(page, deck.url);
  await page.getByTestId('image-input').setInputFiles({
    name: 'embryo.svg',
    mimeType: 'image/svg+xml',
    buffer: embryo,
  });
  await expect.poll(() => deck.read()).toContain('data-ss-svg="svg1"');
  await page.getByRole('tab', { name: 'Animate' }).click();
  await page.getByRole('button', { name: 'Suggest animation…' }).click();
  deck.aiQueue({
    structured: {
      steps: [
        { target: 'PGCs', trigger: 'click', type: 'appear' },
        {
          target: 'PGCs',
          trigger: 'click',
          type: 'path',
          path: 'gut',
          each: true,
          stagger: 100,
          duration: 400,
        },
      ],
      paths: [{ name: 'gut', d: 'M 700 400 Q 500 500 300 450' }],
      note: 'The PGCs appear, then migrate one by one.',
    },
  });
  await page.getByLabel('Animation instruction for Claude').fill('PGCs migrate along the gut');
  await page.getByRole('button', { name: 'Suggest', exact: true }).click();
  await expect(bar(page)).toContainText('Suggested animation');
  await expect(bar(page)).toContainText('migrate one by one');
  await expect(bar(page).getByRole('list', { name: 'Proposed steps' }).locator('li')).toHaveCount(
    2,
  );
  const req = deck.aiLastRequest()!;
  expect(req.schema).toBe(true);
  expect(req.prompt).toContain('"id":"PGCs"');
  expect(req.prompt).toMatch(/"bbox":\[[\d.]+,[\d.]+,[\d.]+,[\d.]+\]/);
  expect(deck.read()).not.toContain('ss-anim');

  // Play the proposal on the canvas (placeholders + runtime steps exist only in the preview).
  await expect(present(page).locator('[data-svg-step]')).toHaveCount(1);
  await bar(page).getByRole('button', { name: 'Play slide' }).click();
  await expect(bar(page).getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await expect(bar(page).getByRole('button', { name: 'Play slide' })).toBeVisible({
    timeout: 15_000,
  });

  await bar(page).getByRole('button', { name: 'Accept' }).click();
  await expect.poll(() => deck.read()).toContain('class="ss-anim"');
  const html = deck.read();
  expect(html).toContain('data-ss-motion-path');
  expect(html).toContain('data-svg-step');
  expect(html).toMatch(/"type": ?"path"/);
  expect(html).toMatch(/"each": ?true/);
  // The appear became a native fragment on the group.
  expect(html).toMatch(/id="svg1-PGCs"[^>]*class="fragment"|class="fragment"[^>]*id="svg1-PGCs"/);

  // Without slidesmith: the deck plays the steps from disk.
  await page.goto(pathToFileURL(join(deck.dir, 'index.html')).href);
  const pgcs = page.locator('[id="svg1-PGCs"]');
  await expect(pgcs).toHaveCount(1);
  await page.keyboard.press('ArrowRight'); // native fade-in
  await page.keyboard.press('ArrowRight'); // the path run
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .querySelector('[id="svg1-PGCs--1"]')
            ?.getAnimations()
            .some((a) => (a.effect as KeyframeEffect | null)?.getKeyframes().length) ?? false,
      ),
    )
    .toBe(true);
});
