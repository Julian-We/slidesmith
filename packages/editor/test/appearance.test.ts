import { describe, expect, it } from 'vitest';
import { APPEARANCE_KEY, parseAppearance, storedAppearance } from '../src/ui/appearance';

describe('appearance', () => {
  it('parses stored values, defaulting to system', () => {
    expect(parseAppearance('light')).toBe('light');
    expect(parseAppearance('dark')).toBe('dark');
    expect(parseAppearance(null)).toBe('system');
    expect(parseAppearance('purple')).toBe('system');
  });

  it('reads the stored choice and survives blocked storage', () => {
    const store = new Map<string, string>([[APPEARANCE_KEY, 'dark']]);
    const like = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    expect(storedAppearance(like)).toBe('dark');
    expect(storedAppearance(null)).toBe('system');
    const throwing = {
      ...like,
      getItem: () => {
        throw new Error('blocked');
      },
    };
    expect(storedAppearance(throwing)).toBe('system');
  });
});
