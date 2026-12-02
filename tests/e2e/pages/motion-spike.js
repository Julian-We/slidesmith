// Motion along a path that lives in a different coordinate system than the animated element.
// Uses the real Affinity export (tests/fixtures/embryo.svg), inlined as the editor will do it.
const SVG_NS = 'http://www.w3.org/2000/svg';
const { geometry } = SlidesmithSvgAnim;

function addPath(parent, id, d) {
  const path = document.createElementNS(SVG_NS, 'path');
  path.id = id;
  path.setAttribute('d', d);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'red');
  parent.appendChild(path);
  return path;
}

async function setup() {
  const text = await (await fetch('/tests/fixtures/embryo.svg')).text();
  const figure = document.getElementById('figure');
  figure.innerHTML = text.replace(/<\?xml[^>]*\?>/, '').replace(/<!DOCTYPE[^>]*>/, '');
  const svg = figure.querySelector('svg');
  const embryo = svg.querySelector('#embryo');
  const scaledGroup = embryo.querySelectorAll(':scope > g')[1]; // matrix(0.512195, …)
  // Path A: inside the 0.512-scaled group (scale + translate + outer Affinity translate).
  addPath(scaledGroup, 'pathA', 'M486,1463 C600,1250 850,1650 1100,1400');
  // Path B: inside PGCs (outer Affinity translate only).
  addPath(svg.querySelector('#PGCs'), 'pathB', 'M792,1080 C700,1000 600,1150 500,1100');
  // Path C: directly in the root viewBox space (no group transform at all).
  addPath(svg, 'pathC', 'M100,100 C400,50 900,550 1300,500');
  await Reveal.initialize({
    width: 1920,
    height: 1080,
    center: false,
    controls: false,
    progress: false,
    hash: false,
    transition: 'none',
  });
  window.spikeReady = true;
}

const animations = new Map();

/**
 * Screen position of the element's geometric bbox centre, as rendered (CSS animation included).
 * Firefox includes strokes in getBoundingClientRect() for SVG and Chromium/WebKit do not, so a
 * group's rect centre shifts when its children's strokes are uneven. For groups, measure a
 * stroke-less marker placed at the bbox centre inside the group instead.
 */
function visualCenter(el) {
  if (el.localName === 'g') {
    const box = el.getBBox();
    const marker = document.createElementNS(SVG_NS, 'circle');
    marker.setAttribute('cx', box.x + box.width / 2);
    marker.setAttribute('cy', box.y + box.height / 2);
    marker.setAttribute('r', 2);
    el.appendChild(marker);
    const m = marker.getBoundingClientRect();
    marker.remove();
    return { x: m.x + m.width / 2, y: m.y + m.height / 2 };
  }
  // Circles and ellipses: strokes are symmetric, so the rect centre is the geometric centre.
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}

/**
 * Seek the motion of `targetSelector` along `pathId` to progress t (0..1) and return how far the
 * element's visual centre is from the visual position of the path point, in SVG viewBox units.
 */
window.measure = (targetSelector, pathId, t) => {
  const svg = document.querySelector('#figure svg');
  const target = svg.querySelector(targetSelector);
  const path = svg.getElementById(pathId);
  const key = `${targetSelector}|${pathId}`;
  if (!animations.has(key)) {
    const keyframes = geometry.motionPathKeyframes(target, path, 121);
    Object.assign(target.style, geometry.motionStyle);
    const anim = target.animate(keyframes, { duration: 1000, fill: 'both' });
    anim.pause();
    animations.set(key, anim);
  }
  animations.get(key).currentTime = t * 1000;

  // Visual truth for the path point: a marker in the path's own coordinate system.
  const p = path.getPointAtLength(path.getTotalLength() * t);
  const marker = document.createElementNS(SVG_NS, 'circle');
  marker.setAttribute('cx', p.x);
  marker.setAttribute('cy', p.y);
  marker.setAttribute('r', 2);
  path.parentNode.appendChild(marker);
  const m = marker.getBoundingClientRect();
  marker.remove();

  const r = visualCenter(target);
  const svgRect = svg.getBoundingClientRect();
  const [, , vbW, vbH] = svg.getAttribute('viewBox').split(/\s+/).map(Number);
  const screenPerUnit = Math.min(svgRect.width / vbW, svgRect.height / vbH);
  const dx = r.x - (m.x + m.width / 2);
  const dy = r.y - (m.y + m.height / 2);
  return {
    distance: Math.hypot(dx, dy) / screenPerUnit,
    revealScale: Reveal.getScale(),
  };
};

setup();
