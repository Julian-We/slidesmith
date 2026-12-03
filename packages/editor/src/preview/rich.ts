/**
 * Rendering done by reveal.js plugins (highlight, KaTeX), repeated in the preview after
 * slidesmith replaces slide content. The plugins render the whole deck once at start-up; patched
 * slides need the same treatment. Highlight steps (`data-line-numbers="1|2"`) are not stepped
 * through in the editor: the clones the plugin adds as fragments are removed again.
 */
import { NODE_ID_ATTR, trimCode } from '@slidesmith/deck-core';

interface HighlightPlugin {
  highlightBlock(code: Element): void;
}

type KatexOptions = Record<string, unknown>;

export type RichWindow = Window & {
  Reveal?: {
    getPlugin?(id: string): unknown;
    hasPlugin?(id: string): boolean;
    getConfig(): Record<string, unknown>;
    layout?(): void;
  };
  renderMathInElement?: (el: Element, options: KatexOptions) => void;
};

/** reveal.js 6 KaTeX plugin defaults (plugin/math.js). */
const KATEX_DEFAULTS: KatexOptions = {
  delimiters: [
    { left: '$$', right: '$$', display: true },
    { left: '$', right: '$', display: false },
    { left: '\\(', right: '\\)', display: false },
    { left: '\\[', right: '\\]', display: true },
  ],
  ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'],
};

function katexOptions(win: RichWindow): KatexOptions {
  const config = (win.Reveal?.getConfig().katex ?? {}) as KatexOptions;
  const merged: KatexOptions = { ...KATEX_DEFAULTS, ...config };
  delete merged.local;
  delete merged.version;
  delete merged.extensions;
  return merged;
}

/** Remove the highlight-step clones the plugin appends after a code block. */
function removeStepClones(pre: Element): void {
  const [first, ...rest] = Array.from(pre.children);
  const id = first?.getAttribute(NODE_ID_ATTR);
  for (const el of rest) {
    if (
      el.localName === 'code' &&
      el.classList.contains('fragment') &&
      el.getAttribute(NODE_ID_ATTR) === id
    ) {
      el.remove();
    }
  }
}

/** Highlight the code blocks in `root` that the plugin hasn't rendered yet. */
export function renderCode(win: RichWindow, root: Element): void {
  const plugin = win.Reveal?.getPlugin?.('highlight') as HighlightPlugin | undefined;
  for (const code of Array.from(root.querySelectorAll('pre > code'))) {
    const pre = code.parentElement!;
    if (!plugin) continue;
    if (!code.classList.contains('hljs')) {
      pre.classList.add('code-wrapper');
      if (code.hasAttribute('data-trim') && code.children.length === 0) {
        code.textContent = trimCode(code.textContent ?? '');
      }
      try {
        plugin.highlightBlock(code);
      } catch {
        // unknown language etc.: leave the code as text
      }
    }
    removeStepClones(pre);
  }
}

/** Render `$…$` / `\[…\]` math in `root` (no-op until the math plugin has loaded KaTeX). */
export function renderMath(win: RichWindow, root: Element): void {
  if (!win.renderMathInElement || !win.Reveal?.hasPlugin?.('katex')) return;
  try {
    win.renderMathInElement(root, katexOptions(win));
  } catch {
    // KaTeX reports errors inline; anything else just leaves the source visible
  }
}

export function renderRich(win: RichWindow | null, root: Element | null): void {
  if (!win || !root) return;
  renderCode(win, root);
  renderMath(win, root);
}

export function hasRenderedMath(el: Element): boolean {
  return !!el.querySelector('.katex');
}
