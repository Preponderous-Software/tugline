// Run-mode UI: the start screen, wave banners, the 1-of-3 upgrade cards, the game-over screen,
// off-screen pointers (enemies, or the tugs in versus) and the local best-score table. Everything else stays contextual:
// HP is the ring around the tug (drawn by the views), the wave number is a brief banner.
//
// URL params (tests and sharing): ?seed=<text> overrides the daily seed; ?quick=1 shortens waves.
import { createRun, startRun, pickUpgrade, abandonRun, continueEndless, dailySeed, insertBest, UPGRADES, OVERHAUL } from '../game/run.js';
import { createRecorder, createPlayer, createGhost, replayWorld, parseReplay, REPLAY_VERSION, SIM_VERSION, MAX_REPLAY_BYTES } from '../game/replay.js';
import { createWorld } from '../sim/world.js';
import { installVersus } from '../sim/versus.js';
import { ENEMY_TYPES } from '../sim/enemies.js';
import { coachFinished } from './coach.js';
import { icon, createOwned } from './upgrades.js';
import { keepBelow } from './hud.js';
import { boardUrl, canSubmit, cleanInitials, fetchBoard, isDate, loadInitials, saveInitials, submitRun, turnLetter, validInitials } from './board-client.js';

const BEST_KEY = 'tugline.best.v1';
const QUICK_KEY = 'tugline.best.quick.v1'; // ?quick=1 test runs keep their own table
const ENDLESS_KEY = 'tugline.best.endless.v1';
const ENDLESS_QUICK_KEY = 'tugline.best.endless.quick.v1';
const VERSUS_BANNER_S = 1.3;
const GHOST_KEY = 'tugline.ghost.v1'; // the best daily run so far today: { seed, quick, score, log }
const GHOST_ON_KEY = 'tugline.ghost.on';
const REPLAY_SPEEDS = [1, 2, 4];
const ARM_MS = 600; // cards ignore taps for a moment so a held click doesn't pick by accident

function loadBest(key = BEST_KEY) {
  try {
    const t = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(t) ? t.filter((e) => e && typeof e.score === 'number') : [];
  } catch {
    return [];
  }
}
function loadGhost() {
  try {
    const g = JSON.parse(localStorage.getItem(GHOST_KEY) || 'null');
    return g && typeof g.score === 'number' && g.log?.v === REPLAY_VERSION && g.log.sim === SIM_VERSION ? g : null;
  } catch {
    return null;
  }
}
function saveGhost(g) {
  try {
    localStorage.setItem(GHOST_KEY, JSON.stringify(g));
  } catch {
    // storage full or blocked: no ghost, the game goes on
  }
}
export function ghostOn() {
  try {
    return localStorage.getItem(GHOST_ON_KEY) !== '0';
  } catch {
    return true;
  }
}
function setGhostOn(on) {
  try {
    localStorage.setItem(GHOST_ON_KEY, on ? '1' : '0');
  } catch {
    // ignore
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
  const tuned = params.has('tune'); // Tune can change the physics mid-run: such runs are not recorded
  const seedParam = params.get('seed');
  const seed = () => seedParam || dailySeed();
  const board = boardUrl(); // '' = no board, and nothing about it shows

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
     <div class="board-today" hidden><h2>Today's board</h2><ol></ol></div>
     <p class="help-line"><span></span><button type="button" id="open-replay" class="link">Open replay</button></p>
     <input type="file" id="replay-file" accept=".json,application/json" hidden />`,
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
  // Watching a replay: a label and a speed button along the bottom.
  const rbar = el('div', 'replay-bar', '<b>Replay</b><button type="button" class="chip speed" aria-label="Replay speed">1x</button>');
  rbar.hidden = true;
  for (const n of [pointers, score, banner, cards, over, start, rbar]) root.appendChild(n);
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
  let lastLog = null; // the replay of the run on the results screen
  let replayFrom = null; // while watching: { world } to go back to its results, or { menu } for a replay opened from a file
  let noticeTimer = 0;
  let replayEndT = 0;
  const padPrev = [];

  const setGame = (g) => (document.body.dataset.game = g);
  const visible = (n) => !n.hidden;
  start.hidden = false;
  cards.hidden = true;
  over.hidden = true;
  setGame('menu');

  let shownMode = null; // the input mode the start screen's wording was written for
  function refreshStart() {
    shownMode = document.body.dataset.mode;
    const best = loadBest();
    // Non-breaking hyphens: the date never splits.
    const g = loadGhost();
    const ghostNote = g && g.seed === seed() && !!g.quick === quick ? ` · ghost ${fmt(g.score)}` : '';
    start.querySelector('.seed').textContent = `Daily belt · ${seed().replace(/-/g, '\u2011')}${ghostNote}`;
    start.querySelector('.best-line').textContent = best.length ? `Best: ${fmt(best[0].score)}` : '';
    const far = loadBest(ENDLESS_KEY);
    start.querySelector('.endless-best').textContent = far.length ? `Best: ${fmt(far[0].score)} · wave ${far[0].wave}` : 'Survive as many waves as you can';
    // First time here: point at the sandbox, where the coach teaches the controls.
    const sb = start.querySelector('#start-sandbox');
    const fresh = !coachFinished();
    sb.classList.toggle('new', fresh);
    sb.querySelector('small').textContent = fresh ? 'New? Start here: learn to swing, hit, reel and grab' : 'Practice hulks and a sparring post';
    // Player 2 has no touch controls: say so where it matters, before anyone taps Versus on a phone.
    start.querySelector('#start-versus small').textContent = document.body.dataset.mode === 'touch' ? 'Best of 5. Player 2 needs a gamepad or a keyboard' : 'Two players, one screen. Best of 5';
    start.querySelector('.help-line span').textContent = document.body.dataset.mode === 'touch' ? 'Tap ? for how to play' : 'Press H or ? any time for how to play';
  }
  refreshStart();

  // Today's board on the start screen: read only, and simply absent if it cannot be had.
  let boardAsk = 0;
  async function refreshBoard() {
    if (!board) return;
    const box = start.querySelector('.board-today');
    const ask = ++boardAsk;
    const date = seed();
    let list = [];
    if (isDate(date)) list = await fetchBoard(board, date).catch(() => []);
    if (ask !== boardAsk) return;
    box.querySelector('ol').innerHTML = list
      .slice(0, 5)
      .map((e, i) => `<li><i>${i + 1}</i><b>${esc(e.name)}</b><span>${fmt(e.score)}</span></li>`)
      .join('');
    box.hidden = !list.length;
  }
  refreshBoard();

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
    const s = seed();
    const w = createWorld();
    startRun(w, createRun(s, { quick, endless }));
    if (!tuned) w.rec = createRecorder({ seed: s, quick, endless });
    // The best daily run today races alongside, as a ghost.
    const g = endless ? null : loadGhost();
    if (g && g.seed === s && !!g.quick === quick) {
      w.ghost = createGhost(g.log);
      w.ghostHidden = !ghostOn();
    }
    setWorld(w);
    start.hidden = over.hidden = cards.hidden = true;
    lastResult = null;
    lastLog = null;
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
    confirmUntil = 0; // a "Leave match?" still armed from the last match must not carry over
    chip.classList.remove('confirm');
    chip.textContent = 'Menu';
    const p1 = { pad: 'left stick, RT / LT reel', touch: 'drag to fly, Reel buttons' }[document.body.dataset.mode] || 'mouse';
    hud.say(`P1: ${p1}. P2: ${document.body.dataset.mode === 'pad' ? 'the second pad' : 'a gamepad'}, or W A S D to fly and Q / E to reel.`, 5);
    // The 'round' event for round 1 was emitted inside installVersus and is still in w.events.
  }
  /** After a victory: the same world carries on as an endless run (the won score is already saved). */
  function keepGoing() {
    if (!continueEndless(getWorld())) return;
    getWorld().rec?.action('continue');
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
    refreshBoard();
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
    getWorld().rec?.action('pick', i);
    cards.hidden = true;
    hud.say(`${up.name}: ${up.blurb}`, 3);
  }

  /** At a run's end: keep its replay for Watch replay, and keep it as today's ghost if it is the best daily run. */
  function keepRecording(e) {
    const w = getWorld();
    const run = w.run;
    if (!w.rec || !run) return;
    lastLog = w.rec.log({ score: e.score, result: e.won ? 'victory' : 'dead', wave: e.wave });
    if (run.endless) return; // Endless (and Keep going) runs are not daily-board runs
    const g = loadGhost();
    if (!g || g.seed !== run.seed || !!g.quick !== run.quick || e.score > g.score) saveGhost({ seed: run.seed, quick: run.quick, score: e.score, log: lastLog });
  }

  /** Play a log by itself; `from` says where to go when it ends (see replayFrom). */
  function playReplay(log, from) {
    const w = replayWorld(log);
    w.replay = createPlayer(log);
    w.replaySpeed = 1;
    dropPending();
    replayFrom = from;
    replayEndT = 0;
    setWorld(w);
    start.hidden = over.hidden = cards.hidden = true;
    score.hidden = true;
    setGame('run');
    document.body.dataset.replay = '1';
    rbar.hidden = false;
    rbar.querySelector('.speed').textContent = '1x';
    chip.classList.remove('confirm');
    chip.textContent = 'Exit replay';
    document.activeElement?.blur();
  }
  function watchReplay() {
    if (lastLog) playReplay(lastLog, { world: getWorld() });
  }

  /** A message over the menu or the results, where toasts are otherwise covered. */
  function notice(text) {
    hud.say(text, 4);
    document.body.dataset.notice = '1';
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => delete document.body.dataset.notice, 4200);
  }
  function saveReplay() {
    if (!lastLog) return;
    const name = `tugline-${String(lastLog.seed).replace(/[^\w.-]+/g, '-').slice(0, 40)}-${Math.round(lastLog.score)}.json`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(lastLog)], { type: 'application/json' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    notice(`Saved ${name}`);
  }
  async function openReplay(file) {
    if (!file) return;
    try {
      if (file.size > MAX_REPLAY_BYTES) throw new Error('That file is too big to be a Tugline replay.');
      const log = parseReplay(await file.text());
      if (start.hidden) return; // something else was started while the file was read
      delete document.body.dataset.notice;
      playReplay(log, { menu: true });
    } catch (err) {
      notice(err.message);
    }
  }
  function endReplay() {
    if (!replayFrom) return;
    const from = replayFrom;
    replayFrom = null;
    replayEndT = 0;
    delete document.body.dataset.replay;
    rbar.hidden = true;
    banner.classList.remove('show');
    bannerT = 0;
    if (from.menu) return toMenu();
    setWorld(from.world);
    cards.hidden = true;
    over.hidden = false;
    chip.textContent = 'Menu';
    over.querySelector('#watch')?.focus({ preventScroll: true });
  }
  function cycleSpeed() {
    const w = getWorld();
    if (!w.replay) return;
    w.replaySpeed = REPLAY_SPEEDS[(REPLAY_SPEEDS.indexOf(w.replaySpeed) + 1) % REPLAY_SPEEDS.length];
    rbar.querySelector('.speed').textContent = `${w.replaySpeed}x`;
  }
  rbar.querySelector('.speed').addEventListener('click', cycleSpeed);
  for (const t of ['pointerdown', 'wheel']) rbar.addEventListener(t, (e) => e.stopPropagation());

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
      ...(lastLog ? [{ id: 'watch', label: 'Watch replay', note: 'The whole run again' }] : []),
    ];
    const offer = !!board && canSubmit(lastLog);
    initialsSlot = 0;
    over.classList.toggle('has-board', offer);
    over.innerHTML = `<h1>${run.result === 'victory' ? 'Belt cleared' : 'Tug lost'}</h1>
      <p class="tag">${run.result === 'victory' ? 'The Breaker is scrap.' : run.endless ? `Endless · reached wave ${run.wave}` : `Wave ${run.wave} of ${run.waves}`} · ${esc(run.seed)}</p>
      <p class="score">${fmt(run.score)}</p>
      <p class="best-line">${rank === 0 ? 'New best!' : `Best: ${fmt(table[0].score)}`}</p>
      <ol class="table">${top.map((e) => `<li class="${e === entry ? 'me' : ''}"><span>${fmt(e.score)}</span><small>${e.won ? 'cleared' : 'wave ' + e.wave} · ${esc(e.seed)}</small></li>`).join('')}</ol>
      <div class="run-actions">${actions.map((a, i) => `<button type="button" id="${a.id}" class="big${i ? '' : ' primary'}"><span class="k">${i + 1}</span><b>${a.label}</b>${a.note ? `<small>${a.note}</small>` : ''}</button>`).join('')}</div>
      ${offer ? boardForm() : ''}
      ${lastLog ? '<div class="run-links"><button type="button" id="save-replay" class="link">Save replay</button></div>' : ''}`;
    // A continued run began as a normal one, so Run again goes back to a normal run.
    over.dataset.endless = run.endless && !run.continued ? '1' : '';
    over.hidden = false;
    banner.classList.remove('show');
    bannerT = 0;
    chip.classList.remove('confirm');
    chip.textContent = 'Menu';
  }

  const boardForm = () =>
    `<form class="board-submit" novalidate>
       <input name="initials" maxlength="3" size="3" placeholder="ABC" aria-label="Your initials, 3 letters" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="send" value="${loadInitials()}">
       <button type="submit" id="submit-board" class="link">Submit to board</button>
       <p role="status"></p>
     </form>`;

  /** One submit per run: the form stays spent once the board has taken it. */
  async function submitToBoard(form) {
    const input = form.querySelector('input');
    const button = form.querySelector('button');
    const status = form.querySelector('p');
    const say = (text, bad = false) => {
      status.textContent = text;
      status.classList.toggle('bad', bad);
      status.scrollIntoView({ block: 'nearest' });
    };
    if (button.disabled) return;
    const name = cleanInitials(input.value);
    if (!validInitials(name)) {
      input.focus();
      return say('Initials must be 3 letters, A to Z.', true);
    }
    saveInitials(name);
    button.disabled = input.disabled = true;
    say('Checking your run…');
    try {
      const r = await submitRun(board, name, lastLog);
      form.classList.add('sent');
      say(r.rank ? `Rank ${r.rank} · score ${fmt(r.score)}` : `Score ${fmt(r.score)} · today's board is full of better runs`);
    } catch (err) {
      button.disabled = input.disabled = false;
      say(err.message, true);
    }
  }

  // Gamepad initials, arcade style: on the field, up / down turns a letter, A moves on, B goes back.
  let initialsSlot = 0;
  function padInitials(input, edge) {
    const dir = edge('up') ? 1 : edge('down') ? -1 : 0;
    if (dir) input.value = turnLetter(input.value, initialsSlot, dir);
    else if (edge('a')) {
      if (initialsSlot >= input.value.length) input.value = turnLetter(input.value, initialsSlot, 1);
      if (++initialsSlot > 2) {
        initialsSlot = 0;
        return input.form.querySelector('button').focus();
      }
    } else if (edge('b') && initialsSlot > 0) initialsSlot--;
    else return;
    // Show which letter is being turned.
    input.setSelectionRange(initialsSlot, initialsSlot + 1);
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
  const fileInput = start.querySelector('#replay-file');
  start.querySelector('#open-replay').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    fileInput.value = ''; // so the same file can be opened again
    openReplay(file);
  });
  over.addEventListener('click', (e) => {
    if (e.target.closest('#rematch')) beginVersus();
    else if (e.target.closest('#over-menu')) toMenu();
    else if (e.target.closest('#keep-going')) keepGoing();
    else if (e.target.closest('#again')) again();
    else if (e.target.closest('#over-sandbox')) toSandbox();
    else if (e.target.closest('#watch')) watchReplay();
    else if (e.target.closest('#save-replay')) saveReplay();
  });
  over.addEventListener('submit', (e) => {
    e.preventDefault();
    submitToBoard(e.target);
  });
  over.addEventListener('focusin', () => (initialsSlot = 0));
  over.addEventListener('input', (e) => {
    const clean = cleanInitials(e.target.value);
    if (e.target.value !== clean) e.target.value = clean;
    // What was wrong with the initials is no longer so once they are right.
    const status = e.target.form?.querySelector('p.bad');
    if (status && validInitials(clean)) {
      status.textContent = '';
      status.classList.remove('bad');
    }
  });
  cards.addEventListener('click', (e) => {
    const c = e.target.closest('.card');
    if (c) pick(+c.dataset.i);
  });
  // Ending a run throws away the score, so it takes a second click within a few seconds.
  let confirmUntil = 0;
  chip.addEventListener('click', () => {
    const w = getWorld();
    if (w.replay) return endReplay();
    const run = w.run;
    // A match in progress is worth a second press too: one stray click or Back shouldn't throw it away.
    const match = !!w.versus && w.versus.phase !== 'over';
    if (!match && (!run || run.phase === 'over')) return toMenu();
    if (performance.now() < confirmUntil) {
      confirmUntil = 0;
      chip.classList.remove('confirm');
      if (match) return toMenu();
      w.rec?.action('abandon');
      return abandonRun(w);
    }
    confirmUntil = performance.now() + 3000;
    const what = match ? 'Leave match?' : 'End run?';
    chip.textContent = `${what} ${{ touch: 'Tap again', pad: 'Press Back again' }[document.body.dataset.mode] || 'Click again'}`;
    chip.classList.add('confirm');
    setTimeout(() => {
      if (performance.now() < confirmUntil || !chip.classList.contains('confirm')) return;
      chip.classList.remove('confirm');
      const game = document.body.dataset.game;
      if (game === 'run' && getWorld().run?.phase !== 'over') chip.textContent = 'End run';
      else if (game === 'versus') chip.textContent = 'Menu';
    }, 3050);
  });
  // Keep taps on the overlays from reaching the stage's steering.
  for (const n of [start, cards, over]) for (const t of ['pointerdown', 'wheel']) n.addEventListener(t, (e) => e.stopPropagation());

  window.addEventListener('keydown', (e) => {
    if (help?.isOpen || e.ctrlKey || e.metaKey || e.altKey) return;
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    // Typing initials: letters, digits and left / right belong to the field; up / down still move focus.
    if (e.target instanceof HTMLInputElement && e.target.type === 'text' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    if (step) {
      if (activeButtons().length) {
        e.preventDefault();
        moveFocus(step);
      }
      return;
    }
    if (e.repeat) return;
    const w = getWorld();
    if ((e.key === 'f' || e.key === 'F') && w.replay) return cycleSpeed();
    if ((e.key === 'g' || e.key === 'G') && w.ghost) {
      w.ghostHidden = !w.ghostHidden;
      setGhostOn(!w.ghostHidden);
      hud.say(w.ghostHidden ? 'Ghost hidden (G shows it)' : `Ghost: your best run today, ${fmt(w.ghost.score)}`, 2.5);
      return;
    }
    const n = { 1: 0, 2: 1, 3: 2, 4: 3 }[e.key];
    if (n === undefined) return;
    if (!cards.hidden) pick(n);
    else if (!start.hidden) [() => beginRun(), () => beginRun(true), toSandbox, beginVersus][n]();
    else if (!over.hidden) over.querySelectorAll('.run-actions button')[n]?.click();
  });

  function activeButtons() {
    // The initials field is a stop too; the hidden file input and a spent form are not.
    for (const s of [cards, over, start]) if (visible(s)) return [...s.querySelectorAll('button:not(:disabled), input[type=text], input:not([type])')].filter((n) => !n.disabled);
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
      up: down(12) || y < -0.6,
      down: down(13) || y > 0.6,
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
      const field = btns.find((n) => n === document.activeElement && n.tagName === 'INPUT');
      if (field && (edge('up') || edge('down') || edge('a') || edge('b'))) padInitials(field, edge);
      else if (btns.length) {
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
        if (!getWorld().replay) pendingCards = 0.9; // a replay makes its recorded pick by itself
        break;
      case 'upgrade':
        if (getWorld().replay) {
          const up = [...UPGRADES, OVERHAUL].find((u) => u.id === e.id);
          if (up) hud.say(`Picked ${up.name}`, 2);
        }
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
        cards.hidden = true;
        showBanner(e.won ? 'Belt cleared' : 'Tug lost', `Score ${fmt(e.score)}`, 1.4);
        if (getWorld().replay) {
          // Then back to where it came from, unless this is the win of a run that kept going.
          if (!(e.won && getWorld().replay.continues)) replayEndT = 2;
          break;
        }
        lastResult = e;
        overTimer = 1.4;
        keepRecording(e);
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
    if (getWorld().replay?.done && !replayEndT && replayFrom) replayEndT = 2.5; // a log that stops short of the end
    if (replayEndT > 0 && (replayEndT -= dt) <= 0) endReplay();
    if (!start.hidden && document.body.dataset.mode !== shownMode) refreshStart(); // e.g. a pad picked up on the menu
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
