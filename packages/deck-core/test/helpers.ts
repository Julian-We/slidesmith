import { JSDOM } from 'jsdom';
import { parseDeck } from '../src';

export const parser = new new JSDOM('').window.DOMParser();

export function parse(html: string): Document {
  return parseDeck(html, parser);
}

/** A minimal deck around the given slides markup. */
export function deck(slides: string, head = ''): Document {
  return parse(
    `<!DOCTYPE html><html><head>${head}</head><body><div class="reveal"><div class="slides">${slides}</div></div></body></html>`,
  );
}
