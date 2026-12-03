/**
 * Starter deck for new folders. Plain reveal.js HTML that references the deck's own `lib/` copy of
 * reveal.js, so it opens offline from disk without slidesmith.
 */

export interface StarterDeckOptions {
  title: string;
  /** Built-in reveal.js theme name (file `lib/reveal/theme/<theme>.css`). */
  theme?: string;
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

export function createStarterDeck({ title, theme = DEFAULT_THEME }: StarterDeckOptions): string {
  const t = escapeHtml(title.trim() || 'Untitled');
  if (!/^[a-z0-9-]+$/.test(theme)) throw new Error(`Invalid theme name: ${theme}`);
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${t}</title>
    <link rel="stylesheet" href="lib/reveal/reset.css">
    <link rel="stylesheet" href="lib/reveal/reveal.css">
    <link rel="stylesheet" href="lib/reveal/theme/${theme}.css" id="theme">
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
    <script>
      Reveal.initialize({
        hash: true,
        width: ${CANVAS_WIDTH},
        height: ${CANVAS_HEIGHT},
        center: false,
      });
    </script>
  </body>
</html>
`;
}

/** Initial `theme/custom.css` for new decks. */
export const STARTER_CUSTOM_CSS = `/* Custom styles for this deck. slidesmith never overwrites this file. */

/* reveal.js themes are sized for a 960×700 canvas; this deck uses 1920×1080. */
:root {
  --r-main-font-size: 64px;
}
`;
