// The coach: one line at the top that says what to do next.
// In the sandbox it walks through swing → hit → reel → grab, one step at a time, each step
// ticking off when the player has actually done it (remembered, so it doesn't nag twice).
// In a run it shows the wave and how many enemies are left.

const KEY = 'tugline.coach.v1';
// The autopilot demo (demo.html) shares the player's browser profile on the desktop; it must not
// tick off the player's coach steps, so progress there lives only for the page.
const PERSIST = !/demo\.html$/.test(location.pathname);

const STEPS = [
  {
    id: 'swing',
    say: { mouse: 'Move the mouse in circles around your tug to swing the head', touch: 'Drag in circles to swing the head on the chain', pad: 'Circle the left stick to swing the head on the chain' },
    done: (w) => headSpeed(w) > 9,
  },
  {
    id: 'hit',
    say: { any: 'Swing the head into a yellow hulk. Faster hits do more damage' },
    done: (w) => w.stats.hits > 0,
  },
  {
    id: 'reel',
    say: { mouse: 'Hold left click while swinging to reel in. The head spins faster', touch: 'Hold Reel in while swinging. The head spins faster', pad: 'Hold RT while swinging to reel in. The head spins faster' },
    done: (w) => w.len < w.p.chainLength - 0.8,
  },
  {
    id: 'grab',
    say: { mouse: 'Fly near grey salvage and press Space to grab it, then swing it', touch: 'Fly near grey salvage and tap Grab, then swing it', pad: 'Fly near grey salvage and press A to grab it, then swing it' },
    done: (w) => (w.stats.grabs || 0) > 0,
  },
];

function headSpeed(w) {
  const h = 1 / (w.p.hz * w.p.substeps);
  return Math.hypot(w.head.x - w.head.px - (w.ship.x - w.ship.px), w.head.y - w.head.py - (w.ship.y - w.ship.py)) / h;
}

function load() {
  if (!PERSIST) return new Set();
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) || '[]'));
  } catch {
    return new Set();
  }
}

/** True once the player has ticked off every sandbox step (the start screen uses it to greet newcomers). */
export function coachFinished() {
  const done = load();
  return STEPS.every((st) => done.has(st.id));
}

export function createCoach(root) {
  const line = document.createElement('div');
  line.className = 'coach';
  line.setAttribute('role', 'status');
  root.appendChild(line);
  const done = load();
  let held = 0; // seconds the current step's condition has held
  let outro = done.size >= STEPS.length ? 0 : -1; // seconds left on the closing line; -1 = not shown yet

  function show(text) {
    if (line.textContent !== text) line.textContent = text;
    line.classList.toggle('show', !!text);
  }

  function update(dt, world, mode) {
    const game = document.body.dataset.game;
    if (game === 'run' && world.run) {
      const r = world.run;
      const left = (world.enemies || []).filter((e) => !e.dead).length;
      if (r.phase === 'fight' && left) show(`Wave ${r.wave}${r.endless ? '' : ` of ${r.waves}`}: ${left} ${left === 1 ? 'enemy' : 'enemies'} left${r.wave === 1 ? '. Grab a stunned one and throw it' : ''}`);
      else show('');
      return;
    }
    if (game === 'menu' || game === 'versus') return show('');
    const step = STEPS.find((s) => !done.has(s.id));
    if (!step) {
      if (outro < 0) outro = 6;
      if (outro > 0) {
        outro -= dt;
        return show('Nice. Press H any time for help, or open Menu and start a run to fight waves');
      }
      return show('');
    }
    held = step.done(world) ? held + dt : 0;
    if (held > 0.4) {
      done.add(step.id);
      held = 0;
      try {
        if (PERSIST) localStorage.setItem(KEY, JSON.stringify([...done]));
      } catch {
        /* not saved */
      }
    }
    show(step.say[mode] || step.say.any || step.say.mouse);
  }

  return { update };
}
