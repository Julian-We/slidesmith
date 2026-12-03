import { describe, expect, it } from 'vitest';
import {
  alignRects,
  boundsOf,
  changeZOrder,
  duplicateElement,
  freezeSlide,
  isFreeLayout,
  paintOrder,
  positionableChildren,
  readBox,
  serializeDeck,
  setBox,
  setRotation,
  type Box,
} from '../src';
import { deck } from './helpers';

describe('positionable elements', () => {
  it('lists top-level children except notes, scripts, styles, templates and nested slides', () => {
    const doc = deck(
      '<section><h2>T</h2><ul><li>a</li></ul><aside class="notes">n</aside><script type="application/json" class="ss-anim">{}</script><style></style><template></template><img src="x.png"></section>',
    );
    const names = positionableChildren(doc.querySelector('section')!).map((e) => e.localName);
    expect(names).toEqual(['h2', 'ul', 'img']);
  });

  it('freezes only not-yet-positioned elements; text keeps auto height, media keep height', () => {
    const doc = deck(
      '<section><h2 class="t">T</h2><img src="a.png"><p style="position:absolute;left:1px;top:2px;width:3px">p</p></section>',
    );
    const section = doc.querySelector('section')!;
    const [h2, img, p] = positionableChildren(section) as [Element, Element, Element];
    expect(isFreeLayout(section)).toBe(false);
    const boxes = new Map<Element, Box>([
      [h2, { left: 0, top: 40.4, width: 1920, height: 90 }],
      [img, { left: 100, top: 200, width: 300, height: 150 }],
      [p, { left: 9, top: 9, width: 9, height: 9 }],
    ]);
    freezeSlide(section, boxes);
    expect(h2.getAttribute('style')).toBe(
      'position: absolute; left: 0px; top: 40px; width: 1920px',
    );
    expect(img.getAttribute('style')).toBe(
      'position: absolute; left: 100px; top: 200px; width: 300px; height: 150px; max-width: none; max-height: none',
    );
    expect(p.getAttribute('style')).toBe('position:absolute;left:1px;top:2px;width:3px');
    expect(isFreeLayout(section)).toBe(true);
  });

  it('lifts the theme size limit (max-width/max-height) on media only', () => {
    const doc = deck(
      '<section><img src="a.png" style="max-height: 50%; border: 1px solid"><p>x</p></section>',
    );
    const img = doc.querySelector('img')!;
    setBox(img, { left: 1, top: 2, width: 30, height: 40 });
    expect(img.getAttribute('style')).toBe(
      'max-height: none; border: 1px solid; position: absolute; left: 1px; top: 2px; width: 30px; height: 40px; max-width: none',
    );
    const p = doc.querySelector('p')!;
    setBox(p, { left: 1, top: 2, width: 30 });
    expect(p.getAttribute('style')).not.toContain('max-');
  });

  it('freezing lifts the size limit on media that were already positioned', () => {
    const doc = deck(
      '<section><h2>T</h2><img src="a.png" style="position: absolute; left: 1px; top: 2px; width: 30px; height: 40px"></section>',
    );
    const [h2, img] = [doc.querySelector('h2')!, doc.querySelector('img')!];
    freezeSlide(doc.querySelector('section')!, new Map([[h2, { left: 0, top: 0, width: 9 }]]));
    expect(img.getAttribute('style')).toBe(
      'position: absolute; left: 1px; top: 2px; width: 30px; height: 40px; max-width: none; max-height: none',
    );
  });

  it('sets and reads boxes and rotation, keeping other transform functions', () => {
    const doc = deck('<section><div style="transform: scale(2)">x</div></section>');
    const div = doc.querySelector('section > div')!;
    setBox(div, { left: 10, top: 20, width: 30, rotation: 15 });
    expect(readBox(div)).toEqual({ left: 10, top: 20, width: 30, height: null, rotation: 15 });
    expect(div.getAttribute('style')).toContain('transform: scale(2) rotate(15deg)');
    setRotation(div, -7.26);
    expect(div.getAttribute('style')).toContain('transform: scale(2) rotate(-7.3deg)');
    setRotation(div, 0);
    expect(div.getAttribute('style')).toContain('transform: scale(2)');
    setRotation(div, 0);
    const bare = doc.createElement('p');
    setRotation(bare, 0);
    expect(bare.hasAttribute('style')).toBe(false);
  });
});

describe('z-order', () => {
  const abs = (z = '') => `style="position:absolute;left:0;top:0${z}"`;
  function slide() {
    const doc = deck(
      `<section><div id="a" ${abs()}>a</div><div id="b" ${abs()}>b</div><div id="c" ${abs()}>c</div></section>`,
    );
    const s = doc.querySelector('section')!;
    const get = (id: string) => doc.getElementById(id)!;
    const order = () =>
      paintOrder(s)
        .map((e) => e.id)
        .join('');
    return { doc, s, get, order };
  }

  it('brings forward, sends back, to front and to back via z-index only', () => {
    const { s, get, order, doc } = slide();
    const domOrder = () =>
      Array.from(s.children)
        .map((e) => e.id)
        .join('');
    expect(changeZOrder(s, [get('a')], 'forward')).toBe(true);
    expect(order()).toBe('bac');
    expect(changeZOrder(s, [get('a')], 'front')).toBe(true);
    expect(order()).toBe('bca');
    expect(changeZOrder(s, [get('a')], 'front')).toBe(false);
    changeZOrder(s, [get('a')], 'back');
    expect(order()).toBe('abc');
    changeZOrder(s, [get('c')], 'backward');
    expect(order()).toBe('acb');
    expect(domOrder()).toBe('abc');
    expect(serializeDeck(doc)).toContain('z-index: 3');
  });

  it('moves a multi-selection together', () => {
    const { s, get, order } = slide();
    changeZOrder(s, [get('a'), get('b')], 'forward');
    expect(order()).toBe('cab');
  });
});

describe('duplicateElement', () => {
  it('renames ids, renames data-id on the same slide, offsets and stacks above the original', () => {
    const doc = deck(
      '<section><h2 id="t" data-id="title" style="position:absolute;left:10px;top:20px;width:100px;z-index:1">T<span id="t-2">x</span></h2><p style="position:absolute;left:0;top:0;width:1px;z-index:2">p</p></section>',
    );
    const h2 = doc.querySelector('h2')!;
    const copy = duplicateElement(h2);
    expect(copy.id).toBe('t-3');
    expect(copy.querySelector('span')!.id).toBe('t-4');
    expect(copy.getAttribute('data-id')).toBe('title-2');
    expect(readBox(copy)).toMatchObject({ left: 50, top: 60, width: 100 });
    const s = doc.querySelector('section')!;
    expect(paintOrder(s).map((e) => e.localName + (e === copy ? '*' : ''))).toEqual([
      'h2',
      'h2*',
      'p',
    ]);
  });
});

describe('alignment', () => {
  it('aligns to a reference rect', () => {
    const rects = [
      { left: 10, top: 10, width: 100, height: 50 },
      { left: 300, top: 80, width: 50, height: 20 },
    ];
    const canvas = { left: 0, top: 0, width: 1920, height: 1080 };
    expect(alignRects(rects, 'hcenter', canvas).map((r) => r.left)).toEqual([910, 935]);
    const bounds = boundsOf(rects);
    expect(bounds).toEqual({ left: 10, top: 10, width: 340, height: 90 });
    expect(alignRects(rects, 'bottom', bounds).map((r) => r.top)).toEqual([50, 80]);
    expect(alignRects(rects, 'right', bounds).map((r) => r.left)).toEqual([250, 300]);
  });
});
