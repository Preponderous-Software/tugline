// Run-mode UI: the start screen, wave banners, the 1-of-3 upgrade cards, the game-over screen,
// off-screen enemy pointers and the local best-score table. Everything else stays contextual:
// HP is the ring around the tug (drawn by the views), the wave number is a brief banner.
//
// URL params (tests and sharing): ?seed=<text> overrides the daily seed; ?quick=1 shortens waves.
import { createRun, startRun, pickUpgrade, abandonRun, dailySeed, insertBest } from '../game/run.js';
import { createWorld } from '../sim/world.js';
import { ENEMY_TYPES } from '../sim/enemies.js';
import { coachFinished } from './coach.js';

const BEST_KEY = 'tugline.best.v1';
const QUICK_KEY = 'tugline.best.quick.v1'; // ?quick=1 test runs keep their own table
const ENDLESS_KEY = 'tugline.best.endless.v1';
const ENDLESS_QUICK_KEY = 'tugline.best.endless.quick.v1';
const ARM_MS = 600; // cards ignore taps for a moment so a held click doesn't pick by accident

function loadBest(key = BEST_KEY) {
  try {
    const t = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(t) ? t.filter((e) => e && typeof e.score === 'number') : [];
  } catch {
    return [];
  }
}
function saveBest(t, key = BEST_KEY) {
  try {
    localStorage.setItem(key, JSON.stringify(t));
  } catch {
    /* private mode: best scores just won't persist */
  }
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fmt = (n) => Math.round(n).toLocaleString('en-US');

function mixText(mix) {
  return Object.entries(mix)
    .map(([k, n]) => `${n} ${ENEMY_TYPES[k].name.toLowerCase()}${n > 1 && k !== 'boss' ? 's' : ''}`)
    .join(' · ');
}

/** Small diagram per upgrade: tug, chain and head, drawn to show what changes. */
function icon(id) {
  const tug = '<rect x="8" y="22" width="22" height="16" rx="3" fill="#4a4f55" stroke="#ffa040" stroke-width="1.5"/>';
  const chain = (x2, y2, extra = '') => `<line x1="30" y1="30" x2="${x2}" y2="${y2}" stroke="#b8bec6" stroke-width="2.5" stroke-dasharray="4 3" ${extra}/>`;
  const head = (cx, cy, r, fill = '#7a7068') => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="#ffa040" stroke-width="1.5"/>`;
  const parts = {
    longline: tug + chain(104, 30) + head(108, 30, 7) + '<path d="M40 48 H100" stroke="#7fd8ff" stroke-width="2" marker-end="url(#a)"/>',
    wrecker: tug + chain(78, 30) + head(92, 30, 15, '#5a524a'),
    bungee: tug + '<polyline points="30,30 40,22 50,38 60,22 70,38 80,30" fill="none" stroke="#b8bec6" stroke-width="2.5"/>' + head(90, 30, 8),
    hauler: tug + '<path d="M8 26 L-6 30 L8 34 Z" fill="#7fd8ff" transform="translate(4 0)"/><path d="M8 24 L-12 30 L8 36" fill="none" stroke="#7fd8ff" stroke-width="2" transform="translate(2 0)"/>' + chain(80, 30) + head(88, 30, 8),
    deflector: tug + chain(78, 30) + head(86, 30, 8) + '<path d="M98 14 A20 20 0 0 1 98 46" fill="none" stroke="#7fd8ff" stroke-width="3"/>',
    magnet: tug + chain(78, 30) + head(86, 30, 8) + '<path d="M100 18 A16 16 0 0 1 100 42 M106 12 A24 24 0 0 1 106 48" fill="none" stroke="#7fd8ff" stroke-width="2"/><circle cx="114" cy="30" r="4" fill="#e0503a"/>',
    twin: tug + chain(84, 18) + head(90, 16, 8) + chain(70, 44) + head(75, 46, 5),
    winch: tug + chain(64, 30) + head(72, 30, 8) + '<path d="M100 22 H84 M100 38 H84" stroke="#7fd8ff" stroke-width="2.5" marker-end="url(#a)"/>',
    bouncy: tug + chain(70, 30) + head(78, 30, 8) + '<rect x="96" y="12" width="8" height="36" fill="#e0503a"/><path d="M88 22 L94 14 M88 38 L94 46" stroke="#7fd8ff" stroke-width="2.5"/>',
    overhaul: tug + '<path d="M70 18 V42 M58 30 H82" stroke="#7fd8ff" stroke-width="7"/>',
    ram: '<path d="M8 22 H30 L40 30 L30 38 H8 Z" fill="#4a4f55" stroke="#ffa040" stroke-width="2"/><path d="M30 22 L44 30 L30 38" fill="#ffa040"/>' + '<line x1="20" y1="30" x2="70" y2="40" stroke="#b8bec6" stroke-width="2.5" stroke-dasharray="4 3"/>' + head(76, 42, 8),
  };
  return `<svg viewBox="-12 0 136 60" aria-hidden="true"><defs><marker id="a" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 L6 3 L0 6 Z" fill="#7fd8ff"/></marker></defs>${parts[id] || tug}</svg>`;
}

export function createRunUi(root, { getWorld, setWorld, sandboxWorld, hud, controlsHint }) {
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = new URL('./run-ui.css', import.meta.url).href;
  document.head.appendChild(css);

  const params = new URLSearchParams(location.search);
  const quick = params.get('quick') === '1';
  const seedParam = params.get('seed');
  const seed = () => seedParam || dailySeed();

  const el = (tag, cls, html = '') => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    n.innerHTML = html;
    return n;
  };

  // Start screen.
  const start = el(
    'section',
    'run-screen run-start',
    `<h1>Tugline</h1>
     <p class="tag">Salvage tug, heavy head, long chain. Momentum is the weapon.</p>
     <div class="run-actions">
       <button type="button" id="start-run" class="big primary"><span class="k">1</span><b>Start run</b><small class="seed"></small></button>
       <button type="button" id="start-endless" class="big"><span class="k">2</span><b>Endless</b><small class="endless-best"></small></button>
       <button type="button" id="start-sandbox" class="big"><span class="k">3</span><b>Sandbox</b><small>Practice hulks and a sparring post</small></button>
     </div>
     <p class="best-line"></p>
     <p class="help-line"></p>`,
  );
  // Wave banner.
  const banner = el('div', 'run-banner', '<b></b><small></small>');
  banner.setAttribute('role', 'status');
  // Upgrade cards.
  const cards = el('section', 'run-cards', '<h2></h2><div class="row"></div>');
  cards.setAttribute('aria-label', 'Pick an upgrade');
  // Game over.
  const over = el('section', 'run-screen run-over');
  // Off-screen enemy pointers.
  const pointers = el('div', 'run-pointers');
  for (const n of [pointers, banner, cards, over, start]) root.appendChild(n);
  // Corner chip: back to the menu (sandbox) or end the run.
  const chip = el('button', 'chip', 'Menu');
  chip.type = 'button';
  chip.id = 'menu-btn';
  root.querySelector('.corner')?.prepend(chip);

  let bannerT = 0;
  let cardsAt = 0;
  let overTimer = 0;
  let pendingCards = 0;
  let hinted = false; // the controls toast shows on the first run of a visit
  let lastResult = null;
  let focusIdx = -1;
  const padPrev = [];

  const setGame = (g) => (document.body.dataset.game = g);
  const visible = (n) => !n.hidden;
  start.hidden = false;
  cards.hidden = true;
  over.hidden = true;
  setGame('menu');

  function refreshStart() {
    const best = loadBest();
    start.querySelector('.seed').textContent = `Daily belt · ${seed()}`;
    start.querySelector('.best-line').textContent = best.length ? `Best: ${fmt(best[0].score)}` : '';
    const far = loadBest(ENDLESS_KEY);
    start.querySelector('.endless-best').textContent = far.length ? `Best: ${fmt(far[0].score)} · wave ${far[0].wave}` : 'Survive as many waves as you can';
    // First time here: point at the sandbox, where the coach teaches the controls.
    const sb = start.querySelector('#start-sandbox');
    const fresh = !coachFinished();
    sb.classList.toggle('new', fresh);
    sb.querySelector('small').textContent = fresh ? 'New? Start here: learn to swing, hit, reel and grab' : 'Practice hulks and a sparring post';
    start.querySelector('.help-line').textContent = document.body.dataset.mode === 'touch' ? 'Tap ? for how to play' : 'Press H or ? any time for how to play';
  }
  refreshStart();

  function showBanner(title, sub, seconds = 2.2) {
    banner.querySelector('b').textContent = title;
    banner.querySelector('small').textContent = sub || '';
    banner.classList.add('show');
    bannerT = seconds;
  }

  function beginRun(endless = false) {
    const w = createWorld();
    startRun(w, createRun(seed(), { quick, endless }));
    setWorld(w);
    start.hidden = over.hidden = cards.hidden = true;
    lastResult = null;
    setGame('run');
    chip.textContent = 'End run';
    if (!hinted && controlsHint) hud.say(controlsHint(), 5); // the sandbox has the coach instead
    hinted = true;
    // The 'wave' event for wave 1 was emitted inside startRun and is still in w.events.
  }
  function toSandbox() {
    setWorld(sandboxWorld());
    start.hidden = over.hidden = cards.hidden = true;
    banner.classList.remove('show');
    setGame('sandbox');
    chip.textContent = 'Menu';
    hud.say('Sandbox: swing at the hulks and the sparring post.', 2.5);
  }
  function toMenu() {
    setWorld(sandboxWorld());
    cards.hidden = over.hidden = true;
    banner.classList.remove('show');
    refreshStart();
    start.hidden = false;
    setGame('menu');
  }

  function showCards() {
    const run = getWorld().run;
    if (!run?.offers) return;
    cards.querySelector('h2').innerHTML = `Wave ${run.wave} clear · <span>${fmt(getWorld().score)}</span> · pick an upgrade`;
    cards.querySelector('.row').innerHTML = run.offers
      .map(
        (u, i) => `<button type="button" class="card" data-i="${i}" data-id="${u.id}"><span class="k">${i + 1}</span>${icon(u.id)}<b>${esc(u.name)}</b><small>${esc(u.blurb)}</small>${run.counts[u.id] && u.max > 1 ? `<em>Owned ×${run.counts[u.id]}</em>` : ''}</button>`,
      )
      .join('');
    cards.hidden = false;
    cards.classList.remove('armed');
    cardsAt = performance.now();
    focusIdx = -1;
    setTimeout(() => cards.classList.add('armed'), ARM_MS);
  }
  function pick(i) {
    if (cards.hidden || performance.now() - cardsAt < ARM_MS) return;
    const up = pickUpgrade(getWorld(), i);
    if (!up) return;
    cards.hidden = true;
    hud.say(`${up.name}: ${up.blurb}`, 3);
  }

  function showOver() {
    const w = getWorld();
    const run = w.run;
    const entry = { score: run.score, seed: run.seed, wave: run.wave, won: run.result === 'victory', at: new Date().toISOString() };
    const key = run.endless ? (run.quick ? ENDLESS_QUICK_KEY : ENDLESS_KEY) : run.quick ? QUICK_KEY : BEST_KEY;
    const { table, rank } = insertBest(loadBest(key), entry, 10);
    saveBest(table, key);
    const top = table.slice(0, 5);
    over.innerHTML = `<h1>${run.result === 'victory' ? 'Belt cleared' : 'Tug lost'}</h1>
      <p class="tag">${run.result === 'victory' ? 'The Breaker is scrap.' : run.endless ? `Endless · reached wave ${run.wave}` : `Wave ${run.wave} of ${run.waves}`} · ${esc(run.seed)}</p>
      <p class="score">${fmt(run.score)}</p>
      <p class="best-line">${rank === 0 ? 'New best!' : `Best: ${fmt(table[0].score)}`}</p>
      <ol class="table">${top.map((e) => `<li class="${e === entry ? 'me' : ''}"><span>${fmt(e.score)}</span><small>${e.won ? 'cleared' : 'wave ' + e.wave} · ${esc(e.seed)}</small></li>`).join('')}</ol>
      <div class="run-actions">
        <button type="button" id="again" class="big primary"><span class="k">1</span><b>Run again</b></button>
        <button type="button" id="over-sandbox" class="big"><span class="k">2</span><b>Sandbox</b></button>
      </div>`;
    over.dataset.endless = run.endless ? '1' : '';
    over.hidden = false;
    banner.classList.remove('show');
    bannerT = 0;
    chip.classList.remove('confirm');
    chip.textContent = 'Menu';
  }

  // Direct input on the screens.
  const again = () => beginRun(!!over.dataset.endless);
  start.querySelector('#start-run').addEventListener('click', () => beginRun());
  start.querySelector('#start-endless').addEventListener('click', () => beginRun(true));
  start.querySelector('#start-sandbox').addEventListener('click', toSandbox);
  over.addEventListener('click', (e) => {
    if (e.target.closest('#again')) again();
    else if (e.target.closest('#over-sandbox')) toSandbox();
  });
  cards.addEventListener('click', (e) => {
    const c = e.target.closest('.card');
    if (c) pick(+c.dataset.i);
  });
  // Ending a run throws away the score, so it takes a second click within a few seconds.
  let confirmUntil = 0;
  chip.addEventListener('click', () => {
    const run = getWorld().run;
    if (!run || run.phase === 'over') return toMenu();
    if (performance.now() < confirmUntil) {
      confirmUntil = 0;
      chip.classList.remove('confirm');
      return abandonRun(getWorld());
    }
    confirmUntil = performance.now() + 3000;
    chip.textContent = document.body.dataset.mode === 'touch' ? 'End run? Tap again' : 'End run? Click again';
    chip.classList.add('confirm');
    setTimeout(() => {
      if (performance.now() < confirmUntil || !chip.classList.contains('confirm')) return;
      chip.classList.remove('confirm');
      if (getWorld().run?.phase !== 'over' && document.body.dataset.game === 'run') chip.textContent = 'End run';
    }, 3050);
  });
  // Keep taps on the overlays from reaching the stage's steering.
  for (const n of [start, cards, over]) for (const t of ['pointerdown', 'wheel']) n.addEventListener(t, (e) => e.stopPropagation());

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    const n = { 1: 0, 2: 1, 3: 2 }[e.key];
    if (n === undefined) return;
    if (!cards.hidden) pick(n);
    else if (!start.hidden) [() => beginRun(), () => beginRun(true), toSandbox][n]();
    else if (!over.hidden) [again, toSandbox][n]?.();
  });

  function activeButtons() {
    for (const s of [cards, over, start]) if (visible(s)) return [...s.querySelectorAll('button')];
    return [];
  }
  /** Gamepad: d-pad or stick moves between buttons, A presses. */
  function pollPad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const p = [...pads].find((g) => g && g.connected);
    if (!p) return;
    const now = {
      a: !!p.buttons[0]?.pressed,
      prev: !!(p.buttons[14]?.pressed || p.buttons[12]?.pressed) || (p.axes[0] || 0) < -0.6,
      next: !!(p.buttons[15]?.pressed || p.buttons[13]?.pressed) || (p.axes[0] || 0) > 0.6,
    };
    const edge = (k) => now[k] && !padPrev[k];
    const btns = activeButtons();
    if (btns.length) {
      if (edge('prev') || edge('next')) {
        focusIdx = focusIdx < 0 ? 0 : (focusIdx + (edge('next') ? 1 : -1) + btns.length) % btns.length;
        btns[focusIdx].focus();
      }
      if (edge('a')) {
        const b = focusIdx >= 0 ? btns[focusIdx] : btns[0];
        if (b.classList.contains('card')) pick(+b.dataset.i);
        else b.click();
        focusIdx = -1;
      }
    }
    Object.assign(padPrev, now);
  }

  function onEvent(e) {
    switch (e.type) {
      case 'wave':
        showBanner(e.boss ? 'Boss wave' : e.of ? `Wave ${e.n} of ${e.of}` : `Wave ${e.n}`, mixText(e.mix), 2.4);
        break;
      case 'cleared':
        showBanner(`Wave ${e.n} clear`, `Score ${fmt(e.score)}`, 1.2);
        pendingCards = 0.9;
        break;
      case 'rage':
        showBanner('The Breaker calls for help', 'Skiffs and a mine incoming', 2);
        break;
      case 'over':
        lastResult = e;
        cards.hidden = true;
        showBanner(e.won ? 'Belt cleared' : 'Tug lost', `Score ${fmt(e.score)}`, 1.4);
        overTimer = 1.4;
        break;
    }
  }

  const ptrPool = [];
  function updatePointers(view) {
    const w = getWorld();
    const list = (w.enemies || []).filter((e) => !e.dead);
    const W = window.innerWidth;
    const H = window.innerHeight;
    const m = 28;
    let used = 0;
    for (const e of list) {
      const p = view.worldToScreen(e.x, e.y);
      if (p.sx > m && p.sx < W - m && p.sy > m && p.sy < H - m) continue;
      let el2 = ptrPool[used];
      if (!el2) {
        el2 = el('div', 'ptr');
        pointers.appendChild(el2);
        ptrPool.push(el2);
      }
      used++;
      const cx = W / 2;
      const cy = H / 2;
      const dx = p.sx - cx;
      const dy = p.sy - cy;
      const k = Math.min((W / 2 - m) / Math.abs(dx || 1e-6), (H / 2 - m) / Math.abs(dy || 1e-6));
      el2.style.transform = `translate(${cx + dx * k}px, ${cy + dy * k}px) rotate(${Math.atan2(dy, dx)}rad)`;
      el2.dataset.type = e.type;
      el2.style.display = 'block';
    }
    for (let i = used; i < ptrPool.length; i++) ptrPool[i].style.display = 'none';
  }

  function update(dt, view) {
    if (bannerT > 0) {
      bannerT -= dt;
      if (bannerT <= 0) banner.classList.remove('show');
    }
    if (pendingCards > 0) {
      pendingCards -= dt;
      if (pendingCards <= 0) showCards();
    }
    if (overTimer > 0) {
      overTimer -= dt;
      if (overTimer <= 0 && lastResult) showOver();
    }
    if (view && document.body.dataset.game === 'run') updatePointers(view);
    else if (ptrPool.length) for (const p of ptrPool) p.style.display = 'none';
    pollPad();
  }

  return { onEvent, update, beginRun, toSandbox, toMenu };
}
