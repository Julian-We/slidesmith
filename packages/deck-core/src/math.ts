/**
 * Math blocks: a `<div>` whose whole text is one display equation, `\[ … \]` or `$$ … $$`,
 * rendered by reveal's math plugin (KaTeX). The LaTeX stays in the HTML as text.
 */

const DISPLAY = /^\s*(\\\[|\$\$)([\s\S]*?)(\\\]|\$\$)\s*$/;

export function isMathBlock(el: Element): boolean {
  if (el.localName !== 'div' || el.children.length > 0) return false;
  const m = DISPLAY.exec(el.textContent ?? '');
  return (
    !!m && (m[1] === '$$') === (m[3] === '$$') && !m[2]!.includes(m[1] === '$$' ? '$$' : '\\]')
  );
}

export function readMathBlock(el: Element): string | null {
  if (!isMathBlock(el)) return null;
  return DISPLAY.exec(el.textContent ?? '')![2]!.trim();
}

/** Replace the LaTeX of a math block, keeping its delimiter style. */
export function writeMathBlock(el: Element, latex: string): boolean {
  const m = DISPLAY.exec(el.textContent ?? '');
  if (!m || !isMathBlock(el)) return false;
  const [open, close] = m[1] === '$$' ? ['$$', '$$'] : ['\\[', '\\]'];
  const text = `${open} ${latex.trim()} ${close}`;
  if (text === el.textContent) return false;
  el.textContent = text;
  return true;
}

/** Text of a new math block. */
export function mathBlockText(latex: string): string {
  return `\\[ ${latex.trim()} \\]`;
}
