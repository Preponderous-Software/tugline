// Generated swing music. A soft pad at rest; a pulse, percussion and an arpeggio join as the head
// swings faster and hits chain; a dark layer joins for a boss. It plays through the same master
// gain as the impact sounds, so mute silences it, and it stays well under them: hits are the star.
import { getAudio } from './audio.js';
import { velocity } from './sim/world.js';

// ---- Pure part: game state -> intensity (no DOM, no audio; unit tested) ----

const SPEED_FULL = 14; // head speed (m/s) that counts as a full swing
const HEAT_DECAY = 0.35; // hit heat lost per second
const HEAT_MAX = 1.5;

/** Heat after a hit: bigger hits add more, and it saturates so a chain can't run away. */
export function addHeat(heat, dmg) {
  return Math.min(HEAT_MAX, heat + 0.25 + Math.min(1, (dmg || 0) / 40) * 0.5);
}

/** Heat after `dt` seconds with no new hit. */
export function coolHeat(heat, dt) {
  return Math.max(0, heat - HEAT_DECAY * dt);
}

/**
 * What the music should do now.
 * in: { speed (head m/s), heat (see addHeat), phase ('fight'|'pick'|'over'|null), boss (bool),
 *       calm (a menu, the cards, results or How to play is up) }
 * out: { energy 0..1, calm, layers: { pad, pulse, perc, arp, dark } each 0..1 }
 */
export function intensity({ speed = 0, heat = 0, phase = null, boss = false, calm = false } = {}) {
  const calmNow = !!calm || phase === 'pick' || phase === 'over';
  if (calmNow) return { energy: 0, calm: true, layers: { pad: 0.6, pulse: 0, perc: 0, arp: 0, dark: 0 } };
  const s = Math.min(1, Math.max(0, speed / SPEED_FULL));
  const energy = Math.min(1, 0.65 * s + 0.5 * Math.min(1, heat));
  const ramp = (lo, hi) => Math.min(1, Math.max(0, (energy - lo) / (hi - lo)));
  return {
    energy,
    calm: false,
    layers: {
      pad: 0.7 - 0.25 * energy,
      pulse: ramp(0.2, 0.5),
      perc: ramp(0.45, 0.75),
      arp: ramp(0.65, 0.95),
      dark: boss && phase === 'fight' ? 0.4 + 0.6 * energy : 0,
    },
  };
}

// ---- Audio part ----

const BUS_GAIN = 0.22; // under the 0.5 master: the loudest hit tone is several times this
const BPM = 92;
const STEP = 60 / BPM / 4; // a sixteenth, seconds
const LOOKAHEAD = 0.25; // seconds scheduled ahead
const TICK_MS = 60;
const HZ = (midi) => 440 * 2 ** ((midi - 69) / 12);
// D minor, a slow four-chord loop: roots in MIDI, one chord per bar.
const ROOTS = [38, 34, 41, 36]; // D, Bb, F, C (low)
const ARP = [0, 3, 7, 10, 12, 10, 7, 3]; // minor-seventh shape above the root
const MINOR = [0, 3, 7];

/** Small seeded LCG, so the patterns repeat exactly (same style as src/fx.js). */
export function createRng(seed = 7) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function createMusic() {
  let ctx = null;
  let master = null;
  let bus = null;
  const layer = {}; // name -> GainNode
  let padOscs = null;
  let noiseBuf = null;
  let timer = null;
  let nextStep = 0;
  let step = 0;
  let heat = 0;
  let speed = 0;
  let want = intensity();
  const rng = createRng(7);

  function build() {
    const a = getAudio();
    if (!a) return false;
    ({ ctx, master } = a);
    bus = ctx.createGain();
    bus.gain.value = BUS_GAIN;
    bus.connect(master);
    for (const n of ['pad', 'pulse', 'perc', 'arp', 'dark']) {
      layer[n] = ctx.createGain();
      layer[n].gain.value = 0;
      layer[n].connect(bus);
    }
    // Pad: four persistent oscillators through a slow lowpass. Detuned pairs give the drift.
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 700;
    lp.connect(layer.pad);
    padOscs = [];
    for (const [midi, det, type] of [[50, -6, 'sawtooth'], [50, 6, 'sawtooth'], [57, -4, 'triangle'], [62, 5, 'triangle']]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = HZ(midi);
      o.detune.value = det;
      const g = ctx.createGain();
      g.gain.value = type === 'sawtooth' ? 0.12 : 0.2;
      o.connect(g).connect(lp);
      o.start();
      padOscs.push(o);
    }
    // Dark layer: a low detuned drone pair, only audible when its layer gain rises.
    for (const det of [-9, 9]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = HZ(26);
      o.detune.value = det;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 220;
      const g = ctx.createGain();
      g.gain.value = 0.25;
      o.connect(f).connect(g).connect(layer.dark);
      o.start();
    }
    const len = Math.floor(ctx.sampleRate * 0.1);
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    const r = createRng(99);
    for (let i = 0; i < len; i++) d[i] = (r() * 2 - 1) * (1 - i / len) ** 2;
    return true;
  }

  function note(type, freq, t, dur, gain, dest) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  function tick(t, s) {
    const bar = Math.floor(s / 16) % ROOTS.length;
    const root = ROOTS[bar];
    const k = s % 16;
    const L = want.layers;
    if (L.pulse > 0.02 && k % 4 === 0) note('sine', HZ(root), t, STEP * 3.5, 0.8, layer.pulse); // bass on the beat
    if (L.pulse > 0.02 && k % 8 === 6) note('sine', HZ(root + 12), t, STEP * 1.5, 0.35, layer.pulse);
    if (L.perc > 0.02) {
      if (k % 4 === 2 || k === 15) {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        const f = ctx.createBiquadFilter();
        f.type = 'highpass';
        f.frequency.value = 5000;
        const g = ctx.createGain();
        g.gain.value = k === 15 ? 0.25 : 0.4;
        src.connect(f).connect(g).connect(layer.perc);
        src.start(t);
      }
      if (k === 4 || k === 12) note('triangle', 150, t, 0.1, 0.5, layer.perc); // soft rim
    }
    if (L.arp > 0.02 && k % 2 === 0 && rng() < 0.85) {
      const deg = ARP[(k / 2 + (bar % 2) * 3) % ARP.length];
      note('triangle', HZ(root + 24 + deg), t, STEP * 2.2, 0.35, layer.arp);
    }
  }

  function pump() {
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (nextStep < now) nextStep = now + 0.05; // fell behind (tab hidden): don't burst-catch-up
    while (nextStep < now + LOOKAHEAD) {
      tick(nextStep, step);
      nextStep += STEP;
      step++;
    }
  }

  const TC = { pad: 1.2, pulse: 0.5, perc: 0.5, arp: 0.5, dark: 2 }; // seconds: slow, so no clicks
  const set = {}; // last target sent per layer, so automation is only queued when it moves
  function setLayers() {
    const t = ctx.currentTime;
    for (const n of Object.keys(TC)) {
      const v = want.layers[n];
      if (set[n] !== undefined && Math.abs(set[n] - v) < 0.02) continue;
      layer[n].gain.cancelScheduledValues(t);
      layer[n].gain.setTargetAtTime(v, t, TC[n]);
      set[n] = v;
    }
  }

  return {
    /** Feed game events (call from the same loop as playEvent). */
    onEvent(e) {
      if (e.type === 'hit') heat = addHeat(heat, e.dmg);
      else if (e.type === 'break' || e.type === 'burst') heat = addHeat(heat, 40);
    },
    /** Each frame. `calm`: a menu, the cards, results or How to play is up. */
    update(dt, world, calm, muted) {
      heat = coolHeat(heat, dt);
      if (!ctx) {
        if (muted || !build()) return;
      }
      if (muted) {
        // Master is already 0; stop the scheduler too so mute costs nothing.
        if (timer) clearInterval(timer), (timer = null);
        return;
      }
      if (!timer) timer = setInterval(pump, TICK_MS);
      const h = world.head;
      if (h) {
        const v = velocity(h, 1 / (world.p.hz * world.p.substeps));
        speed = Math.hypot(v.x, v.y);
      } else speed = 0;
      want = intensity({
        speed,
        heat,
        phase: world.run?.phase ?? null,
        boss: !!world.enemies?.some((e) => e.type === 'boss' && !e.dead),
        calm,
      });
      setLayers();
    },
  };
}
