// Run-mode UI: the start screen, wave banners, the 1-of-3 upgrade cards, the game-over screen,
// off-screen pointers (enemies, or the tugs in versus) and the local best-score table. Everything else stays contextual:
// HP is the ring around the tug (drawn by the views), the wave number is a brief banner.
//
// URL params (tests and sharing): ?seed=<text> overrides the daily seed; ?quick=1 shortens waves.
import { createRun, startRun, pickUpgrade, abandonRun, continueEndless, dailySeed, insertBest } from '../game/run.js';
import { createWorld } from '../sim/world.js';
import { installVersus } from '../sim/versus.js';
import { ENEMY_TYPES } from '../sim/enemies.js';
import { coachFinished } from './coach.js';
import { icon, createOwned } from './upgrades.js';
import { keepBelow } from './hud.js';

const BEST_KEY = 'tugline.best.v1';
const QUICK_KEY = 'tugline.best.quick.v1'; // ?quick=1 test runs keep their own table
const ENDLESS_KEY = 'tugline.best.endless.v1';
const ENDLESS_QUICK_KEY = 'tugline.best.endless.quick.v1';
const VERSUS_BANNER_S = 1.3;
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

export function createRunUi(root, { getWorld, setWorld, sandboxWorld, hud, controlsHint, help }) {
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
       <button type="button" id="start-versus" class="big"><span class="k">4</span><b>Versus</b><small>Two players, one screen. Best of 5</small></button>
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
  start.setAttribute('aria-label', 'Start');
  over.setAttribute('aria-label', 'Run results');
  // Versus: round score along the top, filled in from the world every frame.
  const score = el('div', 'vs-score', '<span class="p1"><i>P1</i><b></b></span><span class="mid"></span><span class="p2"><b></b><i>P2</i></span>');
  score.hidden = true;
  const owned = createOwned(root, { say: hud.say });
  // Off-screen enemy pointers.
  const pointers = el('div', 'run-pointers');
  for (const n of [pointers, score, banner, cards, over, start]) root.appendChild(n);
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
  let hintDue = false; // ...once the wave banner has left, so the two never stack
  let lastResult = null;
  let lastVersus = null; // the 'versusover' event waiting for its results screen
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

  // A result or card screen still waiting to appear belongs to the world being left.
  const dropPending = () => { overTimer = pendingCards = 0; hintDue = false; lastVersus = null; };

  function beginRun(endless = false) {
    dropPending();
    score.hidden = true;
    const w = createWorld();
    startRun(w, createRun(seed(), { quick, endless }));
    setWorld(w);
    start.hidden = over.hidden = cards.hidden = true;
    lastResult = null;
    setGame('run');
    chip.textContent = 'End run';
    hintDue = !hinted && !!controlsHint; // the sandbox has the coach instead
    // The 'wave' event for wave 1 was emitted inside startRun and is still in w.events.
  }
  function beginVersus() {
    dropPending();
    const w = createWorld();
    installVersus(w);
    setWorld(w);
    start.hidden = over.hidden = cards.hidden = true;
    lastResult = null;
    setGame('versus');
    score.hidden = false;
    chip.classList.remove('confirm');
    chip.textContent = 'Menu';
    hud.say('P1: ' + (document.body.dataset.mode === 'pad' ? 'left stick, RT / LT reel' : 'mouse or touch') + '. P2: second pad, or W A S D to fly and Q / E to reel.', 5);
    // The 'round' event for round 1 was emitted inside installVersus and is still in w.events.
  }
  /** After a victory: the same world carries on as an endless run (the won score is already saved). */
  function keepGoing() {
    if (!continueEndless(getWorld())) return;
    dropPending();
    over.hidden = cards.hidden = true;
    lastResult = null;
    document.activeElement?.blur(); // Space goes back to Grab
    confirmUntil = 0;
    chip.classList.remove('confirm');
    chip.textContent = 'End run';
    // The 'wave' event emitted by continueEndless brings up the banner.
  }
  function toSandbox() {
    dropPending();
    score.hidden = true;
    setWorld(sandboxWorld());
    start.hidden = over.hidden = cards.hidden = true;
    banner.classList.remove('show');
    setGame('sandbox');
    chip.textContent = 'Menu';
    hud.say('Sandbox: swing at the hulks and the sparring post.', 2.5);
  }
  function toMenu() {
    dropPending();
    score.hidden = true;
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
    banner.classList.remove('show'); // the cards carry the same "wave clear" line
    bannerT = 0;
    cards.hidden = false;
    cards.classList.remove('armed');
    cardsAt = performance.now();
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
    const won = run.result === 'victory';
    // In the order shown; each button's number key is its place here.
    const actions = [
      ...(won ? [{ id: 'keep-going', label: 'Keep going', note: 'Same tug and score, into Endless' }] : []),
      { id: 'again', label: 'Run again', note: run.continued ? 'A new run from wave 1' : '' },
      { id: 'over-sandbox', label: 'Sandbox' },
    ];
    over.innerHTML = `<h1>${run.result === 'victory' ? 'Belt cleared' : 'Tug lost'}</h1>
      <p class="tag">${run.result === 'victory' ? 'The Breaker is scrap.' : run.endless ? `Endless · reached wave ${run.wave}` : `Wave ${run.wave} of ${run.waves}`} · ${esc(run.seed)}</p>
      <p class="score">${fmt(run.score)}</p>
      <p class="best-line">${rank === 0 ? 'New best!' : `Best: ${fmt(table[0].score)}`}</p>
      <ol class="table">${top.map((e) => `<li class="${e === entry ? 'me' : ''}"><span>${fmt(e.score)}</span><small>${e.won ? 'cleared' : 'wave ' + e.wave} · ${esc(e.seed)}</small></li>`).join('')}</ol>
      <div class="run-actions">${actions.map((a, i) => `<button type="button" id="${a.id}" class="big${i ? '' : ' primary'}"><span class="k">${i + 1}</span><b>${a.label}</b>${a.note ? `<small>${a.note}</small>` : ''}</button>`).join('')}</div>`;
    // A continued run began as a normal one, so Run again goes back to a normal run.
    over.dataset.endless = run.endless && !run.continued ? '1' : '';
    over.hidden = false;
    banner.classList.remove('show');
    bannerT = 0;
    chip.classList.remove('confirm');
    chip.textContent = 'Menu';
  }

  function showVersusOver() {
    const w = getWorld();
    const v = w.versus;
    const e = lastVersus;
    if (!v || !e) return;
    over.innerHTML = `<h1>Player ${e.winner} wins</h1>
      <p class="tag">Best of ${v.rounds} · ${e.wins[0]} to ${e.wins[1]}</p>
      <p class="score vs-final"><span class="p1">${e.wins[0]}</span> : <span class="p2">${e.wins[1]}</span></p>
      <div class="run-actions">
        <button type="button" id="rematch" class="big primary"><span class="k">1</span><b>Rematch</b></button>
        <button type="button" id="over-menu" class="big"><span class="k">2</span><b>Menu</b></button>
      </div>`;
    over.dataset.endless = '';
    over.hidden = false;
    banner.classList.remove('show');
    bannerT = 0;
  }

  // Direct input on the screens.
  const again = () => beginRun(!!over.dataset.endless);
  start.querySelector('#start-run').addEventListener('click', () => beginRun());
  start.querySelector('#start-endless').addEventListener('click', () => beginRun(true));
  start.querySelector('#start-sandbox').addEventListener('click', toSandbox);
  start.querySelector('#start-versus').addEventListener('click', beginVersus);
  over.addEventListener('click', (e) => {
    if (e.target.closest('#rematch')) beginVersus();
    else if (e.target.closest('#over-menu')) toMenu();
    else if (e.target.closest('#keep-going')) keepGoing();
    else if (e.target.closest('#again')) again();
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
    chip.textContent = { touch: 'End run? Tap again', pad: 'End run? Press Back again' }[document.body.dataset.mode] || 'End run? Click again';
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
    if (help?.isOpen || e.ctrlKey || e.metaKey || e.altKey) return;
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (step && !(e.target instanceof HTMLInputElement)) {
      if (activeButtons().length) {
        e.preventDefault();
        moveFocus(step);
      }
      return;
    }
    if (e.repeat) return;
    const n = { 1: 0, 2: 1, 3: 2, 4: 3 }[e.key];
    if (n === undefined) return;
    if (!cards.hidden) pick(n);
    else if (!start.hidden) [() => beginRun(), () => beginRun(true), toSandbox, beginVersus][n]();
    else if (!over.hidden) over.querySelectorAll('.run-actions button')[n]?.click();
  });

  function activeButtons() {
    for (const s of [cards, over, start]) if (visible(s)) return [...s.querySelectorAll('button')];
    return [];
  }
  function moveFocus(step) {
    const btns = activeButtons();
    const i = btns.indexOf(document.activeElement);
    btns[i < 0 ? 0 : (i + step + btns.length) % btns.length]?.focus();
  }
  /**
   * Gamepad: d-pad or stick moves between buttons, A presses. Start opens and closes How to play,
   * Back is the corner Menu / End run chip.
   */
  function pollPad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const p = [...pads].find((g) => g && g.connected);
    if (!p) return;
    const x = p.axes[0] || 0;
    const y = p.axes[1] || 0;
    const down = (i) => !!p.buttons[i]?.pressed;
    const now = {
      a: down(0),
      b: down(1),
      back: down(8),
      start: down(9),
      prev: down(14) || down(12) || x < -0.6 || y < -0.6,
      next: down(15) || down(13) || x > 0.6 || y > 0.6,
    };
    const edge = (k) => now[k] && !padPrev[k];
    // With the Tune panel open the d-pad and A/B belong to it (Start and Back still work).
    if (document.body.dataset.tune === 'open' && document.body.dataset.game !== 'run' && !help?.isOpen && !edge('start')) {
      if (edge('back') && document.body.dataset.game !== 'menu') chip.click();
      Object.assign(padPrev, now);
      return;
    }
    if (edge('start')) help?.toggle();
    else if (help?.isOpen) {
      if (edge('a') || edge('b')) help.close();
      else if (now.prev || now.next) help.scroll(now.next ? 12 : -12);
    } else {
      if (edge('back') && document.body.dataset.game !== 'menu') chip.click();
      const btns = activeButtons();
      if (btns.length) {
        if (edge('prev')) moveFocus(-1);
        if (edge('next')) moveFocus(1);
        if (edge('a')) {
          const b = btns.find((n) => n === document.activeElement);
          // A is also Grab: on the cards the first press only highlights, so nothing is picked by accident.
          if (!b && btns[0].classList.contains('card')) btns[0].focus();
          else if ((b || btns[0]).classList.contains('card')) pick(+b.dataset.i);
          else (b || btns[0]).click();
        }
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
      case 'round': {
        const [a, b] = e.wins;
        showBanner(`Round ${e.n}`, a || b ? `${a} : ${b} · first to ${e.need}` : `First to ${e.need}`, VERSUS_BANNER_S);
        break;
      }
      case 'roundend':
        showBanner(e.winner ? `Player ${e.winner} takes the round` : 'Both tugs lost', e.winner ? `${e.wins[0]} : ${e.wins[1]}` : 'Round replayed', 2);
        break;
      case 'versusover':
        lastVersus = e;
        overTimer = 1.6;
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

  const dots = (n, need) => Array.from({ length: need }, (_, i) => (i < n ? '●' : '○')).join(' ');
  /** The round score along the top, and a tint on the tug that is down. */
  function updateScore(v) {
    if (!v) return;
    score.querySelector('.p1 b').textContent = dots(v.wins[0], v.need);
    score.querySelector('.p2 b').textContent = dots(v.wins[1], v.need);
    score.querySelector('.mid').textContent = `Round ${Math.min(v.round, v.rounds)}`;
  }

  // What the edge arrows point at: live enemies in a run, both tugs in versus (the camera
  // frames them both, but past its widest zoom they drift off the edges).
  function pointerTargets(w, game) {
    if (game === 'run') return (w.enemies || []).filter((e) => !e.dead);
    if (game === 'versus' && w.versus) return [{ x: w.ship.x, y: w.ship.y, type: 'p1' }, { x: w.versus.p2.x, y: w.versus.p2.y, type: 'p2' }];
    return [];
  }

  const ptrPool = [];
  function updatePointers(view, list) {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const m = 28;
    let used = 0;
    // HUD pieces along the top that a pointer must not hide under, highest first.
    const boxOf = (sel) => document.querySelector(sel)?.getBoundingClientRect();
    const hudBoxes = ['.corner', '.vs-score:not([hidden])', '.coach.show', '.owned:not([hidden])', '.toast.show:not(.low)']
      .map(boxOf)
      .filter((r) => r?.height)
      .sort((a, b) => a.top - b.top);
    const strip = boxOf('.owned:not([hidden])');
    let underStrip = false;
    for (const e of list) {
      const p = view.worldToScreen(e.x, e.y);
      if (strip && p.sx > strip.left - 16 && p.sx < strip.right + 16 && p.sy > strip.top - 16 && p.sy < strip.bottom + 16) underStrip = true;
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
      const x = cx + dx * k;
      let y = cy + dy * k;
      for (const r of hudBoxes) if (x > r.left - 14 && x < r.right + 14 && y > r.top - 14 && y < r.bottom + 14) y = r.bottom + 14;
      el2.style.transform = `translate(${x}px, ${y}px) rotate(${Math.atan2(dy, dx)}rad)`;
      el2.dataset.type = e.type;
      el2.style.display = 'block';
    }
    for (let i = used; i < ptrPool.length; i++) ptrPool[i].style.display = 'none';
    document.querySelector('.owned')?.classList.toggle('see-through', underStrip); // an enemy behind the strip shows through it
  }

  function update(dt, view) {
    if (bannerT > 0) {
      keepBelow(banner, ['.coach.show', '.owned:not([hidden])', '.toast.show:not(.low)'], banner.firstChild);
      bannerT -= dt;
      if (bannerT <= 0) banner.classList.remove('show');
    } else if (hintDue) {
      hintDue = false;
      hinted = true;
      hud.say(controlsHint(), 5);
    }
    if (pendingCards > 0) {
      pendingCards -= dt;
      if (pendingCards <= 0) showCards();
    }
    if (overTimer > 0) {
      overTimer -= dt;
      if (overTimer <= 0 && lastVersus) showVersusOver();
      else if (overTimer <= 0 && lastResult) showOver();
    }
    if (!score.hidden) updateScore(getWorld().versus);
    const targets = view ? pointerTargets(getWorld(), document.body.dataset.game) : [];
    if (targets.length) updatePointers(view, targets);
    else if (ptrPool.length) for (const p of ptrPool) p.style.display = 'none';
    pollPad();
    const screen = !over.hidden ? 'over' : !cards.hidden ? 'cards' : '';
    if (document.body.dataset.screen !== screen) document.body.dataset.screen = screen;
    owned.update(document.body.dataset.game === 'run' ? getWorld().run : null);
  }

  return {
    onEvent,
    update,
    beginRun,
    toSandbox,
    toMenu,
    /** A menu, the cards or the results are up: Space and gamepad A belong to them, not to Grab. */
    get menuOpen() {
      return !(start.hidden && cards.hidden && over.hidden);
    },
  };
}
