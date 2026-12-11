/**
 * Blocks that slidesmith writes into the deck's `theme/custom.css` (Setup tab, theme designer).
 * Each block is delimited by marker comments: `/* slidesmith: <id> …` and
 * `/* end slidesmith: <id> *\/`. slidesmith only adds, replaces or removes whole blocks and never
 * touches the rest of the file.
 */

/** The block ids slidesmith writes. */
export type CssBlockId = 'slide number' | 'theme';

const startMarker = (id: CssBlockId) => `/* slidesmith: ${id}`;
const endMarker = (id: CssBlockId) => `/* end slidesmith: ${id} */`;

interface BlockRange {
  start: number;
  /** Index after the end marker (and its newline). */
  end: number;
}

/** Where the block is: null when absent, 'broken' when its end marker is missing. */
function findBlock(css: string, id: CssBlockId): BlockRange | 'broken' | null {
  const start = css.indexOf(startMarker(id));
  if (start === -1) return null;
  const endAt = css.indexOf(endMarker(id), start);
  if (endAt === -1) return 'broken';
  let end = endAt + endMarker(id).length;
  if (css[end] === '\n') end++;
  return { start, end };
}

/**
 * The block's full text (markers included, ending with a newline); '' when the file has no such
 * block; null when the block has no end marker (hand-edited: slidesmith won't touch it).
 */
export function getCssBlock(css: string | null, id: CssBlockId): string | null {
  const text = css ?? '';
  const range = findBlock(text, id);
  if (range === 'broken') return null;
  if (!range) return '';
  const block = text.slice(range.start, range.end);
  return block.endsWith('\n') ? block : `${block}\n`;
}

/**
 * `css` with the block replaced by `block` (full text with markers, as {@link getCssBlock}
 * returns it; '' removes it). An existing block is replaced where it is, a new one is appended.
 * Returns null when the existing block has no end marker.
 */
export function setCssBlock(css: string | null, id: CssBlockId, block: string): string | null {
  const text = css ?? '';
  const range = findBlock(text, id);
  if (range === 'broken') return null;
  const body = block && !block.endsWith('\n') ? `${block}\n` : block;
  if (!range) {
    if (!body) return text;
    const sep = !text ? '' : text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n';
    return `${text}${sep}${body}`;
  }
  if (body) return text.slice(0, range.start) + body + text.slice(range.end);
  let before = range.start;
  // Drop the blank line that separated the block from the rule before it.
  if (text.slice(0, before).endsWith('\n\n')) before--;
  return text.slice(0, before) + text.slice(range.end);
}

/** A block's full text from its inner CSS. */
export function wrapCssBlock(id: CssBlockId, title: string, inner: string): string {
  const body = inner.endsWith('\n') ? inner : `${inner}\n`;
  return `${startMarker(id)} (${title}) */\n${body}${endMarker(id)}\n`;
}

/** Slide number in the theme's text colour and font, without reveal's dark box. */
export const PLAIN_SLIDE_NUMBER_CSS = wrapCssBlock(
  'slide number',
  'Setup → Number style',
  `.reveal .slide-number {
  background: none;
  color: var(--r-main-color, inherit);
  font-family: var(--r-main-font, inherit);
  font-size: 20px;
  right: 24px;
  bottom: 16px;
}
`,
);

export type SlideNumberStyle = 'plain' | 'box';

export function getSlideNumberStyle(css: string | null): SlideNumberStyle {
  return css?.includes(startMarker('slide number')) ? 'plain' : 'box';
}

/**
 * `css` with the plain slide-number block added or removed. Returns null when the block can't be
 * removed safely (its end marker was deleted by hand).
 */
export function setSlideNumberStyle(css: string | null, style: SlideNumberStyle): string | null {
  const text = css ?? '';
  if (style === 'plain') {
    // An existing block (possibly edited by hand) is kept as it is.
    return text.includes(startMarker('slide number'))
      ? text
      : setCssBlock(text, 'slide number', PLAIN_SLIDE_NUMBER_CSS);
  }
  return setCssBlock(text, 'slide number', '');
}
