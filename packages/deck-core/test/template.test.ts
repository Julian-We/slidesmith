import { describe, expect, it } from 'vitest';
import {
  createStarterDeck,
  findRevealAssets,
  listSlides,
  revealAssetStatus,
  serializeDeck,
  slideTitle,
} from '../src';
import { parse } from './helpers';

describe('starter deck', () => {
  const html = createStarterDeck({ title: 'My <Talk> & "Notes"' });
  const doc = parse(html);

  it('is a reveal deck with a title slide and one bullet slide', () => {
    const slides = listSlides(doc);
    expect(slides).toHaveLength(2);
    expect(slideTitle(slides[0]!.element)).toBe('My <Talk> & "Notes"');
    expect(slides[1]!.element.querySelectorAll('li')).toHaveLength(3);
  });

  it('escapes the title', () => {
    expect(html).toContain('<title>My &lt;Talk&gt; &amp; &quot;Notes&quot;</title>');
    expect(doc.title).toBe('My <Talk> & "Notes"');
  });

  it('uses the bundled reveal.js, the white theme, custom.css and a 1920×1080 canvas', () => {
    expect(revealAssetStatus(findRevealAssets(doc))).toBe('bundled');
    expect(doc.querySelector('link#theme')?.getAttribute('href')).toBe(
      'lib/reveal/theme/white.css',
    );
    expect(doc.querySelector('link[href="theme/custom.css"]')).not.toBeNull();
    expect(html).toMatch(/width: 1920,\s+height: 1080,\s+center: false/);
  });

  it('is stable when saved', () => {
    const saved = serializeDeck(doc);
    expect(serializeDeck(parse(saved))).toBe(saved);
  });

  it('accepts another built-in theme but rejects unsafe names', () => {
    expect(createStarterDeck({ title: 'x', theme: 'black' })).toContain('theme/black.css');
    expect(() => createStarterDeck({ title: 'x', theme: '../evil' })).toThrow();
  });

  it('uses "Untitled" for an empty title', () => {
    expect(createStarterDeck({ title: '  ' })).toContain('<title>Untitled</title>');
  });
});
