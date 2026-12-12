import { describe, expect, it } from 'vitest';
import {
  HOTKEY_ACTIONS,
  actionForKey,
  buildKeymap,
  eventKey,
  formatKey,
  parseOverrides,
  withBinding,
} from '../src/ui/hotkeys';

const ev = (
  key: string,
  code = '',
  mods: Partial<Record<'shift' | 'alt' | 'ctrl' | 'meta', boolean>> = {},
) => ({
  key,
  code,
  shiftKey: !!mods.shift,
  altKey: !!mods.alt,
  ctrlKey: !!mods.ctrl,
  metaKey: !!mods.meta,
});

describe('hotkeys', () => {
  it('has the approved defaults, each key once', () => {
    const map = buildKeymap({});
    expect(map['panel:design']).toBe('1');
    expect(map['panel:html']).toBe('8');
    expect(map['insert:text']).toBe('t');
    expect(map['insert:shape-menu']).toBe('s');
    expect(map['shape:rect']).toBe('r');
    expect(map['shape:freehand']).toBe('f');
    expect(map['shape:star']).toBeNull();
    const keys = Object.values(map).filter(Boolean);
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(HOTKEY_ACTIONS.map((a) => a.id)).size).toBe(HOTKEY_ACTIONS.length);
  });

  it('parses stored overrides defensively', () => {
    expect(parseOverrides(null)).toEqual({});
    expect(parseOverrides('not json')).toEqual({});
    expect(
      parseOverrides(
        JSON.stringify({
          'panel:design': 'd',
          'shape:rect': null,
          bogus: 'x',
          'insert:text': 'ctrl+t',
        }),
      ),
    ).toEqual({ 'panel:design': 'd', 'shape:rect': null });
  });

  it('reassigns a used key and drops overrides equal to the default', () => {
    let o = withBinding({}, 'shape:ellipse', 'r');
    const map = buildKeymap(o);
    expect(map['shape:ellipse']).toBe('r');
    expect(map['shape:rect']).toBeNull();
    expect(actionForKey(map, 'o')).toBeNull();
    o = withBinding(o, 'shape:ellipse', 'o');
    o = withBinding(o, 'shape:rect', 'r');
    expect(o).toEqual({});
    o = withBinding({}, 'panel:design', null);
    expect(buildKeymap(o)['panel:design']).toBeNull();
  });

  it('lets an override win over a default with the same key', () => {
    const map = buildKeymap({ 'shape:star': 't' });
    expect(map['shape:star']).toBe('t');
    expect(map['insert:text']).toBeNull();
  });

  it('normalises events: letters as printed, digits by physical key, shift, no modifiers', () => {
    expect(eventKey(ev('R', 'KeyR', { shift: true }))).toBe('shift+r');
    expect(eventKey(ev('z', 'KeyY'))).toBe('z'); // QWERTZ: the printed letter
    expect(eventKey(ev('&', 'Digit1'))).toBe('1'); // AZERTY: unshifted 1 key
    expect(eventKey(ev('1', 'Numpad1'))).toBe('1');
    expect(eventKey(ev('r', 'KeyR', { meta: true }))).toBeNull();
    expect(eventKey(ev('r', 'KeyR', { alt: true }))).toBeNull();
    expect(eventKey(ev('Enter', 'Enter'))).toBeNull();
    expect(eventKey(ev(']', 'BracketRight'))).toBeNull();
    expect(formatKey('shift+r')).toBe('⇧R');
    expect(formatKey('1')).toBe('1');
    expect(formatKey(null)).toBe('');
  });
});
