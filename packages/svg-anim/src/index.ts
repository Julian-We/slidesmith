/**
 * slidesmith SVG animation runtime.
 *
 * Phase 0 contains only the geometry helpers used by the motion-path check. The reveal.js plugin
 * (fragments, slide entry, cross-slide morphs) is added in Phase 5. The build output
 * `dist/svg-anim.js` is an IIFE that exposes the global `SlidesmithSvgAnim` and has no dependencies,
 * so decks can play animations without slidesmith.
 */
export * as matrix from './matrix';
export * as geometry from './geometry';
