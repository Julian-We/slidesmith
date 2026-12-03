/**
 * Edit inline `style` attributes as text.
 *
 * Setting `element.style.left` makes the browser re-serialize the whole attribute through the
 * CSSOM, which drops declarations it doesn't understand (unknown or vendor properties, invalid
 * values, comments). slidesmith must never lose markup, so it changes only the declarations it
 * owns and keeps every other byte of the attribute.
 */

interface Declaration {
  /** Raw text of the declaration, without the separating `;`. */
  raw: string;
  /** Lower-case property name, or null for comment-only / unparsable segments. */
  name: string | null;
}

const COMMENT = /\/\*[\s\S]*?\*\//g;

/** Split a style attribute at top-level `;` (outside quotes, parentheses and comments). */
function splitDeclarations(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 1;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '{' || c === '[') depth++;
    else if (c === ')' || c === '}' || c === ']') depth = Math.max(0, depth - 1);
    else if (c === ';' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function parse(text: string): Declaration[] {
  return splitDeclarations(text).map((raw) => {
    const colon = raw.replace(COMMENT, (m) => ' '.repeat(m.length)).indexOf(':');
    if (colon === -1) return { raw, name: null };
    const name = raw.slice(0, colon).replace(COMMENT, '').trim().toLowerCase();
    return { raw, name: name || null };
  });
}

function valueOf(raw: string): string {
  const colon = raw.replace(COMMENT, (m) => ' '.repeat(m.length)).indexOf(':');
  return raw
    .slice(colon + 1)
    .replace(COMMENT, '')
    .replace(/!\s*important\s*$/i, '')
    .trim();
}

/** Values of the given properties (last declaration wins, `!important` stripped). */
export function readStyleProps<K extends string>(
  el: Element,
  names: readonly K[],
): Partial<Record<K, string>> {
  const result: Partial<Record<K, string>> = {};
  const wanted = new Set<string>(names);
  for (const d of parse(el.getAttribute('style') ?? '')) {
    if (d.name && wanted.has(d.name)) result[d.name as K] = valueOf(d.raw);
  }
  return result;
}

/**
 * Set (string) or remove (null) properties. Changed declarations stay where they were; new ones
 * are appended. All other text in the attribute is kept exactly. An attribute that ends up empty
 * is removed.
 */
export function writeStyleProps(el: Element, props: Record<string, string | null>): void {
  const original = el.getAttribute('style');
  const decls = parse(original ?? '');
  // A trailing `;` shows up as a final whitespace-only segment.
  const last = decls[decls.length - 1];
  const trailing =
    decls.length > 1 && last && last.name === null && !last.raw.trim() ? decls.pop()! : null;
  if (decls.length === 1 && !decls[0]!.raw.trim()) decls.pop();

  const pending = new Map(Object.entries(props).map(([k, v]) => [k.toLowerCase(), v]));
  const done = new Set<string>();
  const out: string[] = [];
  for (const d of decls) {
    if (!d.name || !pending.has(d.name)) {
      out.push(d.raw);
      continue;
    }
    const value = pending.get(d.name)!;
    if (value === null || done.has(d.name)) continue; // removed, or a duplicate declaration
    // Keep whatever precedes the property name (whitespace, comments).
    const masked = d.raw.replace(COMMENT, (m) => ' '.repeat(m.length));
    const lead = d.raw.slice(0, masked.search(/\S/));
    out.push(`${lead}${d.name}: ${value}`);
    done.add(d.name);
  }
  for (const [name, value] of pending) {
    if (value === null || done.has(name)) continue;
    out.push(`${out.length ? ' ' : ''}${name}: ${value}`);
  }

  if (!out.some((raw) => raw.trim())) {
    if (original !== null) el.removeAttribute('style');
    return;
  }
  let text = out.join(';');
  if (trailing) text += `;${trailing.raw}`;
  if (text !== original) el.setAttribute('style', text);
}
