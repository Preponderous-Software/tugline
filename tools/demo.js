// Demo autopilot for real-device checks: flies the tug in wide circles by sending
// ordinary pointer events to the stage (the same path a real mouse takes), and shows fps.
const stage = document.getElementById('stage');
const box = document.createElement('div');
box.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9;font:600 14px/1.4 ui-monospace,monospace;color:#ffe2b8;background:rgba(0,0,0,.6);padding:8px 10px;border-radius:8px;pointer-events:none';
document.body.appendChild(box);
let t = 0;
let frames = 0;
let last = performance.now();
let fps = 0;
function tick(now) {
  const g = window.__tugline;
  frames++;
  if (now - last > 1000) {
    fps = (frames * 1000) / (now - last);
    frames = 0;
    last = now;
  }
  if (g && g.view) {
    // The demo plays the sandbox: skip the start screen the same way a player would.
    if (document.body.dataset.game === 'menu') document.getElementById('start-sandbox')?.click();
    t += 1 / 60;
    const a = t * 2.2;
    const r = 9 + 3 * Math.sin(t * 0.37);
    const p = g.worldToScreen(Math.cos(a) * r, Math.sin(a) * r);
    stage.dispatchEvent(new PointerEvent('pointermove', { clientX: p.sx, clientY: p.sy, pointerType: 'mouse', bubbles: true }));
    const s = g.world.stats;
    box.textContent = `${fps.toFixed(0)} fps · ${g.view} · ${innerWidth}×${innerHeight}@${devicePixelRatio} · hits ${s.hits} · best ${s.best.toFixed(0)}`;
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
