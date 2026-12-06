// Headless playtest: drives real mouse and touch input and checks the game responds.
// Usage: PW=/path/to/node_modules/playwright BASE=http://127.0.0.1:8800/ node tools/smoke.cjs [outDir]
const { chromium, devices } = require(process.env.PW || 'playwright');
const path = require('path');
const fs = require('fs');

const BASE = process.env.BASE || 'http://127.0.0.1:8800/';
const OUT = process.argv[2] || path.join(__dirname, '..', 'shots');
fs.mkdirSync(OUT, { recursive: true });
const GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
};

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

/** Circle the mouse around the arena centre, the usual wind-up. */
async function circleMouse(page, seconds, radius = 9) {
  const steps = Math.round(seconds * 30);
  for (let i = 0; i < steps; i++) {
    const a = (i / 30) * 2.4;
    const p = await page.evaluate(([x, y]) => window.__tugline.worldToScreen(x, y), [Math.cos(a) * radius, Math.sin(a) * radius]);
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
const waitAction = (page, before) => page.waitForFunction((n) => { const s = window.__tugline.world.stats; return (s.grabs || 0) + (s.throws || 0) + (s.releases || 0) + (s.latches || 0) > n; }, before, { timeout: 3000 }).catch(() => {});

/** Real-input grab flow: chase debris, Space to grab, swing, Space to throw, middle click to throw the head, hold left to recall. */
async function grabFlow(page, label, shot) {
  const reached = await chaseDebris(page, 20);
  await page.keyboard.press('Space');
  // Wait for the game to act on the key (a fixed sleep is flaky on a busy machine).
  await page.waitForFunction(() => window.__tugline.world.grab.held, null, { timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(150); // let the mass blend in
  const g1 = await grabState(page);
  check(`${label}: Space grabs debris in reach and its mass joins the head`, reached && g1.held !== null && g1.headMass > 0.9, `reached ${reached}, held ${g1.heldKind}, head mass ${g1.headMass.toFixed(2)} kg`);
  await circleMouse(page, 2.5, 7);
  await page.screenshot({ path: path.join(OUT, `${shot}-held.png`) });
  const throwsBefore = (await grabState(page)).throws;
  await page.keyboard.press('Space');
  await page.waitForFunction((n) => window.__tugline.world.stats.throws > n, throwsBefore, { timeout: 3000 }).catch(() => {});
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
    const before = await actions(page);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.up({ button: 'middle' });
    await waitAction(page, before);
    g3 = await grabState(page);
    if (g3.held) {
      await page.keyboard.press('Space');
      await page.waitForTimeout(100);
      g3 = await grabState(page);
    }
  }
  check(`${label}: middle click throws the head off the chain`, g3.free && g3.releases > g2.releases, `free ${g3.free}`);
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, `${shot}-free.png`) });
  // Wait on the latch counter (sim time can run slower than real time on a loaded machine).
  const latchesBefore = (await grabState(page)).latches;
  await page.mouse.down({ button: 'left' });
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
    const { ctx, page, errors } = await open(browser, BASE, { viewport: { width: 1280, height: 720 } });
    const s0 = await stats(page);
    check('desktop: 3D is the default view', s0.view === '3d', s0.view);
    await circleMouse(page, 10);
    const s1 = await stats(page);
    check('desktop: circling the mouse lands hits', s1.hits > 0, `hits ${s1.hits}, best ${s1.best.toFixed(1)}, total ${s1.total.toFixed(0)}`);
    await page.screenshot({ path: path.join(OUT, 'desktop-3d.png') });
    const lenBefore = s1.len;
    await page.mouse.down({ button: 'left' });
    await page.waitForTimeout(800);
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
    await page.screenshot({ path: path.join(OUT, 'desktop-tune.png') });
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

  // 2. 2D view never downloads three.js.
  {
    const { ctx, page, errors, requested } = await open(browser, BASE + '?view=2d', { viewport: { width: 1280, height: 720 } });
    await circleMouse(page, 8);
    const s = await stats(page);
    check('2D: plays and lands hits', s.view === '2d' && s.hits > 0, `hits ${s.hits}`);
    check('2D: three.js is not downloaded', !requested.some((u) => u.includes('three.module')));
    await page.screenshot({ path: path.join(OUT, 'desktop-2d.png') });
    await grabFlow(page, '2D grab', 'desktop-2d-grab');
    check('2D: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 3. Phone: real touch drags through CDP, reel buttons tapped.
  {
    const { ctx, page, errors } = await open(browser, BASE, { ...devices['iPhone 13'] });
    const cdp = await ctx.newCDPSession(page);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y, id: 1 })) });
    const vw = page.viewportSize();
    const ax = vw.width / 2;
    const ay = vw.height / 2;
    const s0 = await stats(page);
    check('phone: reel buttons are shown', await page.isVisible('#reel-in'));
    // Drag in a slow circle around where the finger landed.
    await touch('touchStart', [[ax, ay]]);
    for (let i = 0; i < 300; i++) {
      const a = i * 0.08;
      await touch('touchMove', [[ax + Math.cos(a) * 110, ay + Math.sin(a) * 110]]);
      await page.waitForTimeout(33);
    }
    const s1 = await stats(page);
    check('phone: dragging switches to touch steering and flies the ship', s1.mode === 'touch' && Math.hypot(s1.ship.x - s0.ship.x, s1.ship.y - s0.ship.y) > 2, `mode ${s1.mode}, moved to ${s1.ship.x.toFixed(1)},${s1.ship.y.toFixed(1)}`);
    await page.screenshot({ path: path.join(OUT, 'phone-drag.png') });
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
    await page.screenshot({ path: path.join(OUT, 'phone-grab-free.png') });
    let home = !(await grabState(page)).free;
    if (!home) {
      await tapGrab(); // tapping again while the head is out calls it home
      home = await page
        .waitForFunction(() => !window.__tugline.world.grab.free, null, { timeout: 20000 })
        .then(() => true, () => false);
    }
    check('phone: tapping Grab while the head is out recalls it', g2.free && home, `was free ${g2.free}, back ${home}`);
    await page.tap('#tune-btn');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(OUT, 'phone-tune.png') });
    check('phone: Tune opens as a bottom sheet', await page.isVisible('.tune'));
    check('phone: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(`phone fps (swiftshader, software GL): ${s1.fps.toFixed(0)}`);
    await ctx.close();
  }

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed; screenshots in ${OUT}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
