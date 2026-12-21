// Synthesised impact sounds. Pitch and weight follow impact energy. Starts on the first input.
let ctx = null;
let master = null;

const VOLUME = 0.5;
const MUTE_KEY = 'tugline.muted.v1';
let muted = false;
try {
  muted = localStorage.getItem(MUTE_KEY) === '1';
} catch {
  /* no storage: sound starts on */
}

export const isMuted = () => muted;

export function setMuted(on) {
  muted = !!on;
  if (master) master.gain.value = muted ? 0 : VOLUME;
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    /* private mode: the choice lasts for this visit */
  }
}

// Clanks arrive in bunches; beyond a few at once they only add noise. Other sounds are never limited.
const CLANK_MAX = 3;
const CLANK_WINDOW = 0.1; // seconds
const clanks = [];

/** Whether a clank starting at `now` may play, given those already started (kept in `recent`). */
export function allowClank(recent, now) {
  while (recent.length && now - recent[0] >= CLANK_WINDOW) recent.shift();
  if (recent.length >= CLANK_MAX) return false;
  recent.push(now);
  return true;
}

/** The shared context and master gain (null until unlocked), so other layers honour the same mute. */
export const getAudio = () => (ctx && master ? { ctx, master } : null);

/** Browsers leave a context suspended (iOS: 'interrupted') after a call, a screen lock or a refused start. */
function resume() {
  if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume()?.catch(() => {});
}

export function unlockAudio() {
  if (ctx) return resume();
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : VOLUME;
  master.connect(ctx.destination);
  // The caller unlocks only once, so keep trying from here. A touch counts as a user
  // gesture on release rather than on press, hence pointerup and touchend.
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown']) {
    window.addEventListener(type, resume, { capture: true, passive: true });
  }
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && resume());
}

function noiseBurst(dur, gain, freq) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(f).connect(g).connect(master);
  src.start();
}

function tone(type, f0, f1, dur, gain, delay = 0) {
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export function playEvent(e) {
  if (!ctx || ctx.state !== 'running') return;
  switch (e.type) {
    case 'hit': {
      const k = Math.min(1, e.dmg / 40);
      tone('sine', 150 - 70 * k, 38, 0.18 + 0.25 * k, 0.5 + 0.5 * k);
      noiseBurst(0.08 + 0.15 * k, 0.25 + 0.4 * k, 1200 + 3000 * k);
      break;
    }
    case 'break':
      tone('sawtooth', 90, 30, 0.6, 0.35);
      noiseBurst(0.5, 0.6, 2500);
      break;
    case 'parry':
      tone('triangle', 1320, 1250, 0.35, 0.25);
      tone('triangle', 1760, 1700, 0.3, 0.18, 0.01);
      break;
    case 'hurt':
      tone('square', 220, 70, 0.25, 0.2);
      noiseBurst(0.15, 0.3, 900);
      break;
    case 'clank':
      if (allowClank(clanks, ctx.currentTime)) tone('triangle', 600 + e.vn * 20, 400, 0.08, 0.08);
      break;
    case 'grab':
    case 'latch':
      tone('square', 300, 520, 0.07, 0.12);
      if (e.enemy) tone('sawtooth', 140, 70, 0.14, 0.14); // a heavier catch for a live enemy
      break;
    case 'throw':
    case 'release':
      tone('triangle', 520, 260, 0.12, 0.12);
      break;
    case 'shot':
      // Turret muzzle: a short falling zap, quiet so a volley doesn't drown the hits.
      tone('square', 900, 260, 0.1, 0.08);
      noiseBurst(0.04, 0.1, 3000);
      break;
    case 'burst':
      tone('sawtooth', 120, 25, 0.7, 0.4);
      noiseBurst(0.6, 0.7, 3000);
      break;
  }
}
