import { createWorld, step, applyParam } from './sim/world.js';
import { createFx, onEvent as fxEvent, update as fxUpdate } from './fx.js';
import { unlockAudio, playEvent, isMuted } from './audio.js';
import { createMusic } from './music.js';
import { createInput, createPlayer2Input, versusPadRoles } from './input.js';
import { stepVersus } from './sim/versus.js';
import { quantize, applyAction } from './game/replay.js';
import { createKillCam, finisher, waveDone } from './killcam.js';
import { watchReached } from './reached.js';
import { createHud } from './ui/hud.js';
import { createTunePanel, loadTune } from './ui/tune.js';
import { createCanvasView } from './view/canvas-view.js';
import { createRunUi } from './ui/run-ui.js';
import { createHelp } from './ui/help.js';
import { createCoach } from './ui/coach.js';
import { createMute } from './ui/mute.js';

const VIEW_KEY = 'tugline.view';
const stage = document.getElementById('stage');
const app = document.getElementById('app');
const viewBtn = document.getElementById('view-btn');
const tuneBtn = document.getElementById('tune-btn');

// The Tune panel is a development tool: it, and the values it saved, exist only with ?tune in the URL.
// Without it the saved values stay in storage, unused, so no player is stuck with them.
const TUNE = new URLSearchParams(location.search).has('tune');

// Run mode swaps the world (run world <-> sandbox world), so it is `let` and rebuilt by sandboxWorld().
function sandboxWorld() {
  const w = createWorld();
  if (TUNE) for (const [k, v] of Object.entries(loadTune())) applyParam(w, k, v);
  return w;
}
let world = sandboxWorld();
const fx = createFx();
const IDLE = { ox: 0, oy: 0, reel: 0, grab: false };
const SKIP_TICKS = 600; // per frame, while a replay hurries to its Keep going
// Reduced motion (an OS setting): no screen shake and no kill-cam lean or zoom. Slow motion, hitstop
// and the letterbox bars stay, since none of them moves the camera.
const calmQuery = matchMedia('(prefers-reduced-motion: reduce)');
let calm = calmQuery.matches;
calmQuery.addEventListener?.('change', (e) => (calm = e.matches));
const killCam = createKillCam();
let lastBars = '0.00';
let held = []; // run-UI events (wave cleared, run over) waiting for the kill cam to finish
const music = createMusic();
const hud = createHud(app);
let view = null;

// One line on the controls for the device in use; shown when a run starts, since the start screen
// covers the arena (and its toasts) at boot.
const HINTS = {
  mouse: 'Move the mouse to fly. The weight follows. Hold left click to reel in, right click to let out. Space grabs and throws.',
  touch: 'Drag anywhere to fly. Hold the reel buttons to pull in or let out. Tap Grab to grab and throw.',
  pad: 'Left stick flies. Hold RT to reel in, LT to let out. A grabs and throws. Start for help.',
};
const controlsHint = () => HINTS[document.body.dataset.mode] || HINTS.mouse;

const touchFirst = matchMedia('(hover: none)').matches;
let help = null;
let runUi = null;
const input = createInput(stage, {
  initialMode: touchFirst ? 'touch' : 'mouse', // phones read touch wording before the first drag
  blocked: () => !!(help?.isOpen || runUi?.menuOpen),
  padSkip: (i) => !!world.versus && i !== padRoles().p1, // versus: only player 1's own pad steers player 1
  screenToWorld: (sx, sy) => view?.screenToWorld(sx, sy) ?? null,
  onFirstInput: unlockAudio,
  onModeChange: (m) => {
    document.body.dataset.mode = m;
    if (m !== 'mouse' && document.body.dataset.game !== 'menu') hud.say(HINTS[m], 4);
  },
});
input.bindReelButton(document.getElementById('reel-in'), 1);
input.bindReelButton(document.getElementById('reel-out'), -1);
const input2 = createPlayer2Input(); // versus only: a gamepad (see padRoles), or WASD + Q/E
// Versus pad owners, settled when a match's world first asks: player 1 keeps a pad only if they were on one.
let rolesFor = null;
let p1OnPad = false;
function padRoles() {
  if (!world.versus) return { p1: null, p2: null };
  if (rolesFor !== world.versus) {
    rolesFor = world.versus;
    p1OnPad = input.state.mode === 'pad';
  }
  const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter((p) => p && p.connected).map((p) => p.index) : [];
  return versusPadRoles(pads, p1OnPad);
}
const grabBtn = document.getElementById('grab-btn');
input.bindGrabButton(grabBtn); // GRAB HOOK
/** The touch Grab button names what a tap will do now, and lights up when salvage is in reach. */
function updateGrabBtn() {
  const g = world.grab;
  if (!g || !grabBtn) return;
  const label = g.held ? 'Throw' : g.free ? 'Recall' : 'Grab';
  if (grabBtn.textContent !== label) grabBtn.textContent = label;
  grabBtn.classList.toggle('ready', !!g.target);
}
if (touchFirst) document.body.dataset.mode = 'touch';

const coach = createCoach(app);
createMute(document.getElementById('mute-btn'));
help = createHelp(app, document.getElementById('help-btn'), { getMode: () => input.state.mode, onToggle: () => input.release() });
if (TUNE) {
  tuneBtn.hidden = false;
  createTunePanel(app, tuneBtn, { getWorld: () => world, apply: (k, v) => applyParam(world, k, v) });
}

// Leaving the window mid-run (alt-tab, a notification) pauses instead of letting enemies hit a tug nobody is flying.
function pauseIfRunning() {
  const { game, screen } = document.body.dataset;
  if ((game === 'run' || game === 'versus') && screen !== 'over' && !help.isOpen) help.open();
}
window.addEventListener('blur', pauseIfRunning);
document.addEventListener('visibilitychange', () => document.hidden && pauseIfRunning());

// Run mode (src/ui/run-ui.js): start screen, waves, upgrade cards, game over.
runUi = createRunUi(app, {
  help,
  getWorld: () => world,
  setWorld: (w) => {
    world = w;
    killCam.cancel();
    held = [];
    Object.assign(fx, createFx()); // no sparks, rings or shake from the old world
  },
  sandboxWorld,
  hud,
  controlsHint,
});

function savedView() {
  const q = new URLSearchParams(location.search).get('view');
  if (q === '2d' || q === '3d') return q;
  try {
    return localStorage.getItem(VIEW_KEY) === '2d' ? '2d' : '3d';
  } catch {
    return '3d';
  }
}

async function setView(kind, remember) {
  view?.dispose();
  view = null;
  if (kind === '3d') {
    try {
      const { createThreeView } = await import('./view/three-view.js');
      view = createThreeView(stage);
    } catch (err) {
      console.warn('3D view failed, using 2D:', err);
      hud.say('3D could not start on this device, so the game is showing 2D.', 5);
      kind = '2d';
    }
  }
  if (!view) view = createCanvasView(stage);
  document.body.dataset.view = kind;
  viewBtn.textContent = kind === '3d' ? '2D' : '3D';
  viewBtn.setAttribute('aria-label', kind === '3d' ? 'Switch to 2D view' : 'Switch to 3D view');
  if (remember) {
    try {
      localStorage.setItem(VIEW_KEY, kind);
    } catch {
      /* not saved */
    }
  }
}
viewBtn.addEventListener('click', () => setView(view?.name === '3d' ? '2d' : '3d', true));
window.addEventListener('resize', () => view?.resize());

// Fixed-step loop: the simulation runs at world.p.hz no matter the frame rate.
let acc = 0;
let last = performance.now();
const perf = { frames: 0, time: 0 };
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  // Kill cam: slow motion feeds the fixed-step sim less time; it waits out any hitstop first.
  const cine = help.isOpen ? killCam.update(0, true) : killCam.update(dt, world.hitstop > 0);
  if (!help.isOpen) acc += dt * cine.scale * (world.replaySpeed || 1); // paused while How to play is open
  const tick = 1 / world.p.hz;
  // A replay of a won run that kept going: hurry past the wait on the results screen.
  const skip = !help.isOpen && world.run?.phase === 'over' && !!world.replay?.continuing;
  if (skip) acc = SKIP_TICKS * tick;
  let n = 0;
  const cap = skip ? SKIP_TICKS + 1 : 8 * (world.replaySpeed || 1); // a fast-forwarded replay needs more ticks per frame
  while (acc >= tick && n < cap) {
    // Live input is snapped to the replay grid, so a recording holds exactly what the sim was given.
    const live = quantize(input.read(world.ship, world.p.offsetMax));
    const rp = world.replay; // watching a recorded run: its inputs and picks drive the world
    if (rp) for (const a of rp.due()) applyAction(world, a);
    const in1 = rp ? rp.next() || IDLE : live;
    if (world.versus) stepVersus(world, in1, input2.read(world.p.offsetMax, padRoles().p2), tick);
    else {
      world.rec?.input(in1);
      step(world, in1, tick);
      world.ghost?.step(); // the best run today, on its own clock
    }
    acc -= tick;
    n++;
    if (skip && world.run.phase !== 'over') acc = 0; // kept going: back to normal speed
  }
  if (n >= cap) acc = 0;
  const fin = world.run || world.versus ? finisher(world.events, waveDone(world)) : null;
  if (fin) killCam.trigger(fin.x, fin.y);
  for (const e of world.events) {
    fxEvent(fx, e);
    hud.onEvent(e);
    playEvent(e);
    music.onEvent(e);
    // The cards and the results screen wait until the kill cam has had its moment.
    if (killCam.active && (e.type === 'cleared' || e.type === 'over')) held.push(e);
    else runUi.onEvent(e); // run mode
  }
  watchReached(world, world.events);
  world.events.length = 0;
  if (held.length && !killCam.active) {
    for (const e of held) runUi.onEvent(e);
    held = [];
  }
  fxUpdate(fx, world, dt * cine.scale); // sparks and debris slow down too...
  fx.trauma = Math.max(0, fx.trauma - dt * (1 - cine.scale) * 1.6); // ...but shake keeps its real-time decay
  fx.calm = calm;
  if (view) {
    view.render(world, fx, dt, calm ? { ...cine, k: 0 } : cine);
    const bars = cine.k.toFixed(2);
    if (bars !== lastBars) app.style.setProperty('--killcam', (lastBars = bars));
    hud.update(dt, view, input, world);
    coach.update(dt, world, input.state.mode);
    updateGrabBtn();
  }
  runUi.update(dt, view); // run mode
  music.update(dt, world, help.isOpen || runUi.menuOpen, isMuted());
  perf.frames++;
  perf.time += dt;
  if (!document.body.dataset.ready && view) document.body.dataset.ready = '1';
  requestAnimationFrame(frame);
}

// A read-only handle for the headless playtests in tools/.
window.__tugline = {
  get world() {
    return world;
  },
  get view() {
    return view?.name;
  },
  get mode() {
    return input.state.mode;
  },
  worldToScreen: (x, y) => view.worldToScreen(x, y),
  fps: () => (perf.time > 0 ? perf.frames / perf.time : 0),
};

await setView(savedView(), false);
document.getElementById('boot')?.remove();
requestAnimationFrame(frame);
