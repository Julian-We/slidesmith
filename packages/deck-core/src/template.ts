import { PLAIN_SLIDE_NUMBER_CSS } from './custom-css';

/**
 * Starter deck for new folders. Plain reveal.js HTML that references the deck's own `lib/` copy of
 * reveal.js, so it opens offline from disk without slidesmith.
 */

export interface StarterDeckOptions {
  title: string;
  /** Built-in reveal.js theme name (file `lib/reveal/theme/<theme>.css`). */
  theme?: string;
  /** Slide canvas (default 1920×1080). */
  size?: { width: number; height: number };
}

export const DEFAULT_THEME = 'white';
export const CANVAS_WIDTH = 1920;
export const CANVAS_HEIGHT = 1080;

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createStarterDeck({
  title,
  theme = DEFAULT_THEME,
  size = { width: CANVAS_WIDTH, height: CANVAS_HEIGHT },
}: StarterDeckOptions): string {
  const t = escapeHtml(title.trim() || 'Untitled');
  if (!/^[a-z0-9-]+$/.test(theme)) throw new Error(`Invalid theme name: ${theme}`);
  const width = Math.round(size.width);
  const height = Math.round(size.height);
  if (!(width > 0 && height > 0)) throw new Error('Invalid slide size');
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${t}</title>
    <link rel="stylesheet" href="lib/reveal/reset.css">
    <link rel="stylesheet" href="lib/reveal/reveal.css">
    <link rel="stylesheet" href="lib/reveal/theme/${theme}.css" id="theme">
    <link rel="stylesheet" href="lib/reveal/plugin/highlight/monokai.css">
    <link rel="stylesheet" href="theme/custom.css">
  </head>
  <body>
    <div class="reveal">
      <div class="slides">
        <section>
          <h1>${t}</h1>
          <p>Subtitle</p>
        </section>
        <section>
          <h2>First slide</h2>
          <ul>
            <li>First point</li>
            <li>Second point</li>
            <li>Third point</li>
          </ul>
        </section>
      </div>
    </div>
    <script src="lib/reveal/reveal.js"></script>
    <script src="lib/reveal/plugin/highlight.js"></script>
    <script src="lib/reveal/plugin/math.js"></script>
    <script src="lib/reveal/plugin/notes.js"></script>
    <script src="lib/svg-anim/svg-anim.js"></script>
    <script>
      Reveal.initialize({
        hash: true,
        width: ${width},
        height: ${height},
        center: false,
        katex: { local: 'lib/katex' },
        plugins: [RevealHighlight, RevealMath.KaTeX, RevealNotes, SlidesmithSvgAnim],
      });
    </script>
  </body>
</html>
`;
}

/** Initial `theme/custom.css` for new decks. */
export const STARTER_CUSTOM_CSS = `/* Custom styles for this deck. slidesmith only adds or removes the blocks marked
   "slidesmith:" (Setup tab, theme designer) and leaves everything else as it is. */

/* reveal.js themes are sized for a 960×700 canvas; slidesmith decks have a short side of 1080 px. */
:root {
  --r-main-font-size: 64px;
}

/* Template placeholders that were never filled stay invisible in the presentation. */
[data-placeholder]:empty {
  display: none;
}

${PLAIN_SLIDE_NUMBER_CSS}`;
