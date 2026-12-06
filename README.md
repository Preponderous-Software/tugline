# Tugline

A physics toy and the start of a game. You fly a salvage tug, and a heavy head swings from a chain behind it. You never aim the head. You move the tug, and the head follows on its own path. Damage depends on how fast the head is closing on a target when it lands, so momentum is your weapon.

Tugline is inspired by how *Arcanorum* (Bored.com, 2009) and *Hammerfight* (2009) feel. The setting, art and code are original.

Status: **prototype, v0.2 in progress.** One arena with a sandbox (five practice hulks, a sparring post, seven pieces of salvage to grab) and a wave run (see **Runs**).

## Play it

Online: **https://tugline.play.danielstephenson.dev**

Or run it from a clone:

```sh
git clone https://github.com/Preponderous-Software/tugline && cd tugline
python3 -m http.server 8800 --bind 127.0.0.1   # then open http://localhost:8800/
```

You need a static server because ES modules don't load from `file://`. To start in a particular view, add `?view=2d` or `?view=3d` to the URL.

## Controls

The engine is a spring with a force cap. Every input device sets an **offset**, and the tug flies toward the point that far from itself.

| | Fly | Reel in | Reel out | Grab / throw |
|---|---|---|---|---|
| Mouse + keyboard | Point where you want to be | Hold left button / scroll up | Hold right button / scroll down | **Space** or middle click |
| Touch | Drag from wherever your finger lands; lift to brake | Hold **Reel in** | Hold **Reel out** | Tap **Grab** |
| Gamepad | Left stick | RT | LT | A |

**Help and pause:** press **H**, **?** or **Esc** (or the **?** chip in the corner) to pause and open How to play; press it again to carry on. A run also pauses when the window loses focus.

**Reeling in** while the head is swinging makes it spin faster, the way a figure skater speeds up by pulling their arms in. Swing wide on a long chain, then reel in just before you hit.

**Grab anything.** Salvage drifts around the arena: scrap plates (0.4 kg), fuel tanks (1.2 kg) and dead satellites (2.5 kg). When your head touches one, a dashed blue ring shows it's in reach. Press Grab and it latches onto the end of the chain and becomes your weapon: its mass blends in over 100 ms, so a satellite hits more than five times as hard as the bare head but drags the tug around, and a scrap plate stays quick. Catching something still slows your swing, because its momentum is shared. Press Grab again to let go: it flies off at the speed it was swinging and hurts any hulk it hits, using its own mass. A fuel tank thrown into a hulk above 16 m/s bursts and splashes damage nearby, and a new one drifts in 8 seconds later.

**Throw and recall the head.** Press Grab with nothing in reach and the head comes off the chain and flies on by itself; it still hits hulks. Your tug is unarmed until it's back. Hold Reel in (or press Grab again) to winch it home: it flies back at up to 20 m/s, slowing as it arrives, and the tug feels the pull. It re-latches when it's within 2.4 m. A free head (and any thrown salvage) is tested along its whole path each substep, so it can't pass through a hulk however fast it goes.

**Parry:** if your head and the sparring post's red head collide fast (above 8 m/s closing speed), both bounce off hard, nobody takes damage, and both are stunned for a moment.

**Gravity well:** a dead reactor core sits off to the lower right of the arena. It pulls the tug, the chain and the head toward it, so a swing that passes close bends round it and speeds up. Bank swings off it the way a probe slingshots round a planet. In 3D it shows as a dark core in a swirling accretion disc; in both views, dashed rings mark where the pull reaches 6, 2.5 and 1.2 m/s². The **Gravity well pull** slider sets its strength, and 0 switches it off.

**Tune** (top right) opens live sliders for the physics. Your values are saved in the browser. **Copy values** puts them on the clipboard as JSON, so you can paste back numbers you liked.

**2D / 3D:** 3D is the default. The 2D view is a full fallback that never downloads three.js. The game remembers which one you picked, and it switches to 2D if WebGL won't start.

## Runs

The start screen offers **Start run**, **Endless** and **Sandbox**. Sandbox is the practice arena described above, unchanged. A run is a fight of about 10 minutes through 8 waves and a boss in the debris belt:

- **Enemies** are physics bodies, so your head knocks them around, and they hurt you through the same impact rule (`0.25 · m · (v − 6)²` with *their* mass and the closing speed).
  - **Pirate skiff**: light and fast. It lines up (it glows), then rams you.
  - **Rival tug**: it has its own chain and head, and it circles you to swing. Head-on clashes can be parried.
  - **Turret buoy**: heavy and slow. It keeps its distance and fires slugs. Bat a slug with your head and it hurts whatever it hits next.
  - **Mine**: it drifts toward you and blows up on contact. Tap it gently and it flies off armed, then blows up on the next enemy it touches.
  - **The Breaker (boss)**: a big rival tug with a 1.4 kg head and 500 hp. At half health it calls in skiffs.
- **Upgrades:** after each wave, pick 1 of 3 (click, tap, keys 1/2/3, or the gamepad d-pad and A). Each one changes the physics: Long line, Wrecking ball, Bungee line, Hauler engine, Deflector rim, Magnet head, Twin head, Fast winch, Spring plating and Ram prow. The run's seed decides which three you're offered, so the same seed always offers the same choices.
- **Health:** the hull has 150 hp in a run and doesn't regenerate. You get 35 hp back with each upgrade. The red ring around the tug is your health.
- **Score** is the damage you deal times a hit-speed multiplier: 1× at 10 m/s closing speed, rising to 3× at 30 m/s. Knocking an enemy into another one, and batted slugs and mines, also score.
- **Endless:** a third button on the start screen (key **2**; Sandbox is now **3**). Waves are generated from the daily seed and never stop: they start small, pass the normal run's size around wave 8, and a Breaker arrives every 5th wave. Later waves have tougher hulls and harder hits, no more than 12 enemies are out at once (the rest of the wave waits its turn), and once the upgrades run out you're offered an Overhaul (full hull). Endless keeps its own best table.
- **Daily seed:** the seed is today's date, so everyone gets the same run that day. The best 10 scores are kept in this browser's localStorage (`tugline.best.v1`).
- **URL parameters for testing:** `?seed=anything` sets the seed, and `?quick=1` makes every wave a single weak enemy. Quick runs keep their scores in a separate table.

The code: `src/sim/enemies.js` holds the enemy bodies, AI and contacts. `src/game/run.js` holds the waves, upgrades, seeds and score table, as pure logic. `src/ui/run-ui.js` and `run-ui.css` hold the screens, the cards and the off-screen pointers. `src/view/run-2d.js` and `run-3d.js` draw the enemies. The run plugs into the world through `world.plugins`, which is empty in the sandbox. `node tools/run-bot.mjs [seed] [quick]` runs a crude bot through a whole run and prints how each wave went.

## How it works

- `src/sim/`: the pure simulation. It has no DOM and no randomness, and it's tested with `node --test`.
  - Every body is a Verlet particle.
  - The chain is a set of max-length position constraints, so it can go slack. The tug, the links and the head all share mass, so the head pulls the tug as hard as the tug pulls the head.
  - The sim runs at a fixed 120 Hz, split into 6 substeps with 2 constraint passes each.
- `src/sim/gravity.js`: the gravity well. `gravityAccel(w, x, y)` is a pure function: a softened inverse square, `wellStrength / (d² + r²)`, capped at `wellAccelMax`. `world.js` calls `applyGravity` once per substep in the force phase, on the tug, every link and the head.
- `src/fx.js`: sparks, shock rings, screen shake, the head's trail, hit blooms and the debris plates from broken hulks (render only, and they drift into the well). They all scale with impact energy and keep moving during hitstop.
- `src/view/three-view.js` and `src/view/canvas-view.js`: two views of the same flat world. In 3D, the world lies on the y = 0 plane.
- `src/sim/debris.js`, `src/sim/grab.js`, `src/sim/phys.js`: the salvage, the grab/throw/recall rules and the small helpers they share (including the swept-circle test). `world.js` calls into them at the points marked `GRAB HOOK`.
- `src/input.js`: mouse, keyboard, touch and gamepad all reduce to one `{ ox, oy, reel, grab }`. `grab` is true on the tick after a press, not while it's held.
- `src/ui/`: the contextual HUD (aim ring, name tags, damage numbers, short toasts, the touch drag line), the Tune panel, How to play (`help.js`), the first-run coach line (`coach.js`) and the run screens (`run-ui.js`).

### Starting numbers (ship radius = 1 m)

| | |
|---|---|
| Ship / head mass | 1.0 / 0.6 kg |
| Chain | 3.5 m, 8 links, reels between 1.5 and 5 m at 1.5 m/s |
| Engine | spring k = 40, critically damped, capped at 30 N |
| Damage | `0.25 · m_head · max(0, v_closing − 6)²`, capped at 60 per hit. A 20 m/s hit with the 0.6 kg head does about 29. |
| Hitstop | 40 ms + 2 ms per damage point, capped at 120 ms |
| Knockback | restitution 0.3, plus 0.5 N·s per damage point |
| Gravity well | `80 / (d² + 1.6²)` m/s², capped at 14. About 3 m/s² at 5 m and 0.8 at 10 m. Thrust gives 30, so the tug can always pull free. |

These are starting points to tune by feel. No published Hammerfight formula exists. The squared-speed-above-a-threshold shape is a design choice.

## Tests

```sh
npm test                    # simulation, grab, gravity, enemies and runs
tools/check.sh              # unit tests, vendor check and the headless browser playtest, one command
```

The browser playtest needs Playwright and Chromium: `npm install --no-save playwright@1.61.1 && npx playwright install chromium` (CI uses the same versions and Node 22). `tools/setup.sh` turns on a pre-commit hook that runs the unit tests. `demo.html` is an autopilot demo with an fps readout, for checking a real GPU.

`tools/smoke.cjs` drives real input against the running game:
- **Desktop:** mouse circles that must land hits, reeling with left and right click, a Tune slider that must change the physics, the 2D/3D switch and that it's remembered.
- **Grab, in both views:** fly to salvage and press Space to grab it, swing, Space to throw it, middle click to throw the head, and hold left click until it re-latches.
- **2D view:** three.js must never be requested.
- **iPhone 13 emulation:** real touch drags sent through Chrome DevTools, holding the reel buttons, and tapping Grab to throw the head and again to call it back.
- **Runs** (with `?quick=1`): start a run with a click, a key and a touch tap; clear waves by circling the mouse or a finger around the nearest enemy; pick upgrade cards by click, key 3 and touch tap; end the run, check the score lands in the best table, then go back to the sandbox and confirm it still lands hits. It also screenshots every enemy type in both views.

It saves screenshots to the folder you pass. It doesn't measure frame rate on a real phone: headless runs use software GL (about 20 fps), which says nothing about real devices.

## What's next

Planned, not built yet:
1. **Feel pass.** Play with the sliders and settle the numbers.
2. **Grab stunned enemies**, not just salvage (salvage grabbing, throwing and head recall are built).
3. **Run balance** from real play. The headless bot (`tools/run-bot.mjs`) never reels in, usually dies around wave 3, and struggles with turret buoys.

## License

The code is [MIT](LICENSE). The art (the icon in `tools/icon.ico` and the inline SVG favicon) is dedicated to the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Sounds are generated in code. three.js r170 is vendored in `vendor/three` under its own MIT license (`vendor/three/LICENSE`).
