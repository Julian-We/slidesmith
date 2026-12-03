/**
 * slidesmith SVG animation runtime: a zero-dependency reveal.js plugin built on the Web
 * Animations API. The build output `dist/svg-anim.js` is an IIFE exposing the global
 * `SlidesmithSvgAnim`, which is itself the plugin object (`id` + `init`), so decks list it in
 * `plugins: [..., SlidesmithSvgAnim]` and play their animations without slidesmith.
 */
export { id, init, editor } from './plugin';
export * as matrix from './matrix';
export * as geometry from './geometry';
export * as state from './state';
