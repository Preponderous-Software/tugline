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
  page.setDefaultTimeout(90000); // shared machines can be slow: screenshots under load take a while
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

(async () => {
  const browser = await chromium.launch({ args: GL });

  // 1. Desktop, 3D by default, mouse.
  {
    const { ctx, page, errors } = await open(browser, BASE, { viewport: { width: 1280, height: 720 } });
    check('desktop: start screen offers a run and the sandbox', (await page.isVisible('#start-run')) && (await page.isVisible('#start-sandbox')));
    await page.screenshot({ path: path.join(OUT, 'desktop-start.png') });
    await enterSandbox(page);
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
    await enterSandbox(page);
    await circleMouse(page, 8);
    const s = await stats(page);
    check('2D: plays and lands hits', s.view === '2d' && s.hits > 0, `hits ${s.hits}`);
    check('2D: three.js is not downloaded', !requested.some((u) => u.includes('three.module')));
    await page.screenshot({ path: path.join(OUT, 'desktop-2d.png') });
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
    await page.tap('#tune-btn');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(OUT, 'phone-tune.png') });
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
    await page.screenshot({ path: path.join(OUT, 'run-banner.png') });
    let shot = false;
    for (let i = 0; i < 12 && (await runState(page)).phase === 'fight'; i++) {
      await circleMouse(page, 4, 9, true);
      if (!shot && (await runState(page)).enemies > 0) {
        await page.screenshot({ path: path.join(OUT, 'run-fight-3d.png') });
        shot = true;
      }
    }
    r = await runState(page);
    check('run: circling the mouse clears wave 1', r.phase === 'pick', `${r.phase}, score ${r.score}, hp ${r.hp?.toFixed(0)}`);
    const c = await cardCentre(page, 1);
    check('run: three upgrade cards are offered', (await page.locator('.run-cards .card').count()) === 3);
    await page.screenshot({ path: path.join(OUT, 'run-cards-desktop.png') });
    await page.mouse.click(c.x, c.y);
    await page.waitForTimeout(300);
    r = await runState(page);
    check('run: clicking a card takes the upgrade and starts wave 2', r.wave === 2 && r.picks.length === 1 && !(await page.isVisible('.run-cards')), JSON.stringify(r));
    // Wave 2 by mouse, then pick with the keyboard.
    for (let i = 0; i < 12 && (await runState(page)).phase === 'fight'; i++) await circleMouse(page, 4, 9, true);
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
    await page.screenshot({ path: path.join(OUT, 'run-enemies-3d.png') });
    await page.click('#menu-btn');
    await page.waitForSelector('.run-over:not([hidden])', { timeout: 15000 }).catch(() => {});
    r = await runState(page);
    const overText = (await page.isVisible('.run-over')) ? await page.textContent('.run-over') : '';
    check('run: End run shows the game-over screen with score and best', r.phase === 'over' && /Tug lost/.test(overText) && /(New best|Best)/.test(overText), overText.slice(0, 80));
    await page.screenshot({ path: path.join(OUT, 'run-over-desktop.png') });
    const best = await page.evaluate(() => JSON.parse(localStorage.getItem('tugline.best.quick.v1') || '[]'));
    check('run: the score is saved to the local best table', best.length === 1 && best[0].score === r.score, JSON.stringify(best));
    await page.click('#over-sandbox');
    await page.waitForTimeout(300);
    const sb = await page.evaluate(() => ({ dummies: window.__tugline.world.dummies.length, run: !!window.__tugline.world.run, regen: window.__tugline.world.p.shipRegen, game: document.body.dataset.game }));
    check('run: Sandbox after a run restores the practice arena', sb.dummies === 5 && !sb.run && sb.regen > 0 && sb.game === 'sandbox', JSON.stringify(sb));
    const h0 = (await stats(page)).hits;
    await circleMouse(page, 8);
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
    await page.screenshot({ path: path.join(OUT, 'run-enemies-2d.png') });
    check('run 2D: three.js is not downloaded', !requested.some((u) => u.includes('three.module')));
    check('run 2D: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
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
    await page.screenshot({ path: path.join(OUT, 'phone-start.png') });
    const sb = await page.locator('#start-run').boundingBox();
    check('phone run: Start run is a big tap target', sb.height >= 64 && sb.width >= 240, `${sb.width.toFixed(0)}x${sb.height.toFixed(0)}`);
    await tapAt(sb.x + sb.width / 2, sb.y + sb.height / 2);
    await page.waitForTimeout(500);
    let r = await runState(page);
    check('phone run: tapping Start run begins wave 1', r.game === 'run' && r.wave === 1, JSON.stringify(r));
    const vw = page.viewportSize();
    const ax = vw.width / 2;
    const ay = vw.height / 2;
    for (let round = 0; round < 16 && (await runState(page)).phase === 'fight'; round++) {
      await touch('touchStart', [[ax, ay]]);
      // Drag so the tug circles the nearest enemy.
      for (let i = 0; i < 150; i++) {
        const o = await touchCircleOffset(page, i * 0.08);
        await touch('touchMove', [[ax + o.x, ay + o.y]]);
        await page.waitForTimeout(33);
      }
      await touch('touchEnd', []);
    }
    r = await runState(page);
    check('phone run: touch circles clear wave 1', r.phase === 'pick', `${r.phase}, score ${r.score}`);
    if (r.phase === 'pick') {
      const c = await cardCentre(page, 2);
      await page.screenshot({ path: path.join(OUT, 'phone-cards.png') });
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

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed; screenshots in ${OUT}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
