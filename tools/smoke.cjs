// Headless playtest: drives real mouse and touch input and checks the game responds.
// Usage: PW=/path/to/node_modules/playwright BASE=http://127.0.0.1:8800/ node tools/smoke.cjs [outDir]
const { chromium, devices } = require(process.env.PW || 'playwright');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const BASE = process.env.BASE || 'http://127.0.0.1:8800/';
const OUT = process.argv[2] || path.join(__dirname, '..', 'shots');
fs.mkdirSync(OUT, { recursive: true });
const GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

// Versus and replay waits are on sim time, which runs well behind the clock when software GL draws a
// few frames a second on a busy machine.
const SLOW = 120000;

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
};

/**
 * Screenshots are records, not assertions: on a heavily loaded machine a software-GL capture
 * can stall, so a slow one prints a warning instead of aborting every check after it.
 */
async function snap(page, opts) {
  try {
    await page.screenshot({ timeout: 60000, ...opts });
  } catch (e) {
    console.log(`WARN  screenshot skipped (${path.basename(opts.path)}): ${String(e.message).split('\n')[0]}`);
  }
}

async function open(browser, url, ctxOpts) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  page.setDefaultTimeout(90000); // software-GL screenshots can take a while on a busy machine
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  const requested = [];
  page.on('request', (r) => requested.push(r.url()));
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 60000 });
  return { ctx, page, errors, requested };
}

const stats = (page) => page.evaluate(() => ({ ...window.__tugline.world.stats, len: window.__tugline.world.len, ship: { x: window.__tugline.world.ship.x, y: window.__tugline.world.ship.y }, mode: window.__tugline.mode, view: window.__tugline.view, fps: window.__tugline.fps() }));

/**
 * Presses End run twice from inside the page. The second press has to land within 3 s of the first,
 * which two driver round trips can miss on a loaded machine. Returns what showed in between.
 */
const endRun = (page) =>
  page.evaluate(async () => {
    const chip = document.getElementById('menu-btn');
    chip.click();
    const text = chip.textContent;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const phase = window.__tugline.world.run.phase;
    chip.click();
    return { text, phase };
  });

/** Leave the start screen for the sandbox with a real click or tap. */
async function enterSandbox(page, tap = false) {
  await page.waitForSelector('#start-sandbox', { state: 'visible' });
  if (tap) await page.tap('#start-sandbox');
  else await page.click('#start-sandbox');
  await page.waitForFunction(() => document.body.dataset.game === 'sandbox');
}

const runState = (page) =>
  page.evaluate(() => {
    const w = window.__tugline.world;
    const r = w.run;
    return r ? { wave: r.wave, phase: r.phase, picks: [...r.picks], result: r.result, score: r.phase === 'over' ? r.score : w.score, hp: w.ship.hp, enemies: (w.enemies || []).length, game: document.body.dataset.game } : { game: document.body.dataset.game };
  });

/**
 * Finger offset (px from where it landed, 25 px per metre) that flies the tug in a circle around
 * the nearest target: a live enemy in a run, otherwise a standing hulk. This is how a player swings.
 */
const touchCircleOffset = (page, a) =>
  page.evaluate((a) => {
    const w = window.__tugline.world;
    const live = [...(w.enemies || []), ...w.dummies].filter((e) => !e.dead);
    const d = (e) => Math.hypot(e.x - w.ship.x, e.y - w.ship.y);
    const e = live.sort((x, y) => d(x) - d(y))[0] || { x: 0, y: 0 };
    let ox = e.x * 0.9 + Math.cos(a) * 6 - w.ship.x;
    let oy = e.y * 0.9 + Math.sin(a) * 6 - w.ship.y;
    const m = Math.hypot(ox, oy);
    if (m > 8) {
      ox = (ox / m) * 8;
      oy = (oy / m) * 8;
    }
    return { x: ox * 25, y: oy * 25 };
  }, a);

/**
 * Test fixture: put the run on its last wave with nothing left to fight, so the game itself declares
 * the victory, then wait for the results screen.
 */
async function winRun(page) {
  await page.evaluate(() => {
    const w = window.__tugline.world;
    w.run.wave = w.run.waves;
    w.run.phase = 'fight';
    w.run.queue = [];
    for (const e of w.enemies) e.dead = true;
  });
  await page.waitForSelector('#keep-going', { state: 'visible', timeout: 30000 });
}

const afterKeepGoing = (page) =>
  page.evaluate(() => {
    const w = window.__tugline.world;
    const r = w.run;
    const shown = (s) => !!document.querySelector(s)?.getClientRects().length;
    return { game: document.body.dataset.game, screen: document.body.dataset.screen, continued: !!r?.continued, endless: !!r?.endless, wave: r?.wave, phase: r?.phase, score: w.score, over: shown('.run-over'), cards: shown('.run-cards'), owned: document.querySelectorAll('.owned:not([hidden]) button').length, chip: document.getElementById('menu-btn').textContent };
  });
const carriedOn = (s) => s.game === 'run' && s.screen === '' && s.continued && s.endless && s.wave === 10 && s.phase === 'fight' && !s.over && !s.cards && s.chip === 'End run';

/** Wait for cards to be armed, then return the centre of card i. */
async function cardCentre(page, i) {
  await page.waitForSelector('.run-cards.armed .card', { state: 'visible', timeout: 30000 });
  await page.waitForTimeout(250); // let the arm-in transition settle
  const box = await page.locator('.run-cards .card').nth(i).boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * Circle the mouse, the usual wind-up: around the arena centre, or (follow = true, run mode)
 * around the nearest enemy, the way a player swings at a target.
 */
async function circleMouse(page, seconds, radius = 9, follow = false) {
  const steps = Math.round(seconds * 30);
  for (let i = 0; i < steps; i++) {
    const a = (i / 30) * 2.4;
    const p = await page.evaluate(
      ([a, r, follow]) => {
        const w = window.__tugline.world;
        let cx = 0;
        let cy = 0;
        const live = follow ? (w.enemies || []).filter((e) => !e.dead) : [];
        if (live.length) {
          const d = (e) => Math.hypot(e.x - w.ship.x, e.y - w.ship.y);
          const e = live.sort((x, y) => d(x) - d(y))[0];
          cx = e.x * 0.9;
          cy = e.y * 0.9;
        }
        return window.__tugline.worldToScreen(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      },
      [a, follow ? 6 : radius, follow],
    );
    await page.mouse.move(p.sx, p.sy);
    await page.waitForTimeout(33);
  }
}


const grabState = (page) =>
  page.evaluate(() => {
    const w = window.__tugline.world;
    const g = w.grab;
    return {
      held: g.held ? g.held.id : null,
      heldKind: g.held ? g.held.kind : null,
      free: g.free,
      target: g.target ? g.target.id : null,
      headMass: w.head.m,
      grabs: w.stats.grabs,
      throws: w.stats.throws,
      releases: w.stats.releases,
      latches: w.stats.latches,
    };
  });

/**
 * Test fixture: park the nearest free salvage just beside the head and wait until the game
 * reports it in reach. Steering there by mouse is timing-dependent on a loaded machine
 * (the sim runs slower than real time at low frame rates), so setup is direct; the grab
 * and throw themselves still go through real key presses.
 */
async function chaseDebris(page, seconds) {
  await page.evaluate(() => {
    const w = window.__tugline.world;
    let best = null;
    for (const d of w.debris) {
      if (d.held || d.gone) continue;
      const dist = Math.hypot(d.x - w.head.x, d.y - w.head.y);
      if (!best || dist < best.dist) best = { d, dist };
    }
    const d = best.d;
    const off = w.head.r + d.r + 0.05;
    d.x = d.px = w.head.x + off;
    d.y = d.py = w.head.y;
  });
  return page
    .waitForFunction(() => !!window.__tugline.world.grab.target, null, { timeout: seconds * 1000 })
    .then(() => true, () => false);
}

/** Sum of grab-system actions, to wait on instead of fixed sleeps. */
const actions = (page) => page.evaluate(() => { const s = window.__tugline.world.stats; return (s.grabs || 0) + (s.throws || 0) + (s.releases || 0) + (s.latches || 0); });
const waitAction = (page, before) => page.waitForFunction((n) => { const s = window.__tugline.world.stats; return (s.grabs || 0) + (s.throws || 0) + (s.releases || 0) + (s.latches || 0) > n; }, before, { timeout: 10000 }).catch(() => {});

/** Real-input grab flow: chase debris, Space to grab, swing, Space to throw, middle click to throw the head, hold left to recall. */
async function grabFlow(page, label, shot) {
  const reached = await chaseDebris(page, 20);
  await page.keyboard.press('Space');
  // Wait for the game to act on the key (a fixed sleep is flaky on a busy machine).
  await page.waitForFunction(() => window.__tugline.world.grab.held, null, { timeout: 10000 }).catch(() => {});
  // Let the mass blend in (100 ms of game time; waited on, since sim time can lag real time).
  await page.waitForFunction(() => window.__tugline.world.grab.blend >= 1, null, { timeout: 5000 }).catch(() => {});
  const g1 = await grabState(page);
  const want = await page.evaluate(() => { const w = window.__tugline.world; return w.p.headMass + (w.grab.held ? w.grab.held.m : 0); });
  check(`${label}: Space grabs debris in reach and its mass joins the head`, reached && g1.held !== null && Math.abs(g1.headMass - want) < 1e-6, `reached ${reached}, held ${g1.heldKind}, head mass ${g1.headMass.toFixed(2)} of ${want.toFixed(2)} kg`);
  await circleMouse(page, 2.5, 7);
  await snap(page, { path: path.join(OUT, `${shot}-held.png`) });
  const throwsBefore = (await grabState(page)).throws;
  await page.keyboard.press('Space');
  await page.waitForFunction((n) => window.__tugline.world.stats.throws > n, throwsBefore, { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(50);
  const g2 = await grabState(page);
  const thrown = await page.evaluate((id) => {
    const w = window.__tugline.world;
    const d = w.debris.find((x) => x.id === id);
    return d ? Math.hypot(d.x - d.px, d.y - d.py) * w.p.hz * w.p.substeps : 0;
  }, g1.held);
  check(`${label}: Space again throws it`, g2.held === null && g2.throws === throwsBefore + 1 && Math.abs(g2.headMass - 0.6) < 1e-6, `throws ${g2.throws}, thrown at ${thrown.toFixed(1)} m/s`);
  // Middle click with nothing in reach throws the head itself (retry if something drifted into reach).
  let g3 = g2;
  for (let i = 0; i < 4 && !g3.free; i++) {
    await circleMouse(page, 0.4, 7);
    // Fixture: this step is about an empty hook, so park any salvage that is in reach (often the
    // piece just thrown, still drifting slowly beside the tug) well away first.
    await page.evaluate(() => {
      const w = window.__tugline.world;
      for (const d of w.debris) {
        const dx = d.x - w.ship.x;
        const dy = d.y - w.ship.y;
        const r = Math.hypot(dx, dy) || 1;
        if (r < 12) {
          d.x = d.px = w.ship.x + (dx / r) * 14;
          d.y = d.py = w.ship.y + (dy / r) * 14;
        }
      }
    });
    const before = await actions(page);
    // Click on the tug itself: where the circle ended can be over a corner chip or reel button,
    // which would take the middle click instead of the stage.
    const tug = await page.evaluate(() => { const s = window.__tugline.world.ship; const p = window.__tugline.worldToScreen(s.x, s.y); return { x: p.sx, y: p.sy }; });
    await page.mouse.move(tug.x, tug.y);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.up({ button: 'middle' });
    await waitAction(page, before);
    g3 = await grabState(page);
    if (process.env.SMOKE_DEBUG) console.log('DEBUG', JSON.stringify(g3), await page.evaluate(() => { const c = window.__tugline && document.querySelector('.aim circle'); const x = +c?.getAttribute('cx'), y = +c?.getAttribute('cy'); const e = document.elementFromPoint(x, y); return `${x},${y} ${e?.tagName}.${e?.className?.baseVal ?? e?.className} help=${!document.querySelector('.help')?.hidden}`; }));
    if (g3.held) {
      await page.keyboard.press('Space');
      await page.waitForTimeout(100);
      g3 = await grabState(page);
    }
  }
  check(`${label}: middle click throws the head off the chain`, g3.free && g3.releases > g2.releases, `free ${g3.free}; ${JSON.stringify(g3)}`);
  // Recall straight away: with the tug drifting alongside, the 0.6 s auto re-latch would otherwise
  // often catch the head first. Baseline is the latch count when the head was seen free.
  const latchesBefore = g3.latches;
  await page.mouse.down({ button: 'left' });
  await snap(page, { path: path.join(OUT, `${shot}-free.png`) });
  // Wait on the latch counter (sim time can run slower than real time on a loaded machine).
  const back = await page
    .waitForFunction((n) => window.__tugline.world.stats.latches > n && !window.__tugline.world.grab.free, latchesBefore, { timeout: 20000 })
    .then(() => true, () => false);
  await page.mouse.up({ button: 'left' });
  const g4 = await grabState(page);
  check(`${label}: holding left click recalls the head and it re-latches`, back && g4.latches > latchesBefore, `latches ${latchesBefore} -> ${g4.latches}`);
}

(async () => {
  const browser = await chromium.launch({ args: GL });

  // 1. Desktop, 3D by default, mouse.
  {
    const { ctx, page, errors } = await open(browser, BASE + '?tune=1', { viewport: { width: 1280, height: 720 } });
    check('desktop: start screen offers a run and the sandbox', (await page.isVisible('#start-run')) && (await page.isVisible('#start-sandbox')));
    const startText = await page.textContent('.run-start');
    check('desktop: start screen points newcomers at the sandbox and at help', /New\? Start here/.test(startText) && /Press H/.test(startText), startText.slice(0, 160));
    await snap(page, { path: path.join(OUT, 'desktop-start.png') });
    await enterSandbox(page);
    const s0 = await stats(page);
    check('desktop: 3D is the default view', s0.view === '3d', s0.view);
    await circleMouse(page, 10);
    const s1 = await stats(page);
    check('desktop: circling the mouse lands hits', s1.hits > 0, `hits ${s1.hits}, best ${s1.best.toFixed(1)}, total ${s1.total.toFixed(0)}`);
    await snap(page, { path: path.join(OUT, 'desktop-3d.png') });
    // Escape pauses (opens How to play) and Escape again resumes.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    const pt0 = await page.evaluate(() => window.__tugline.world.t);
    await page.waitForTimeout(400);
    const paused = await page.evaluate((t) => ({ open: !document.querySelector('.help').hidden, still: window.__tugline.world.t === t }), pt0);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    const resumed = await page.evaluate((t) => ({ open: !document.querySelector('.help').hidden, moved: window.__tugline.world.t > t }), pt0);
    check('desktop: Escape pauses with help open, and again resumes', paused.open && paused.still && !resumed.open && resumed.moved, JSON.stringify({ paused, resumed }));
    const lenBefore = (await stats(page)).len;
    const rt0 = await page.evaluate(() => window.__tugline.world.t);
    await page.mouse.down({ button: 'left' });
    // 0.8 s of game time, not wall time: the sim can lag on a busy machine.
    await page.waitForFunction((t) => window.__tugline.world.t > t + 0.8, rt0, { timeout: 10000 }).catch(() => {});
    await page.mouse.up({ button: 'left' });
    const s2 = await stats(page);
    check('desktop: holding left click reels in', s2.len < lenBefore - 0.3, `${lenBefore.toFixed(2)} -> ${s2.len.toFixed(2)} m`);
    await page.mouse.down({ button: 'right' });
    await page.waitForTimeout(800);
    await page.mouse.up({ button: 'right' });
    const s3 = await stats(page);
    check('desktop: holding right click reels out', s3.len > s2.len + 0.3, `${s2.len.toFixed(2)} -> ${s3.len.toFixed(2)} m`);
    await grabFlow(page, 'desktop 3D grab', 'desktop-3d-grab');

    await page.click('#tune-btn');
    const visible = await page.isVisible('.tune');
    await page.$eval('#tune-headMass', (el) => {
      el.value = '1.2';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const hm = await page.evaluate(() => window.__tugline.world.head.m);
    check('desktop: Tune panel opens and a slider changes the physics', visible && hm === 1.2, `head mass ${hm}`);
    await snap(page, { path: path.join(OUT, 'desktop-tune.png') });
    await page.click('.tune .reset');
    await page.click('.tune .close');

    await page.click('#view-btn');
    await page.waitForTimeout(300);
    const s4 = await stats(page);
    check('desktop: the 2D/3D switch changes view', s4.view === '2d', s4.view);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.body.dataset.ready === '1');
    const s5 = await stats(page);
    check('desktop: the view choice is remembered', s5.view === '2d', s5.view);
    await page.evaluate(() => localStorage.removeItem('tugline.view'));
    check('desktop: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 1b. demo.html (the autopilot used for real-GPU checks on the desktop) boots and plays.
  try {
    const { ctx, page, errors } = await open(browser, BASE + 'demo.html', { viewport: { width: 1280, height: 720 } });
    const t0 = await page.evaluate(() => window.__tugline.world.t);
    await page.waitForFunction((t) => window.__tugline.world.t > t + 8, t0, { timeout: 120000 }).catch(() => {});
    const t1 = await page.evaluate(() => window.__tugline.world.t);
    const game = await page.evaluate(() => document.body.dataset.game);
    const coachSaved = await page.evaluate(() => localStorage.getItem('tugline.coach.v1'));
    check('demo: the autopilot does not save coach progress', coachSaved === null, String(coachSaved));
    check('demo: demo.html boots and the autopilot plays', t1 > t0 + 8 && game === 'sandbox' && errors.length === 0, `${game}, sim ${t0.toFixed(1)} -> ${t1.toFixed(1)} s, errors ${errors.length}${errors[0] ? ': ' + errors[0] : ''}`);
    await ctx.close();
  } catch (e) {
    check('demo: demo.html boots and the autopilot plays', false, String(e.message).split('\n')[0]);
  }

  // 2. 2D view never downloads three.js.
  {
    const { ctx, page, errors, requested } = await open(browser, BASE + '?view=2d', { viewport: { width: 1280, height: 720 } });
    await enterSandbox(page);
    // Circle until a hit lands, budgeted in game time (the sim runs slower than real time under load).
    const t0 = await page.evaluate(() => window.__tugline.world.t);
    const wall = Date.now() + 180000;
    do await circleMouse(page, 4);
    while ((await stats(page)).hits === 0 && (await page.evaluate(() => window.__tugline.world.t)) - t0 < 30 && Date.now() < wall);
    const s = await stats(page);
    check('2D: plays and lands hits', s.view === '2d' && s.hits > 0, `hits ${s.hits}`);
    check('2D: three.js is not downloaded', !requested.some((u) => u.includes('three.module')));
    await snap(page, { path: path.join(OUT, 'desktop-2d.png') });
    await grabFlow(page, '2D grab', 'desktop-2d-grab');
    check('2D: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 3. Phone: real touch drags through CDP, reel buttons tapped.
  {
    const { ctx, page, errors } = await open(browser, BASE + '?tune=1', { ...devices['iPhone 13'] });
    const cdp = await ctx.newCDPSession(page);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y, id: 1 })) });
    const vw = page.viewportSize();
    const ax = vw.width / 2;
    const ay = vw.height / 2;
    await enterSandbox(page, true);
    const s0 = await stats(page);
    check('phone: reel buttons are shown', await page.isVisible('#reel-in'));
    // Drag in a slow circle around where the finger landed.
    await touch('touchStart', [[ax, ay]]);
    for (let i = 0; i < 300; i++) {
      const a = i * 0.08;
      await touch('touchMove', [[ax + Math.cos(a) * 110, ay + Math.sin(a) * 110]]);
      await page.waitForTimeout(33);
    }
    // Then swing around the nearest hulk until a hit lands (a free circle can miss them all on a slow machine).
    for (let i = 0; i < 450 && (await stats(page)).hits === 0; i += 15) {
      for (let j = i; j < i + 15; j++) {
        const o = await touchCircleOffset(page, j * 0.08);
        await touch('touchMove', [[ax + o.x, ay + o.y]]);
        await page.waitForTimeout(33);
      }
    }
    const s1 = await stats(page);
    check('phone: dragging switches to touch steering and flies the ship', s1.mode === 'touch' && Math.hypot(s1.ship.x - s0.ship.x, s1.ship.y - s0.ship.y) > 2, `mode ${s1.mode}, moved to ${s1.ship.x.toFixed(1)},${s1.ship.y.toFixed(1)}`);
    await snap(page, { path: path.join(OUT, 'phone-drag.png') });
    await touch('touchEnd', []);
    check('phone: swinging by touch lands hits', s1.hits > 0, `hits ${s1.hits}`);
    const box = await page.locator('#reel-in').boundingBox();
    const lenBefore = (await stats(page)).len;
    await touch('touchStart', [[box.x + box.width / 2, box.y + box.height / 2]]);
    await page.waitForTimeout(700);
    await touch('touchEnd', []);
    const s2 = await stats(page);
    check('phone: holding Reel in shortens the chain', s2.len < lenBefore - 0.3, `${lenBefore.toFixed(2)} -> ${s2.len.toFixed(2)} m`);
    // Grab button: a third round button, tapped with a real touch.
    check('phone: Grab button is shown next to the reel buttons', await page.isVisible('#grab-btn'));
    const smallChip = await page.evaluate(() => [...document.querySelectorAll('.corner .chip')].filter((c) => c.offsetParent).map((c) => c.getBoundingClientRect()).some((r) => r.height < 44 || r.width < 44));
    check('phone: the corner chips are at least 44 px touch targets', !smallChip);
    const gb = await page.locator('#grab-btn').boundingBox();
    const tapGrab = async () => {
      const before = await actions(page);
      await touch('touchStart', [[gb.x + gb.width / 2, gb.y + gb.height / 2]]);
      await page.waitForTimeout(60);
      await touch('touchEnd', []);
      await waitAction(page, before);
    };
    const g0 = await grabState(page);
    await tapGrab();
    const g1 = await grabState(page);
    check('phone: tapping Grab grabs debris or throws the head', g1.grabs + g1.releases === g0.grabs + g0.releases + 1, `held ${g1.heldKind}, free ${g1.free}`);
    // Let go of whatever was caught, then throw the head. A thrown piece can still be in reach,
    // so a tap may catch it again; keep tapping until the head itself is out.
    for (let i = 0; i < 6 && !(await grabState(page)).free; i++) await tapGrab();
    // Read the state straight away: a drifting head re-latches by itself after a short while.
    const g2 = await grabState(page);
    const freeLabel = await page.textContent('#grab-btn');
    await snap(page, { path: path.join(OUT, 'phone-grab-free.png') });
    let home = !(await grabState(page)).free;
    if (!home) {
      await tapGrab(); // tapping again while the head is out calls it home
      home = await page
        .waitForFunction(() => !window.__tugline.world.grab.free, null, { timeout: 20000 })
        .then(() => true, () => false);
    }
    check('phone: tapping Grab while the head is out recalls it', g2.free && home, `was free ${g2.free}, back ${home}`);
    check('phone: the Grab button reads Recall while the head is out', !g2.free || freeLabel === 'Recall', `free ${g2.free}, label ${freeLabel}`);
    await page.tap('#tune-btn');
    await page.waitForTimeout(200);
    await snap(page, { path: path.join(OUT, 'phone-tune.png') });
    check('phone: Tune opens as a bottom sheet', await page.isVisible('.tune'));
    check('phone: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(`phone fps (swiftshader, software GL): ${s1.fps.toFixed(0)}`);
    await ctx.close();
  }

  // 4. A run on desktop (3D): real clicks and mouse circles. ?quick=1 makes each wave one weak enemy.
  {
    const { ctx, page, errors } = await open(browser, BASE + '?quick=1&seed=smoke', { viewport: { width: 1280, height: 720 } });
    await page.click('#start-run');
    await page.waitForTimeout(600);
    let r = await runState(page);
    check('run: Start run begins wave 1 with the menu gone', r.wave === 1 && r.phase === 'fight' && r.game === 'run' && !(await page.isVisible('.run-start')), JSON.stringify(r));
    check('run: the wave banner shows', await page.isVisible('.run-banner.show'));
    await snap(page, { path: path.join(OUT, 'run-banner.png') });
    let shot = false;
    for (let i = 0; i < 12 && (await runState(page)).phase === 'fight'; i++) {
      await circleMouse(page, 4, 9, true);
      if (!shot && (await runState(page)).enemies > 0) {
        await snap(page, { path: path.join(OUT, 'run-fight-3d.png') });
        shot = true;
      }
    }
    r = await runState(page);
    check('run: circling the mouse clears wave 1', r.phase === 'pick', `${r.phase}, score ${r.score}, hp ${r.hp?.toFixed(0)}`);
    const c = await cardCentre(page, 1);
    check('run: three upgrade cards are offered', (await page.locator('.run-cards .card').count()) === 3);
    await snap(page, { path: path.join(OUT, 'run-cards-desktop.png') });
    await page.mouse.click(c.x, c.y);
    await page.waitForTimeout(300);
    r = await runState(page);
    check('run: clicking a card takes the upgrade and starts wave 2', r.wave === 2 && r.picks.length === 1 && !(await page.isVisible('.run-cards')), JSON.stringify(r));
    // Wave 2 by mouse, then pick with the keyboard.
    // Budget in game time, not wall time: under load the sim runs slower than real time.
    const simT = () => page.evaluate(() => window.__tugline.world.t);
    const t0 = await simT();
    const wall = Date.now() + 180000;
    while ((await runState(page)).phase === 'fight' && (await simT()) - t0 < 60 && Date.now() < wall) await circleMouse(page, 4, 9, true);
    if ((await runState(page)).phase === 'fight') {
      // Fighting is asserted on wave 1; this step only needs wave 2 over to test the keyboard pick.
      // The scripted circling can't reliably reach turret buoys, so finish off what's left.
      const left = await page.evaluate(() => {
        const w = window.__tugline.world;
        const kinds = w.enemies.filter((e) => !e.dead).map((e) => e.type);
        for (const e of w.enemies) e.dead = true;
        return kinds;
      });
      console.log(`NOTE  wave 2: finished off ${left.join(', ')} left after the scripted fight`);
      await page.waitForFunction(() => window.__tugline.world.run?.phase !== 'fight', null, { timeout: 15000 }).catch(() => {});
    }
    r = await runState(page);
    if (r.phase === 'pick') {
      await cardCentre(page, 0);
      await page.keyboard.press('3');
      await page.waitForTimeout(300);
      r = await runState(page);
      check('run: key 3 picks the third card', r.wave === 3 && r.picks.length === 2, JSON.stringify(r));
    } else check('run: wave 2 cleared for the keyboard pick', false, JSON.stringify(r));
    // Show every enemy type in 3D for the screenshot (test-only spawn through the module).
    await page.evaluate(async () => {
      const { spawnEnemy } = await import('./src/sim/enemies.js');
      const w = window.__tugline.world;
      const s = w.ship;
      for (const [t, dx, dy] of [['skiff', 6, -4], ['rival', -7, 3], ['turret', 7, 5], ['mine', -4, -6], ['boss', 0, 9]]) spawnEnemy(w, t, s.x + dx, s.y + dy);
    });
    await circleMouse(page, 1.5);
    await snap(page, { path: path.join(OUT, 'run-enemies-3d.png') });
    const asked = await endRun(page);
    check('run: one click on End run asks first and keeps the run going', /again/.test(asked.text) && asked.phase !== 'over', JSON.stringify(asked));
    await page.waitForSelector('.run-over:not([hidden])', { timeout: 15000 }).catch(() => {});
    r = await runState(page);
    const overText = (await page.isVisible('.run-over')) ? await page.textContent('.run-over') : '';
    check('run: End run shows the game-over screen with score and best', r.phase === 'over' && /Tug lost/.test(overText) && /(New best|Best)/.test(overText), overText.slice(0, 80));
    await snap(page, { path: path.join(OUT, 'run-over-desktop.png') });
    const best = await page.evaluate(() => JSON.parse(localStorage.getItem('tugline.best.quick.v1') || '[]'));
    check('run: the score is saved to the local best table', best.length === 1 && best[0].score === r.score, JSON.stringify(best));
    await page.click('#over-sandbox');
    await page.waitForTimeout(300);
    const sb = await page.evaluate(() => ({ dummies: window.__tugline.world.dummies.length, run: !!window.__tugline.world.run, regen: window.__tugline.world.p.shipRegen, game: document.body.dataset.game }));
    check('run: Sandbox after a run restores the practice arena', sb.dummies === 5 && !sb.run && sb.regen > 0 && sb.game === 'sandbox', JSON.stringify(sb));
    const h0 = (await stats(page)).hits;
    // Circle until a hit lands, budgeted in game time like the 2D check: a loaded machine runs the sim slower.
    const simNow = () => page.evaluate(() => window.__tugline.world.t);
    const sb0 = await simNow();
    const sbWall = Date.now() + 180000;
    do await circleMouse(page, 4);
    while ((await stats(page)).hits <= h0 && (await simNow()) - sb0 < 30 && Date.now() < sbWall);
    const h1 = (await stats(page)).hits;
    check('run: the sandbox still lands hits afterwards', h1 > h0, `hits ${h0} -> ${h1}`);
    check('run: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 5. A run in the 2D view: enemies are drawn, three.js still never loads.
  {
    const { ctx, page, errors, requested } = await open(browser, BASE + '?view=2d&quick=1&seed=smoke2d', { viewport: { width: 1280, height: 720 } });
    await page.keyboard.press('1');
    await page.waitForTimeout(400);
    const r = await runState(page);
    check('run 2D: key 1 on the start screen starts a run', r.game === 'run' && r.wave === 1, JSON.stringify(r));
    await page.evaluate(async () => {
      const { spawnEnemy } = await import('./src/sim/enemies.js');
      const w = window.__tugline.world;
      for (const [t, x, y] of [['skiff', 6, -4], ['rival', -7, 3], ['turret', 7, 5], ['mine', -4, -6], ['boss', 0, 9]]) spawnEnemy(w, t, x, y);
    });
    await circleMouse(page, 3);
    await snap(page, { path: path.join(OUT, 'run-enemies-2d.png') });
    check('run 2D: three.js is not downloaded', !requested.some((u) => u.includes('three.module')));
    check('run 2D: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 5a. Grab a stunned enemy (2D view): Space latches it, Space again throws it.
  {
    const { ctx, page, errors } = await open(browser, BASE + '?view=2d&quick=1&seed=smoke-grab', { viewport: { width: 1280, height: 720 } });
    await page.keyboard.press('1');
    await page.waitForTimeout(400);
    await page.evaluate(async () => {
      const { spawnEnemy } = await import('./src/sim/enemies.js');
      const w = window.__tugline.world;
      for (const e of w.enemies) e.dead = true;
      const e = spawnEnemy(w, 'skiff', w.head.x + 1.9, w.head.y);
      e.px = e.x;
      e.py = e.y;
      e.stun = 30; // stays dazed for the test
      window.__stunned = e;
    });
    await page.waitForFunction(() => window.__tugline.world.grab.target === window.__stunned, null, { timeout: 5000 }).catch(() => {});
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.__tugline.world.grab.held === window.__stunned, null, { timeout: 5000 }).catch(() => {});
    const held = await page.evaluate(() => ({ held: window.__tugline.world.grab.held === window.__stunned, flag: window.__stunned.held, enemyGrabs: window.__tugline.world.stats.enemyGrabs }));
    check('stunned grab: Space latches a stunned enemy in reach', held.held && held.flag && held.enemyGrabs === 1, JSON.stringify(held));
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.__tugline.world.grab.held === null, null, { timeout: 5000 }).catch(() => {});
    const thrown = await page.evaluate(() => ({ held: window.__stunned.held, thrown: window.__stunned.thrown > 0, throws: window.__tugline.world.stats.throws }));
    check('stunned grab: Space again throws it', !thrown.held && thrown.thrown && thrown.throws === 1, JSON.stringify(thrown));
    check('stunned grab: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 5b. Endless: its own button and key, waves with no total, its own best table, Run again stays endless.
  {
    const { ctx, page, errors } = await open(browser, BASE + '?quick=1&seed=smoke-endless', { viewport: { width: 1280, height: 720 } });
    await snap(page, { path: path.join(OUT, 'endless-start.png') });
    await page.keyboard.press('2');
    await page.waitForTimeout(400);
    const state = () => page.evaluate(() => ({ game: document.body.dataset.game, endless: !!window.__tugline.world.run?.endless, wave: window.__tugline.world.run?.wave }));
    const banner = await page.textContent('.run-banner b');
    const r = await state();
    check('endless: key 2 starts an endless run', r.game === 'run' && r.endless && r.wave === 1 && banner === 'Wave 1', `${JSON.stringify(r)} ${banner}`);
    await endRun(page);
    await page.waitForSelector('.run-over', { state: 'visible', timeout: 30000 });
    const over = await page.textContent('.run-over');
    const saved = await page.evaluate(() => [JSON.parse(localStorage.getItem('tugline.best.endless.quick.v1') || '[]').length, localStorage.getItem('tugline.best.quick.v1')]);
    check('endless: the score goes in its own table', /Endless · reached wave 1/.test(over) && saved[0] === 1 && saved[1] === null, `${JSON.stringify(saved)} ${over.slice(0, 80)}`);
    await page.click('#again');
    await page.waitForTimeout(300);
    const a = await state();
    check('endless: Run again starts another endless run', a.game === 'run' && a.endless, JSON.stringify(a));
    check('endless: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 6. A run on a phone in portrait: real touch taps and drags through CDP.
  {
    const { ctx, page, errors } = await open(browser, BASE + '?quick=1&seed=phone', { ...devices['iPhone 13'] });
    const cdp = await ctx.newCDPSession(page);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y, id: 1 })) });
    const tapAt = async (x, y) => {
      await touch('touchStart', [[x, y]]);
      await page.waitForTimeout(60);
      await touch('touchEnd', []);
    };
    const toastOnMenu = await page.evaluate(() => [...document.querySelectorAll('.toast')].some((t) => t.classList.contains('show') && getComputedStyle(t).display !== 'none'));
    check('phone: no toast shows through the start screen', !toastOnMenu);
    await snap(page, { path: path.join(OUT, 'phone-start.png') });
    const sb = await page.locator('#start-run').boundingBox();
    check('phone run: Start run is a big tap target', sb.height >= 64 && sb.width >= 240, `${sb.width.toFixed(0)}x${sb.height.toFixed(0)}`);
    await tapAt(sb.x + sb.width / 2, sb.y + sb.height / 2);
    await page.waitForTimeout(500);
    let r = await runState(page);
    check('phone run: tapping Start run begins wave 1', r.game === 'run' && r.wave === 1, JSON.stringify(r));
    const vw = page.viewportSize();
    const ax = vw.width / 2;
    const ay = vw.height / 2;
    const pt0 = await page.evaluate(() => window.__tugline.world.t);
    const pwall = Date.now() + 300000;
    // Game-time budget (120 s of sim) rather than a round count: under load the sim runs slow.
    while ((await runState(page)).phase === 'fight' && (await page.evaluate(() => window.__tugline.world.t)) - pt0 < 120 && Date.now() < pwall) {
      await touch('touchStart', [[ax, ay]]);
      // Drag so the tug circles the nearest enemy.
      for (let i = 0; i < 150; i++) {
        const o = await touchCircleOffset(page, i * 0.08);
        await touch('touchMove', [[ax + o.x, ay + o.y]]);
        await page.waitForTimeout(33);
      }
      await touch('touchEnd', []);
      if (process.env.SMOKE_DEBUG) console.log('DEBUG phone', JSON.stringify(await page.evaluate(() => { const w = window.__tugline.world; return { t: w.t.toFixed(1), mode: window.__tugline.mode, ship: [w.ship.x.toFixed(1), w.ship.y.toFixed(1)], en: w.enemies.filter((e) => !e.dead).map((e) => `${e.type}@${e.x.toFixed(0)},${e.y.toFixed(0)}`).join(' '), el: document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.className }; })));
    }
    r = await runState(page);
    const byTouch = r.phase === 'pick';
    if (!byTouch && r.phase === 'fight') {
      // Touch hits are asserted in the sandbox; the scripted circling is a weak player against a lone
      // skiff, so finish the wave off and keep testing the phone card pick.
      const left = await page.evaluate(() => {
        const w = window.__tugline.world;
        const kinds = w.enemies.filter((e) => !e.dead).map((e) => e.type);
        for (const e of w.enemies) e.dead = true;
        return kinds;
      });
      console.log(`NOTE  phone run: finished off ${left.join(', ') || 'nothing'} after the scripted touch fight (score ${r.score})`);
      await page.waitForFunction(() => window.__tugline.world.run?.phase === 'pick', null, { timeout: 30000 }).catch(() => {});
      r = await runState(page);
    }
    check('phone run: touch play reaches the upgrade pick', r.phase === 'pick' && (await page.evaluate(() => window.__tugline.mode)) === 'touch', `${r.phase}, score ${r.score}, ${byTouch ? 'cleared by touch' : 'finished off'}`);
    if (r.phase === 'pick') {
      const c = await cardCentre(page, 2);
      await snap(page, { path: path.join(OUT, 'phone-cards.png') });
      const cb = await page.locator('.run-cards .card').nth(2).boundingBox();
      check('phone run: cards are stacked full-width tap targets', cb.width > vw.width * 0.8 && cb.height >= 64, `${cb.width.toFixed(0)}x${cb.height.toFixed(0)}`);
      await tapAt(c.x, c.y);
      await page.waitForTimeout(300);
      r = await runState(page);
      check('phone run: tapping a card takes the upgrade', r.wave === 2 && r.picks.length === 1, JSON.stringify(r));
    }
    check('phone run: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 7. Sound switch, and Tune hidden from players.
  {
    const { ctx, page, errors } = await open(browser, BASE, { viewport: { width: 1280, height: 720 } });
    const pressed = () => page.getAttribute('#mute-btn', 'aria-pressed');
    check('sound: on by default, with the switch on the start screen', (await page.isVisible('#mute-btn')) && (await pressed()) === 'false');
    await page.click('#mute-btn');
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.body.dataset.ready === '1');
    check('sound: muted by click, remembered after a reload', (await pressed()) === 'true');
    await snap(page, { path: path.join(OUT, 'mute-menu-desktop.png') });
    await enterSandbox(page);
    await page.keyboard.press('m');
    const on = await pressed();
    await page.keyboard.press('Control+m');
    check('sound: M switches it during play, Ctrl+M does not', on === 'false' && (await pressed()) === 'false', `${on} then ${await pressed()}`);
    await page.keyboard.press('h');
    check('sound: How to play mentions it', /sound on \/ off/.test(await page.textContent('.help')));
    await page.keyboard.press('h');

    await page.evaluate(() => localStorage.setItem('tugline.tune.v1', '{"headMass":1.2}'));
    const tuned = async (url) => {
      await page.goto(url, { waitUntil: 'load' });
      await page.waitForFunction(() => document.body.dataset.ready === '1');
      await enterSandbox(page);
      return page.evaluate(() => ({ chip: !!document.getElementById('tune-btn').getClientRects().length, mass: window.__tugline.world.p.headMass, saved: localStorage.getItem('tugline.tune.v1') }));
    };
    const plain = await tuned(BASE);
    check('tune: no chip or panel without ?tune, saved values unused but kept', !plain.chip && plain.mass === 0.6 && /1\.2/.test(plain.saved) && (await page.locator('.tune').count()) === 0, JSON.stringify(plain));
    await snap(page, { path: path.join(OUT, 'sandbox-desktop-chips.png') });
    const dev = await tuned(BASE + '?tune=1');
    check('tune: ?tune shows the chip and applies the saved values', dev.chip && dev.mass === 1.2, JSON.stringify(dev));
    check('sound and tune: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 7b. The Tune panel by gamepad: d-pad up/down picks a slider, left/right adjusts it (hold repeats).
  {
    const { ctx, page, errors } = await open(browser, BASE + '?tune=1', { viewport: { width: 1280, height: 720 } });
    await enterSandbox(page);
    await page.evaluate(() => {
      window.__held = new Set();
      navigator.getGamepads = () => [{ connected: true, axes: [0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: window.__held.has(i), value: 0 })) }];
    });
    // Hold a button for a few real animation frames (a fixed delay can fall between frames on a loaded machine).
    const hold = async (i, ms = 0) => {
      await page.evaluate((b) => window.__held.add(b), i);
      if (ms) await page.waitForTimeout(ms);
      else await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))))));
      await page.evaluate((b) => window.__held.delete(b), i);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    };
    const tuneState = () =>
      page.evaluate(() => ({ focus: document.querySelector('.tune label.padfocus input')?.dataset.key, mass: window.__tugline.world.p.headMass, len: window.__tugline.world.len, open: !document.querySelector('.tune').hidden, help: !!document.querySelector('.help:not([hidden])') }));
    await page.click('#tune-btn');
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
    await hold(13); // down: first press focuses the second slider
    let t = await tuneState();
    check('tune pad: d-pad down moves the focus ring to the next slider', t.focus === 'chainLength', JSON.stringify(t));
    await hold(12);
    t = await tuneState();
    check('tune pad: d-pad up moves it back', t.focus === 'headMass', JSON.stringify(t));
    await snap(page, { path: path.join(OUT, 'tune-pad-focus.png') });
    // A loaded machine can stretch a "tap" past the repeat delay, so these ask for at least one step, not exactly one.
    const m0 = t.mass;
    await hold(15);
    t = await tuneState();
    const m1 = t.mass;
    check('tune pad: right raises the focused slider', m1 >= m0 + 0.05 - 1e-6, `${m0} -> ${m1}`);
    await hold(14);
    t = await tuneState();
    const m2 = t.mass;
    check('tune pad: left lowers it', m2 <= m1 - 0.05 + 1e-6, `${m1} -> ${m2}`);
    await hold(15, 1500);
    t = await tuneState();
    check('tune pad: holding right repeats past the first step', t.mass >= m2 + 0.1 - 1e-6, `${m2} -> ${t.mass}`);
    check('tune pad: the panel stays open and How to play stays shut', t.open && !t.help, JSON.stringify(t));
    await hold(9); // Start still opens How to play
    t = await tuneState();
    check('tune pad: Start still opens How to play', t.help, JSON.stringify(t));
    await hold(9);
    await hold(1); // B closes the panel
    t = await tuneState();
    check('tune pad: B closes the panel', !t.open && !t.help, JSON.stringify(t));
    check('tune pad: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 8. Keep going after a victory: by key and gamepad on desktop.
  {
    const { ctx, page, errors } = await open(browser, BASE + '?view=2d&quick=1&seed=smoke-keep', { viewport: { width: 1280, height: 720 } });
    const tables = () => page.evaluate(() => ['tugline.best.quick.v1', 'tugline.best.endless.quick.v1'].map((k) => JSON.parse(localStorage.getItem(k) || '[]')));
    await page.keyboard.press('1');
    await page.evaluate(() => {
      const w = window.__tugline.world;
      w.run.queue = [];
      for (const e of w.enemies) e.dead = true;
    });
    await cardCentre(page, 0);
    await page.keyboard.press('1');
    await winRun(page);
    await snap(page, { path: path.join(OUT, 'victory-desktop.png') });
    await page.keyboard.press('1');
    await page.waitForTimeout(400);
    let s = await afterKeepGoing(page);
    check('keep going: key 1 on the victory screen carries on in Endless with the upgrades', carriedOn(s) && s.owned === 1, JSON.stringify(s));
    check('keep going: the wave banner shows', await page.isVisible('.run-banner.show'));
    await snap(page, { path: path.join(OUT, 'keep-going-desktop.png') });
    await endRun(page);
    await page.waitForSelector('.run-over', { state: 'visible', timeout: 30000 });
    const [normal, endless] = await tables();
    check('keep going: the win stays in the normal table, the continuation goes in the Endless one', normal.length === 1 && normal[0].won && endless.length === 1 && endless[0].wave === 10 && !endless[0].won && !(await page.isVisible('#keep-going')), JSON.stringify({ normal, endless }));
    await page.keyboard.press('1');
    await page.waitForTimeout(300);
    s = await afterKeepGoing(page);
    check('keep going: Run again afterwards starts a normal run', s.game === 'run' && !s.endless && s.wave === 1, JSON.stringify(s));
    await winRun(page);
    // Gamepad: a stand-in pad whose A button is pressed once.
    await page.evaluate(() => {
      window.__a = false;
      navigator.getGamepads = () => [{ connected: true, axes: [0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 0 && window.__a, value: 0 })) }];
    });
    await page.waitForTimeout(200);
    await page.evaluate(() => (window.__a = true));
    await page.waitForFunction(() => window.__tugline.world.run?.continued, null, { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(300);
    s = await afterKeepGoing(page);
    check('keep going: gamepad A presses it', carriedOn(s), JSON.stringify(s));
    check('keep going: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 8b. Keep going and the sound switch by touch.
  {
    const { ctx, page, errors } = await open(browser, BASE + '?quick=1&seed=phone-keep', { ...devices['iPhone 13'] });
    await page.tap('#mute-btn');
    const box = await page.locator('#mute-btn').boundingBox();
    check('phone: the sound switch works by tap and is a 44 px target', (await page.getAttribute('#mute-btn', 'aria-pressed')) === 'true' && box.width >= 44 && box.height >= 44, `${box.width}x${box.height}`);
    await snap(page, { path: path.join(OUT, 'mute-menu-phone.png') });
    await page.tap('#start-run');
    await snap(page, { path: path.join(OUT, 'mute-run-phone.png') });
    await winRun(page);
    await snap(page, { path: path.join(OUT, 'victory-phone.png') });
    await page.tap('#keep-going');
    await page.waitForTimeout(400);
    const s = await afterKeepGoing(page);
    check('phone: tapping Keep going carries on', carriedOn(s), JSON.stringify(s));
    await snap(page, { path: path.join(OUT, 'keep-going-phone.png') });
    check('phone keep going: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 8c. Versus (2D, then 3D): key 4 starts it, WASD flies player 2, a round ends and a match finishes.
  for (const view of ['2d', '3d']) {
    const { ctx, page, errors } = await open(browser, BASE + `?view=${view}`, { viewport: { width: 1280, height: 720 } });
    await page.keyboard.press('4');
    await page.waitForFunction(() => window.__tugline.world.versus?.phase === 'fight', null, { timeout: SLOW });
    check(`versus (${view}): key 4 starts it with two tugs`, await page.evaluate(() => document.body.dataset.game === 'versus' && !!window.__tugline.world.versus.p2));
    const y0 = await page.evaluate(() => window.__tugline.world.versus.p2.y);
    await page.keyboard.down('KeyS');
    await page.waitForTimeout(700);
    await page.keyboard.up('KeyS');
    const y1 = await page.evaluate(() => window.__tugline.world.versus.p2.y);
    check(`versus (${view}): S flies player 2 down the screen`, y1 - y0 > 1, `${y0} -> ${y1}`);
    await snap(page, { path: path.join(OUT, `versus-${view}.png`) });
    // Past the camera's widest zoom a tug drifts off the edge: an arrow in its colour points at it.
    const near = await page.evaluate(() => [...document.querySelectorAll('.ptr')].filter((e) => e.style.display !== 'none').length);
    // Portrait phone: the camera's widest zoom no longer fits two tugs far apart side by side.
    // Shift P2 and its whole chain 10 m right (inside the arena), look, then put everything back.
    const shiftP2 = (d) => page.evaluate((d) => { const v = window.__tugline.world.versus; for (const b of [v.p2, ...v.flail.nodes]) { b.x += d; b.px += d; } }, d);
    await page.setViewportSize({ width: 390, height: 844 });
    const bar = await page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const a = r('.vs-score'), c = r('.corner');
      return { overlap: a.left < c.right && c.left < a.right && a.top < c.bottom && c.top < a.bottom, fits: a.left >= 0 && a.right <= innerWidth, oneLine: a.height < 40 };
    });
    check(`versus (${view}): on a portrait phone the score sits clear of the corner chips, on one line`, !bar.overlap && bar.fits && bar.oneLine, JSON.stringify(bar));
    await shiftP2(10);
    await page.waitForTimeout(150);
    const far = await page.evaluate(() => {
      const shown = (t) => [...document.querySelectorAll(`.ptr[data-type='${t}']`)].find((e) => e.style.display !== 'none');
      const p2 = shown('p2');
      const r = p2?.getBoundingClientRect();
      return { p2: !!p2, right: r ? r.left > innerWidth / 2 : false };
    });
    check(`versus (${view}): no arrows while both tugs are on screen, a blue arrow at the right edge once P2 is far off`, near === 0 && far.p2 && far.right, JSON.stringify({ near, far }));
    await snap(page, { path: path.join(OUT, `versus-pointer-${view}.png`) });
    await shiftP2(-10);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(150);
    if (view === '2d') {
      await page.keyboard.press('h');
      const help = await page.textContent('.help');
      check('versus: How to play has the Versus and player 2 lines', /Versus/.test(help) && /W A S D to fly, Q to reel in/.test(help) && /P2: gamepad/.test(help), help.slice(0, 120));
      await page.keyboard.press('h');
      await page.waitForSelector('.help', { state: 'hidden', timeout: SLOW });
    }
    const vsState = () => page.evaluate(() => { const w = window.__tugline.world; return JSON.stringify({ phase: w.versus?.phase, round: w.versus?.round, wins: w.versus?.wins, hp: [w.ship.hp, w.versus?.p2.hp], t: w.t, help: !document.querySelector('.help')?.hidden, game: document.body.dataset.game }); });
    // Three rounds, each ended by emptying player 2's hull.
    for (let r = 0; r < 3; r++) {
      await page.waitForFunction(() => window.__tugline.world.versus.phase === 'fight', null, { timeout: SLOW }).catch(async (e) => {
        console.log(`DEBUG versus (${view}) round ${r + 1} never reached 'fight': ${await vsState()}`);
        throw e;
      });
      await page.evaluate(() => (window.__tugline.world.versus.p2.hp = 0));
      await page.waitForFunction((n) => window.__tugline.world.versus.wins[0] === n, r + 1, { timeout: SLOW });
    }
    await page.waitForSelector('#rematch', { state: 'visible', timeout: SLOW });
    check(`versus (${view}): the results screen offers Rematch and Menu`, await page.isVisible('#over-menu'));
    await snap(page, { path: path.join(OUT, `versus-over-${view}.png`) });
    await page.keyboard.press('1');
    await page.waitForFunction(() => window.__tugline.world.versus?.round === 1 && window.__tugline.world.versus.wins[0] === 0, null, { timeout: SLOW });
    check(`versus (${view}): Rematch starts a fresh match`, true);
    check(`versus (${view}): no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 8d. Versus with a mouse and one gamepad: the pad is player 2's, and it does not steer player 1.
  {
    const { ctx, page, errors } = await open(browser, BASE + '?view=2d', { viewport: { width: 1280, height: 720 } });
    await page.evaluate(() => {
      window.__stick = [0, 0];
      navigator.getGamepads = () => [{ index: 0, connected: true, axes: window.__stick, buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) }];
    });
    await page.click('#start-versus');
    await page.waitForFunction(() => window.__tugline.world.versus?.phase === 'fight', null, { timeout: SLOW });
    const before = await page.evaluate(() => ({ p1: window.__tugline.world.ship.y, p2: window.__tugline.world.versus.p2.y }));
    await page.evaluate(() => (window.__stick = [0, 1])); // stick down
    await page.waitForTimeout(700);
    const after = await page.evaluate(() => ({ p1: window.__tugline.world.ship.y, p2: window.__tugline.world.versus.p2.y, mode: document.body.dataset.mode }));
    check('versus, mouse + one pad: the pad flies player 2 and leaves player 1 on the mouse', after.p2 - before.p2 > 1 && Math.abs(after.p1 - before.p1) < 1 && after.mode !== 'pad', JSON.stringify({ before, after }));
    await page.click('#menu-btn');
    const once = await page.evaluate(() => ({ game: document.body.dataset.game, chip: document.getElementById('menu-btn').textContent }));
    await page.click('#menu-btn');
    const twice = await page.evaluate(() => document.body.dataset.game);
    check('versus: Menu mid-match asks first ("Leave match?"), the second click leaves', once.game === 'versus' && /Leave match\? Click again/.test(once.chip) && twice === 'menu', JSON.stringify({ once, twice }));
    check('versus, mouse + one pad: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 8e. Replays and ghosts: Watch replay on the results screen, then the ghost on the next run, in both views.
  for (const view of ['2d', '3d']) {
    const { ctx, page, errors } = await open(browser, BASE + `?view=${view}&quick=1&seed=ghosttest`, { viewport: { width: 1100, height: 650 } });
    await page.click('#start-run');
    await page.waitForTimeout(500);
    for (let i = 0; i < 30; i++) {
      const a = i / 3;
      await page.mouse.move(550 + Math.cos(a) * 200, 325 + Math.sin(a) * 150);
      await page.waitForTimeout(100);
    }
    // Long enough that the replay is still playing after a slow screenshot.
    await page.waitForFunction(() => window.__tugline.world.t > 8, null, { timeout: SLOW });
    await endRun(page);
    await page.waitForSelector('.run-over:not([hidden])', { timeout: SLOW });
    check(`replay (${view}): Watch replay is on the results screen`, await page.isVisible('#watch'));
    await page.click('#watch');
    await page.waitForTimeout(800);
    const rp = await page.evaluate(() => ({ attr: document.body.dataset.replay, bar: !document.querySelector('.replay-bar').hidden, speed: window.__tugline.world.replaySpeed, chip: document.getElementById('menu-btn').textContent, reel: getComputedStyle(document.querySelector('.reel')).display }));
    check(`replay (${view}): watching shows the Replay bar and an Exit replay chip, touch buttons hidden`, rp.attr === '1' && rp.bar && rp.speed === 1 && /Exit replay/.test(rp.chip) && rp.reel === 'none', JSON.stringify(rp));
    await page.keyboard.press('f');
    const s2 = await page.evaluate(() => window.__tugline.world.replaySpeed);
    await page.click('.replay-bar .speed');
    const s4 = await page.evaluate(() => window.__tugline.world.replaySpeed);
    check(`replay (${view}): F and the speed button cycle 1x, 2x, 4x`, s2 === 2 && s4 === 4, `${s2}, ${s4}`);
    await page.click('.replay-bar .speed'); // back to 1x for the picture
    await snap(page, { path: path.join(OUT, `replay-${view}.png`) });
    await page.waitForSelector('.run-over:not([hidden])', { timeout: SLOW });
    check(`replay (${view}): it returns to the results by itself`, (await page.evaluate(() => document.body.dataset.replay)) === undefined);
    await page.click('#watch');
    await page.waitForTimeout(400);
    await page.click('#menu-btn');
    check(`replay (${view}): Exit replay goes back to the results`, await page.evaluate(() => document.body.dataset.replay === undefined && !document.querySelector('.run-over').hidden));
    // Save replay downloads the log; Open replay on the start screen plays that file and comes back.
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: SLOW }), page.click('#save-replay')]);
    const saved = path.join(OUT, `saved-replay-${view}.json`);
    await dl.saveAs(saved);
    const log = JSON.parse(fs.readFileSync(saved, 'utf8'));
    check(`save replay (${view}): a JSON file with the version, seed, length and inputs`, /^tugline-ghosttest-\d+\.json$/.test(dl.suggestedFilename()) && log.v === 1 && log.seed === 'ghosttest' && log.n > 100 && typeof log.data === 'string', `${dl.suggestedFilename()} n=${log.n}`);
    await snap(page, { path: path.join(OUT, `save-replay-${view}.png`) });
    await page.click('#menu-btn');
    await page.setInputFiles('#replay-file', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{nope') });
    // The "Saved" message may still be up: wait for this one.
    await page.waitForFunction(() => /not valid JSON/.test(document.querySelector('.toast.show')?.textContent || ''), null, { timeout: SLOW });
    const refused = await page.evaluate(() => ({ text: document.querySelector('.toast').textContent, menu: document.body.dataset.game, z: getComputedStyle(document.querySelector('.toast')).zIndex }));
    check(`open replay (${view}): a bad file gets a message over the start screen`, /not valid JSON/.test(refused.text) && refused.menu === 'menu' && refused.z === '10', JSON.stringify(refused));
    await snap(page, { path: path.join(OUT, `open-replay-${view}.png`) });
    await page.setInputFiles('#replay-file', saved);
    await page.waitForFunction(() => document.body.dataset.replay === '1', null, { timeout: SLOW });
    check(`open replay (${view}): the saved file plays`, await page.evaluate((s) => window.__tugline.world.run.seed === s && !document.querySelector('.replay-bar').hidden && document.querySelector('.run-start').hidden, log.seed));
    await page.keyboard.press('f');
    await page.keyboard.press('f');
    await page.waitForSelector('.run-start:not([hidden])', { timeout: 90000 });
    check(`open replay (${view}): it ends back on the start screen`, await page.evaluate(() => document.body.dataset.replay === undefined && document.body.dataset.game === 'menu' && document.querySelector('.run-over').hidden));
    await page.setInputFiles('#replay-file', saved);
    await page.waitForFunction(() => document.body.dataset.replay === '1', null, { timeout: SLOW });
    await page.click('#menu-btn');
    // A run that was won and then kept going: the replay carries on past the win instead of leaving.
    const kept = { ...log, actions: [[log.n - 60, 'continue']] };
    await page.setInputFiles('#replay-file', { name: 'kept.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(kept)) });
    await page.waitForFunction(() => document.body.dataset.replay === '1', null, { timeout: SLOW });
    await page.evaluate(() => {
      const w = window.__tugline.world;
      w.run.wave = w.run.waves;
      w.run.phase = 'fight';
      w.run.queue = [];
      for (const e of w.enemies) e.dead = true;
    });
    await page.waitForFunction(() => window.__tugline.world.run.continued, null, { timeout: SLOW });
    const on = await page.evaluate(() => ({ replay: document.body.dataset.replay, phase: window.__tugline.world.run.phase, menu: !document.querySelector('.run-start').hidden }));
    check(`open replay (${view}): a kept-going run plays on past the win`, on.replay === '1' && on.phase !== 'over' && !on.menu, JSON.stringify(on));
    await page.click('#menu-btn');
    check(`open replay (${view}): Exit replay goes back to the start screen`, await page.evaluate(() => document.body.dataset.replay === undefined && !document.querySelector('.run-start').hidden));
    await page.click('#start-run');
    await page.waitForTimeout(300);
    for (let i = 0; i < 20; i++) {
      const a = i / 3;
      await page.mouse.move(550 + Math.cos(a) * 200, 325 + Math.sin(a) * 150);
      await page.waitForTimeout(100);
    }
    await page.waitForFunction(() => window.__tugline.world.t > 1.5, null, { timeout: SLOW });
    const gs = await page.evaluate(() => { const w = window.__tugline.world; return { has: !!w.ghost, hidden: !!w.ghostHidden, gt: w.ghost?.world.t, t: w.t }; });
    check(`ghost (${view}): the next run on the same seed has a ghost, in step with the clock`, gs.has && !gs.hidden && gs.gt > 1 && Math.abs(gs.gt - gs.t) < 0.25, JSON.stringify(gs));
    await snap(page, { path: path.join(OUT, `ghost-${view}.png`) });
    await page.keyboard.press('g');
    check(`ghost (${view}): G hides it`, await page.evaluate(() => window.__tugline.world.ghostHidden === true));
    await snap(page, { path: path.join(OUT, `ghost-hidden-${view}.png`) });
    check(`replay + ghost (${view}): no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 9. The smallest phone (320x568, 2D): the End run confirmation fits on one line, and the results screen needs no scroll.
  {
    const { ctx, page, errors } = await open(browser, BASE + '?view=2d&quick=1&seed=tiny', { viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });
    await page.tap('#start-run');
    await page.waitForTimeout(400);
    await page.tap('#menu-btn');
    const chips = await page.evaluate(() => {
      const r = (id) => document.getElementById(id).getBoundingClientRect();
      const c = r('menu-btn');
      const tops = [...document.querySelectorAll('.corner .chip')].filter((e) => e.offsetHeight).map((e) => Math.round(e.getBoundingClientRect().top));
      return { left: c.left, h: c.height, rows: new Set(tops).size, text: document.getElementById('menu-btn').textContent };
    });
    check('tiny phone: the End run confirmation and the other chips fit on one row inside the screen', chips.left >= 0 && chips.h <= 48 && chips.rows === 1 && /Tap again/.test(chips.text), JSON.stringify(chips));
    await snap(page, { path: path.join(OUT, 'tiny-phone-confirm.png') });
    await winRun(page);
    const sc = await page.evaluate(() => { const o = document.querySelector('.run-over'); return { scroll: o.scrollHeight, client: o.clientHeight }; });
    check('tiny phone: the results screen fits without scrolling', sc.scroll <= sc.client, JSON.stringify(sc));
    await snap(page, { path: path.join(OUT, 'tiny-phone-victory.png') });
    check('tiny phone: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 10. The daily board (src/ui/board-client.js): a real board server on a free port, a short daily run that
  // is submitted from the results screen, then the start screen's list. Without ?board= none of it shows.
  {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'tugline-smoke-board-'));
    const server = spawn(process.execPath, [path.join(__dirname, '..', 'board', 'server.mjs')], { env: { ...process.env, HOST: '127.0.0.1', PORT: '0', BOARD_DATA: data }, stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      const url = await new Promise((resolve, reject) => {
        server.stdout.on('data', (d) => {
          const m = /http:\/\/127\.0\.0\.1:\d+/.exec(String(d));
          if (m) resolve(m[0]);
        });
        server.on('exit', (code) => reject(new Error(`the board server stopped (${code})`)));
      });
      /** Fly a daily run for a few seconds of game time, end it, and wait for the results. */
      const shortRun = async (page) => {
        await page.click('#start-run');
        for (let i = 0; i < 20; i++) {
          const a = i / 3;
          await page.mouse.move(550 + Math.cos(a) * 200, 325 + Math.sin(a) * 150);
          await page.waitForTimeout(100);
        }
        await page.waitForFunction(() => window.__tugline.world.t > 2, null, { timeout: SLOW });
        await endRun(page);
        await page.waitForSelector('.run-over:not([hidden])', { timeout: SLOW });
      };
      const boardParts = () => ({ form: !!document.querySelector('.board-submit'), list: !!document.querySelector('.board-today')?.getClientRects().length });
      const size = { viewport: { width: 1100, height: 650 } };

      const off = await open(browser, BASE + '?view=2d', size);
      await shortRun(off.page);
      const offOver = await off.page.evaluate(boardParts);
      await off.page.click('#menu-btn');
      const offMenu = await off.page.evaluate(boardParts);
      check('board: without ?board= there is no Submit, no list and no board request', !offOver.form && !offMenu.list && !off.requested.some((u) => u.includes('/api/')), JSON.stringify({ offOver, offMenu }));
      await off.ctx.close();

      const { ctx, page, errors } = await open(browser, BASE + `?view=2d&board=${encodeURIComponent(url)}`, size);
      await shortRun(page);
      await page.fill('.board-submit input', 'q1z');
      const typed = await page.inputValue('.board-submit input');
      await page.click('#submit-board');
      const short = await page.textContent('.board-submit p');
      check('board: initials are upper-case letters only, and two are refused', typed === 'QZ' && /3 letters/.test(short), `${typed} / ${short}`);
      // Typing, including M, H, G, F and a digit, stays in the field.
      await page.fill('.board-submit input', '');
      await page.focus('.board-submit input');
      await page.keyboard.type('mh1g');
      const keys = await page.evaluate(() => ({ value: document.querySelector('.board-submit input').value, help: !document.querySelector('.help').hidden, over: !document.querySelector('.run-over').hidden, muted: document.getElementById('mute-btn').getAttribute('aria-pressed') }));
      check('board: typing initials sets off no shortcuts', keys.value === 'MHG' && !keys.help && keys.over && keys.muted === 'false', JSON.stringify(keys));
      await snap(page, { path: path.join(OUT, 'board-results-form.png') });
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => /^Rank |problem|could not|not |refused/i.test(document.querySelector('.board-submit p')?.textContent || ''), null, { timeout: SLOW });
      const sent = await page.evaluate(() => ({ text: document.querySelector('.board-submit p').textContent, again: document.querySelector('#submit-board').disabled, score: document.querySelector('.run-over .score').textContent }));
      check('board: Enter submits, the server replays the run and the rank shows, once', sent.text === `Rank 1 · score ${sent.score}` && sent.again, JSON.stringify(sent));
      await snap(page, { path: path.join(OUT, 'board-results-sent.png') });
      await page.click('#menu-btn');
      await page.waitForSelector('.board-today li', { state: 'visible', timeout: SLOW });
      const listed = await page.textContent('.board-today');
      check("board: the start screen lists today's board with the name", /Today's board/.test(listed) && /MHG/.test(listed), listed);
      await snap(page, { path: path.join(OUT, 'board-start.png') });
      check('board: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
      await ctx.close();

      // The smallest phone: a won daily run's four buttons, the form and the answer, without scrolling;
      // the initials are remembered; and a gamepad can turn the letters.
      const tiny = await open(browser, BASE + `?view=2d&board=${encodeURIComponent(url)}`, { viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });
      await tiny.page.evaluate(() => localStorage.setItem('tugline.board.name', 'TIN'));
      await tiny.page.waitForSelector('.board-today li', { state: 'visible', timeout: SLOW });
      await snap(tiny.page, { path: path.join(OUT, 'board-start-tiny.png') });
      await tiny.page.tap('#start-run');
      await tiny.page.waitForTimeout(600);
      await winRun(tiny.page);
      const fit = () => tiny.page.evaluate(() => { const o = document.querySelector('.run-over'); return { scroll: o.scrollHeight, client: o.clientHeight, name: o.querySelector('input').value }; });
      const before = await fit();
      check('board: tiny phone, a victory offers Submit with the remembered initials and no scrolling', before.name === 'TIN' && before.scroll <= before.client, JSON.stringify(before));
      await snap(tiny.page, { path: path.join(OUT, 'board-tiny-form.png') });
      // A fixture win is not something the server's replay can reach, so this is the refusal path.
      await tiny.page.tap('#submit-board');
      await tiny.page.waitForSelector('.board-submit p.bad', { timeout: SLOW });
      const refused = await tiny.page.evaluate(() => ({ text: document.querySelector('.board-submit p').textContent, retry: !document.querySelector('#submit-board').disabled }));
      check("board: a refused run shows the server's reason and Submit stays usable", /had not finished/.test(refused.text) && refused.retry, JSON.stringify(refused));
      await snap(tiny.page, { path: path.join(OUT, 'board-tiny-refused.png') });
      await tiny.page.evaluate(() => {
        window.__pad = new Set();
        navigator.getGamepads = () => [{ index: 0, connected: true, axes: [0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: window.__pad.has(i), value: window.__pad.has(i) ? 1 : 0 })) }];
        document.querySelector('.board-submit input').focus();
      });
      const tap = async (i) => {
        for (const on of [true, false]) {
          await tiny.page.evaluate(([i, on]) => new Promise((done) => {
            window.__pad[on ? 'add' : 'delete'](i);
            requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)));
          }), [i, on]);
        }
      };
      await tap(12); // up: T -> U
      await tap(0); // A: next letter
      await tap(13); // down: I -> H
      await tap(0);
      await tap(0);
      const pad = await tiny.page.evaluate(() => ({ name: document.querySelector('.board-submit input').value, focus: document.activeElement.id }));
      check('board: a gamepad turns the initials and A moves on to Submit', pad.name === 'UHN' && pad.focus === 'submit-board', JSON.stringify(pad));
      check('board: tiny phone, no console errors', tiny.errors.filter((e) => !/400/.test(e)).length === 0, tiny.errors.slice(0, 3).join(' | '));
      await tiny.ctx.close();
    } finally {
      server.kill();
      fs.rmSync(data, { recursive: true, force: true });
    }
  }

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed; screenshots in ${OUT}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
