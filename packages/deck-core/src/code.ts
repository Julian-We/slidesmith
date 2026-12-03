/**
 * Code blocks: `<pre><code class="language-x" data-trim data-line-numbers="1|2-3">…</code></pre>`,
 * highlighted at runtime by reveal's highlight plugin. The code is stored as text (escaped in the
 * HTML). Code that contains markup (`<mark>`, spans…) is not edited by slidesmith (Edit HTML).
 */

export const CODE_LANGUAGES: readonly { id: string; label: string }[] = [
  { id: 'plaintext', label: 'Plain text' },
  { id: 'bash', label: 'Bash / shell' },
  { id: 'c', label: 'C' },
  { id: 'cpp', label: 'C++' },
  { id: 'csharp', label: 'C#' },
  { id: 'css', label: 'CSS' },
  { id: 'go', label: 'Go' },
  { id: 'xml', label: 'HTML / XML' },
  { id: 'java', label: 'Java' },
  { id: 'js', label: 'JavaScript' },
  { id: 'json', label: 'JSON' },
  { id: 'julia', label: 'Julia' },
  { id: 'kotlin', label: 'Kotlin' },
  { id: 'latex', label: 'LaTeX' },
  { id: 'markdown', label: 'Markdown' },
  { id: 'matlab', label: 'MATLAB' },
  { id: 'php', label: 'PHP' },
  { id: 'python', label: 'Python' },
  { id: 'r', label: 'R' },
  { id: 'ruby', label: 'Ruby' },
  { id: 'rust', label: 'Rust' },
  { id: 'sql', label: 'SQL' },
  { id: 'swift', label: 'Swift' },
  { id: 'ts', label: 'TypeScript' },
  { id: 'yaml', label: 'YAML' },
];

export interface CodeBlock {
  code: string;
  /** `language-x` / `lang-x` class, or null (auto-detected by highlight.js). */
  language: string | null;
  /** null = no line numbers; '' = line numbers; '1|2-3' = highlight steps. */
  lineNumbers: string | null;
  /** The code contains markup and can only be edited as HTML. */
  hasMarkup: boolean;
}

/** The `<code>` of a code block `<pre>` (exactly one element child, a `<code>`). */
export function codeElementOf(pre: Element): Element | null {
  if (pre.localName !== 'pre') return null;
  const kids = Array.from(pre.children);
  return kids.length === 1 && kids[0]!.localName === 'code' ? kids[0]! : null;
}

export function isCodeBlock(el: Element): boolean {
  return codeElementOf(el) !== null;
}

/** reveal's `data-trim`: drop blank first/last lines and the common indentation. */
export function trimCode(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && !lines[0]!.trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
  const indents = lines.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0].length);
  const cut = indents.length ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(cut)).join('\n');
}

const LANG_CLASS = /^(?:language|lang)-(.+)$/;

export function readCodeBlock(pre: Element): CodeBlock | null {
  const code = codeElementOf(pre);
  if (!code) return null;
  let language: string | null = null;
  for (const c of Array.from(code.classList)) {
    const m = LANG_CLASS.exec(c);
    if (m) language = m[1]!;
  }
  const text = code.textContent ?? '';
  return {
    code: code.hasAttribute('data-trim') ? trimCode(text) : text,
    language,
    lineNumbers: code.getAttribute('data-line-numbers'),
    hasMarkup: code.children.length > 0,
  };
}

/** Update a code block. Returns false when nothing changed or the code has markup. */
export function writeCodeBlock(pre: Element, next: Partial<Omit<CodeBlock, 'hasMarkup'>>): boolean {
  const code = codeElementOf(pre);
  const current = readCodeBlock(pre);
  if (!code || !current) return false;
  let changed = false;
  if (next.code !== undefined && next.code !== current.code) {
    if (current.hasMarkup) return false;
    code.textContent = next.code;
    changed = true;
  }
  if (next.language !== undefined && next.language !== current.language) {
    for (const c of Array.from(code.classList)) if (LANG_CLASS.test(c)) code.classList.remove(c);
    if (next.language) code.classList.add(`language-${next.language}`);
    if (code.getAttribute('class') === '') code.removeAttribute('class');
    changed = true;
  }
  if (next.lineNumbers !== undefined && next.lineNumbers !== current.lineNumbers) {
    if (next.lineNumbers === null) code.removeAttribute('data-line-numbers');
    else code.setAttribute('data-line-numbers', next.lineNumbers);
    changed = true;
  }
  return changed;
}

/** Validate a highlight-steps value such as `1|2-3,5` (empty steps allowed, e.g. `|1`). */
export function isValidLineSteps(value: string): boolean {
  return value
    .split('|')
    .every(
      (step) =>
        !step.trim() || step.split(',').every((part) => /^\s*\d+(\s*-\s*\d+)?\s*$/.test(part)),
    );
}
