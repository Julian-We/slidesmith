/**
 * Blocks that slidesmith writes into the deck's `theme/custom.css` (Setup tab). Each block is
 * delimited by marker comments; slidesmith only adds or removes whole blocks and never touches the
 * rest of the file (or what the user changed inside a block).
 */

const SLIDE_NUMBER_START = '/* slidesmith: slide number (Setup → Number style) */';
const SLIDE_NUMBER_END = '/* end slidesmith: slide number */';

/** Slide number in the theme's text colour and font, without reveal's dark box. */
export const PLAIN_SLIDE_NUMBER_CSS = `${SLIDE_NUMBER_START}
.reveal .slide-number {
  background: none;
  color: var(--r-main-color, inherit);
  font-family: var(--r-main-font, inherit);
  font-size: 20px;
  right: 24px;
  bottom: 16px;
}
${SLIDE_NUMBER_END}
`;

export type SlideNumberStyle = 'plain' | 'box';

export function getSlideNumberStyle(css: string | null): SlideNumberStyle {
  return css?.includes(SLIDE_NUMBER_START) ? 'plain' : 'box';
}

/**
 * `css` with the plain slide-number block added or removed. Returns null when the block can't be
 * removed safely (its end marker was deleted by hand).
 */
export function setSlideNumberStyle(css: string | null, style: SlideNumberStyle): string | null {
  const text = css ?? '';
  const start = text.indexOf(SLIDE_NUMBER_START);
  if (style === 'plain') {
    if (start !== -1) return text;
    const sep = !text ? '' : text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n';
    return `${text}${sep}${PLAIN_SLIDE_NUMBER_CSS}`;
  }
  if (start === -1) return text;
  const end = text.indexOf(SLIDE_NUMBER_END, start);
  if (end === -1) return null;
  let after = end + SLIDE_NUMBER_END.length;
  if (text[after] === '\n') after++;
  let before = start;
  // Drop the blank line that separated the block from the rule before it.
  if (text.slice(0, before).endsWith('\n\n')) before--;
  return text.slice(0, before) + text.slice(after);
}
