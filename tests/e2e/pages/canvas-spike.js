// Free positioning inside reveal's scaled canvas: Moveable drives left/top/width/height in
// slide-canvas pixels, the coordinates slidesmith will store in index.html.
Reveal.initialize({
  width: 1920,
  height: 1080,
  center: false,
  controls: false,
  progress: false,
  hash: false,
  transition: 'none',
}).then(() => {
  const box = document.getElementById('box');
  const moveable = new Moveable(document.body, {
    target: box,
    draggable: true,
    resizable: true,
    origin: false,
  });
  moveable.on('drag', (e) => {
    e.target.style.left = `${e.left}px`;
    e.target.style.top = `${e.top}px`;
  });
  moveable.on('resize', (e) => {
    e.target.style.width = `${e.width}px`;
    e.target.style.height = `${e.height}px`;
  });
  Reveal.on('resize', () => moveable.updateRect());
  window.spike = { moveable };
  window.spikeReady = true;
});
