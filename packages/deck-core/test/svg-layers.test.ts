import { describe, expect, it } from 'vitest';
import {
  addAnimStep,
  addMotionPath,
  applyEndState,
  duplicateSlide,
  getSlideAt,
  isAutoAnimateFromPrevious,
  layerShapes,
  motionPaths,
  pruneAnimSteps,
  pruneMotionPaths,
  readAnim,
  readLayerState,
  removeAnimStep,
  serializeDeck,
  setAutoAnimateFromPrevious,
  validateStep,
  writeLayerState,
  NO_LAYER,
} from '../src';
import { deck, parse } from './helpers';

const SVG = `<svg data-ss-svg="svg1" viewBox="0 0 100 100">
          <g id="svg1-a" transform="translate(5 5)" opacity="0.5"><circle cx="10" cy="10" r="5" fill="red"/><path d="M0 0L5 5" fill="none" stroke="black"/><rect width="2" height="2" style="fill: blue; stroke: none"/></g>
          <g id="svg1-b" class="fragment fade-out"><circle cx="50" cy="50" r="5"/></g>
          <path id="svg1-orbit" d="M 0 0 L 10 10"/>
          <circle id="svg1-a--1" cx="1" cy="1" r="1"/>
        </svg>`;

function setup() {
  const doc = deck(`<section>${SVG}</section><section><p>Next</p></section>`);
  const section = getSlideAt(doc, [0])!;
  const svg = section.querySelector('svg')!;
  const find = (id: string) => svg.querySelector(`[id="${id}"]`)!;
  return { doc, section, svg, find };
}

describe('layer state', () => {
  it('writes real attributes and restores the original markup exactly', () => {
    const { section, find } = setup();
    const a = find('svg1-a');
    const before = section.innerHTML;
    const layer = { ...NO_LAYER, dx: 10, opacity: 0.5, fill: '#00ff00' };
    writeLayerState(a, layer, 'matrix(1,0,0,1,15,5)');
    expect(a.getAttribute('transform')).toBe('matrix(1,0,0,1,15,5)');
    expect(a.getAttribute('opacity')).toBe('0.25');
    expect(a.getAttribute('data-ss-orig-transform')).toBe('translate(5 5)');
    expect(a.getAttribute('data-ss-orig-opacity')).toBe('0.5');
    expect(readLayerState(a)).toEqual(layer);
    const [circle, path, rect] = Array.from(a.children);
    expect(circle!.getAttribute('style')).toBe('fill: #00ff00');
    expect(path!.hasAttribute('style')).toBe(false); // stroke-only shapes stay unfilled
    expect(rect!.getAttribute('style')).toBe('fill: #00ff00; stroke: none');
    expect(rect!.getAttribute('data-ss-orig-fill')).toBe('blue');
    // Changing one part keeps the originals.
    writeLayerState(a, { ...layer, fill: null }, 'matrix(1,0,0,1,15,5)');
    expect(rect!.getAttribute('style')).toBe('fill: blue; stroke: none');
    expect(a.getAttribute('data-ss-orig-transform')).toBe('translate(5 5)');
    writeLayerState(a, { ...NO_LAYER }, '');
    expect(section.innerHTML).toBe(before);
  });

  it('recolours strokes only on shapes that have one, measured or declared', () => {
    const { section, find } = setup();
    const a = find('svg1-a');
    const before = section.innerHTML;
    const [circle, path, rect] = Array.from(a.children);
    // Declared: only the path has a stroke.
    writeLayerState(a, { ...NO_LAYER, stroke: '#ff0000' }, '');
    expect(path!.getAttribute('style')).toBe('stroke: #ff0000');
    expect(path!.getAttribute('data-ss-orig-stroke')).toBe('');
    expect(circle!.hasAttribute('style')).toBe(false);
    expect(rect!.getAttribute('style')).toBe('fill: blue; stroke: none');
    expect(readLayerState(a).stroke).toBe('#ff0000');
    writeLayerState(a, { ...NO_LAYER }, '');
    expect(section.innerHTML).toBe(before);
    // Measured in the browser (indices into layerShapes): e.g. a stylesheet stroke on the circle.
    expect(layerShapes(a)).toEqual([circle, path, rect]);
    writeLayerState(a, { ...NO_LAYER, stroke: '#00f', fill: '#0f0' }, '', [0, 1]);
    expect(circle!.getAttribute('style')).toBe('fill: #0f0; stroke: #00f');
    expect(rect!.getAttribute('style')).toBe('fill: #0f0; stroke: none');
    writeLayerState(a, { ...NO_LAYER }, '', []);
    expect(section.innerHTML).toBe(before);
  });

  it('inherits a declared stroke from a group', () => {
    const doc = deck(
      `<section><svg data-ss-svg="svg1"><g id="svg1-g" style="stroke: black"><circle r="1"/></g></svg></section>`,
    );
    const g = doc.querySelector('[id="svg1-g"]')!;
    writeLayerState(g, { ...NO_LAYER, stroke: 'red' }, '');
    expect(g.querySelector('circle')!.getAttribute('style')).toBe('stroke: red');
  });

  it('survives a save', () => {
    const { doc, find } = setup();
    writeLayerState(find('svg1-a'), { ...NO_LAYER, rotate: 30 }, 'matrix(1,0,0,1,0,0)');
    const again = parse(serializeDeck(doc));
    const a = getSlideAt(again, [0])!.querySelector('[id="svg1-a"]')!;
    expect(readLayerState(a).rotate).toBe(30);
  });
});

describe('motion paths', () => {
  it('lists drawn paths first, then named shapes (not generated child ids)', () => {
    const { svg } = setup();
    const id = addMotionPath(svg, 'M 0 0 C 10 0 20 10 30 30');
    expect(id).toBe('svg1-ss-path-1');
    const path = svg.querySelector(`[id="${id}"]`)!;
    expect(path.getAttribute('visibility')).toBe('hidden');
    expect(path.hasAttribute('data-ss-motion-path')).toBe(true);
    expect(motionPaths(svg)).toEqual([
      { id: 'svg1-ss-path-1', label: 'Drawn path 1', drawn: true },
      { id: 'svg1-orbit', label: 'orbit', drawn: false },
    ]);
    expect(addMotionPath(svg, 'M 1 1 L 2 2')).toBe('svg1-ss-path-2');
  });

  it('validates path and loop steps', () => {
    const base = { id: 'x', target: 'svg1-a', trigger: 'click' };
    expect(validateStep({ ...base, type: 'path', path: 'svg1-orbit', snap: true }).ok).toBe(true);
    expect(validateStep({ ...base, type: 'path' }).ok).toBe(false);
    expect(validateStep({ ...base, type: 'loop', loop: 'pulse', repeat: 3 }).ok).toBe(true);
    expect(validateStep({ ...base, type: 'loop', loop: 'bounce' }).ok).toBe(false);
    expect(validateStep({ ...base, type: 'loop', loop: 'spin', repeat: 1.5 }).ok).toBe(false);
  });

  it('removes unused drawn paths and steps whose path is gone', () => {
    const { section, svg } = setup();
    const path = addMotionPath(svg, 'M 0 0 L 9 9');
    const id = addAnimStep(section, { target: 'svg1-a', trigger: 'click', type: 'path', path });
    pruneMotionPaths(section);
    expect(svg.querySelector(`[id="${path}"]`)).not.toBeNull();
    removeAnimStep(section, id!);
    pruneMotionPaths(section);
    expect(svg.querySelector(`[id="${path}"]`)).toBeNull();
    const id2 = addAnimStep(section, {
      target: 'svg1-a',
      trigger: 'click',
      type: 'path',
      path: 'svg1-orbit',
    });
    expect(id2).toBeTruthy();
    svg.querySelector('[id="svg1-orbit"]')!.remove();
    pruneAnimSteps(section);
    expect(readAnim(section).data.steps).toEqual([]);
  });
});

describe('duplicate with end state', () => {
  it('bakes the end state into the copy and removes steps and fragments', () => {
    const { doc, section } = setup();
    addAnimStep(section, { target: 'svg1-a', trigger: 'click', type: 'move', by: [10, 0] });
    section.insertAdjacentHTML(
      'beforeend',
      '<p class="fragment">Text</p><p class="fragment fade-out">Gone</p>',
    );
    const next = duplicateSlide(doc, [0]);
    const copy = getSlideAt(doc, next)!;
    applyEndState(
      copy,
      new Map([['svg1-a', { ...NO_LAYER, dx: 10 }]]),
      new Map([['svg1-a', 'matrix(1,0,0,1,15,5)']]),
    );
    setAutoAnimateFromPrevious(copy, true);
    const a = copy.querySelector('[id="svg1-a"]')!;
    expect(a.getAttribute('transform')).toBe('matrix(1,0,0,1,15,5)');
    expect(readLayerState(a).dx).toBe(10);
    // The native fade-out group ends hidden.
    const b = copy.querySelector('[id="svg1-b"]')!;
    expect(b.classList.contains('fragment')).toBe(false);
    expect(readLayerState(b).opacity).toBe(0);
    expect(b.getAttribute('opacity')).toBe('0');
    expect(copy.querySelector('script.ss-anim, [data-svg-step]')).toBeNull();
    expect(copy.querySelector('p')!.hasAttribute('class')).toBe(false);
    expect(copy.querySelectorAll('.fragment.fade-out')).toHaveLength(1);
    expect(isAutoAnimateFromPrevious(copy)).toBe(true);
    // The SVG copies are paired (otherwise reveal.js fades the whole figure in).
    const id = copy.querySelector('svg')!.getAttribute('data-id');
    expect(id).toMatch(/^ss-aa-/);
    expect(section.querySelector('svg')!.getAttribute('data-id')).toBe(id);
    // The original keeps its steps.
    expect(readAnim(section).data.steps).toHaveLength(1);
  });
});
