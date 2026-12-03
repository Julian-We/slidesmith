/**
 * Remove active content from markup that doesn't come from the deck itself (templates, and later
 * AI output): `<script>`, event-handler attributes, `srcdoc`, and `javascript:`/`vbscript:`/
 * non-image `data:` URLs. Everything else (unknown elements, classes, styles) is kept.
 */

const URL_ATTRS = new Set([
  'href',
  'src',
  'xlink:href',
  'action',
  'formaction',
  'poster',
  'data',
  'background',
]);

function isUnsafeUrl(value: string): boolean {
  // Browsers ignore control characters and whitespace inside the scheme ("java\tscript:").
  // eslint-disable-next-line no-control-regex
  const v = value.replace(/[\u0000- ]/g, '').toLowerCase();
  if (v.startsWith('javascript:') || v.startsWith('vbscript:')) return true;
  return v.startsWith('data:') && !v.startsWith('data:image/');
}

/** Sanitize `root` and its descendants in place. */
export function sanitizeFragment(root: Element): void {
  for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
    if (el.localName === 'script') {
      el.remove();
      continue;
    }
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'srcdoc') el.removeAttribute(attr.name);
      else if ((URL_ATTRS.has(name) || name.endsWith(':href')) && isUnsafeUrl(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }
  }
}
