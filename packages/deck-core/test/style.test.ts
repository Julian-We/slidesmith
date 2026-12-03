import { describe, expect, it } from 'vitest';
import { readStyleProps, writeStyleProps } from '../src';
import { parse } from './helpers';

function el(style: string | null): Element {
  const doc = parse('<!DOCTYPE html><div></div>');
  const div = doc.querySelector('div')!;
  if (style !== null) div.setAttribute('style', style);
  return div;
}

describe('readStyleProps', () => {
  it('reads values, last declaration wins, strips !important and comments', () => {
    const e = el('left: 1px; LEFT: 2px !important; top:/* c */ 3px; background: url("a;b.png")');
    expect(readStyleProps(e, ['left', 'top', 'background', 'width'])).toEqual({
      left: '2px',
      top: '3px',
      background: 'url("a;b.png")',
    });
  });
});

describe('writeStyleProps', () => {
  it('creates the attribute', () => {
    const e = el(null);
    writeStyleProps(e, { position: 'absolute', left: '10px' });
    expect(e.getAttribute('style')).toBe('position: absolute; left: 10px');
  });

  it('keeps unknown declarations, comments, vendor props and !important byte for byte', () => {
    const original =
      "color:red;  -webkit-foo: bar !important; /* keep me */ left: 5px; --my-var: { a; b }; grid-area: 'x;y'";
    const e = el(original);
    writeStyleProps(e, { left: '7px', top: '8px' });
    expect(e.getAttribute('style')).toBe(
      "color:red;  -webkit-foo: bar !important; /* keep me */ left: 7px; --my-var: { a; b }; grid-area: 'x;y'; top: 8px",
    );
  });

  it('keeps a trailing semicolon and replaces duplicates once', () => {
    const e = el('left: 1px; color: blue; left: 2px; ');
    writeStyleProps(e, { left: '3px' });
    expect(e.getAttribute('style')).toBe('left: 3px; color: blue; ');
  });

  it('removes properties and drops an attribute that ends up empty', () => {
    const e = el('left: 1px; top: 2px;');
    writeStyleProps(e, { left: null });
    expect(e.getAttribute('style')).toBe(' top: 2px;');
    writeStyleProps(e, { top: null });
    expect(e.hasAttribute('style')).toBe(false);
  });

  it('does not touch the attribute when nothing changes', () => {
    const e = el('left:1px');
    writeStyleProps(e, {});
    expect(e.getAttribute('style')).toBe('left:1px');
  });

  it('handles parentheses with semicolons inside', () => {
    const e = el('background-image: url(data:image/png;base64,AAA); width: 1px');
    writeStyleProps(e, { width: '2px' });
    expect(e.getAttribute('style')).toBe(
      'background-image: url(data:image/png;base64,AAA); width: 2px',
    );
  });
});
