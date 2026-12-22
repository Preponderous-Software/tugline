# Development

Plain ES modules, no build step, no runtime dependencies beyond the vendored three.js.

## Run it

```sh
tools/dev.sh start    # serves this checkout and prints the URL
tools/dev.sh stop
```

Any static server works too.

URL parameters:

| Parameter | Effect |
|---|---|
| `?view=2d` / `?view=3d` | Start in that view |
| `?seed=anything` | Set the run's seed instead of today's date |
| `?quick=1` | Every wave is a single weak enemy. Scores go in separate tables. |
| `?tune=1` | Show the Tune chip and panel |
| `?board=http://127.0.0.1:8787` | Use a daily board at that address (see [Daily board](#daily-board)) |

The Tune panel has live sliders for the physics, including the gravity well's pull (0 switches it off). **Copy values** puts them on the clipboard as JSON. The values are saved in the browser and applied to the sandbox, but only while `?tune` is in the URL; without it they stay stored and unused. A run always starts from the standard numbers.

`demo.html` is an autopilot demo with an fps readout, for checking a real GPU.

## Tests

```sh
npm test                    # simulation, grab, gravity, enemies and runs
tools/check.sh              # unit tests, vendor check and the headless browser playtest
tools/check.sh --unit       # the fast part only
```

CI uses Node 22. The browser playtest needs Playwright and Chromium: `npm install --no-save playwright@1.61.1 && npx playwright install chromium`. Screenshots go to `shots/` (set `OUT` to change that). `tools/setup.sh` turns on a pre-commit hook that syntax-checks staged JavaScript, runs the unit tests and checks the vendored files.

`tools/smoke.cjs` drives real input against the running game:

- **Desktop:** mouse circles that must land hits, reeling with left and right click, a Tune slider that must change the physics (with `?tune`), the 2D/3D switch and that it's remembered.
- **Sound and Tune:** mute by chip and by M, remembered across a reload; no Tune chip without `?tune`, and saved Tune values unused but kept.
- **Grab, in both views:** fly to salvage, grab it, swing and throw it, throw the head, and reel until it re-latches.
- **2D view:** three.js must never be requested.
- **iPhone 13 emulation:** touch drags sent through Chrome DevTools, the reel buttons and Grab.
- **Grab a stunned enemy (2D, with `?quick=1`):** a fixture stuns a skiff in reach; Space latches it, Space again throws it.
- **Runs and Endless** (with `?quick=1`): start by click, key and touch tap, clear waves, pick upgrades, end a run and check the best table, then go back to the sandbox.
- **Tune by gamepad** (with `?tune`): a faked pad's d-pad moves the focus ring between sliders, left/right adjusts and repeats while held, Start still opens How to play, B closes the panel.
- **Versus** (both views): key 4 starts it, W A S D flies player 2, a fixture ends three rounds and the results screen offers Rematch.
- **Keep going:** a fixture wins a quick run; carry on by key, gamepad and touch, and check which table each result lands in.
- **Daily board:** starts `board/server.mjs` itself, submits a short daily run and reads the list back; nothing of it shows without `?board=`.

It doesn't measure frame rate on a real device: headless runs use software GL.

`node tools/verify-run.mjs <replay.json>` re-simulates a replay saved with **Save replay** and reports whether it reaches the score written in the file (exit code 1 if not, 2 if the file is not a usable replay).

`node tools/run-bot.mjs [seed] [quick]` runs a crude bot through a whole run and prints how each wave went. The bot never reels in and usually dies partway through, so don't read its results as balance data.

## Code layout

- `src/sim/`: the pure simulation. No DOM and no randomness, tested with `node --test`.
  - Determinism: code in `src/sim/` and `src/game/` must give bit-identical results in every JS engine, so a run can be re-checked in Node. The only `Math` functions allowed there are the exactly rounded ones (`sqrt`, `abs`, `floor`, `round`, `min`, `max`, `imul` and the like). For length, sine, cosine and arctangent use `hyp`, `sin`, `cos` and `atan2` from `detmath.js`; don't use `Math.hypot`, `Math.sin`, `exp`, `pow`, `log` or `**`. `test/determinism.test.js` checks this and replays a golden run: after a deliberate change to physics, waves or upgrades, update its recorded values.
  - Every body is a Verlet particle.
  - The chain is a set of max-length position constraints, so it can go slack. The tug, links and head all have mass, so the head pulls the tug as hard as the tug pulls the head.
  - It runs at a fixed 120 Hz, split into 6 substeps with 2 constraint passes each.
  - `world.js` is the step function; `rules.js` has steering, damage and hitstop; `params.js` has the tuning values and the Tune sliders.
  - `debris.js`, `grab.js` and `phys.js`: salvage (including the wreckage smashed enemies leave: `spawnWreck`, with `wreckLife`, `wreckFade` and `wreckCap`), the grab/throw/recall rules and shared helpers (including the swept-circle test that stops a free head or thrown salvage tunnelling through a hulk or enemy). `world.js` calls into them at the points marked `GRAB HOOK`.
  - `gravity.js`: the gravity well, a softened inverse square with a cap.
  - `enemies.js`: enemy bodies, AI and contacts.
  - `versus.js`: couch versus. A world plugin like the enemies: player 2 is a rival-style tug with its own chain, steered by input instead of AI, plus the rounds (best of 5), the camera frame and `stepVersus`, which takes both players' inputs. The world still has one `w.ship`.
- `src/game/run.js`: waves, upgrades, seeds and the score table, as pure logic. A run plugs into the world through `world.plugins`, which is empty in the sandbox.
- `src/game/replay.js`: record a run's inputs and picks, play them back (Watch replay, the ghost, saved files), and check a saved file (`parseReplay`).
- `src/view/`: two views of the same flat world, `three-view.js` (the world lies on the y = 0 plane) and `canvas-view.js`, plus `run-2d.js` and `run-3d.js` for the enemies and versus player 2. In versus both views follow the middle of the two tugs and back off as they separate (`versusFrame`).
- `src/input.js`: mouse, keyboard, touch and gamepad all reduce to one `{ ox, oy, reel, grab }`. `createPlayer2Input` reads versus player 2 (a gamepad, or W A S D and Q / E). `versusPadRoles` decides who owns which pad when a match starts (player 1 keeps the first pad only if already on one); main.js passes player 2's pad index to `read()`, and player 1 skips every pad but its own while a versus world is up. `grab` is true once per press. The engine is a spring with a force cap: every device sets an offset, and the tug flies toward the point that far from itself.
- `src/ui/`: HUD, Tune panel, How to play (`help.js`), the coach line (`coach.js`), the owned-upgrades strip (`upgrades.js`) and the run screens (`run-ui.js`, `run-ui.css`).
- `src/fx.js` and `src/audio.js`: render-only effects and generated sounds.
- `src/killcam.js`: the slow-motion lean on a wave's finishing kill. `main.js` feeds the fixed-step sim `dt × scale` and holds the cards and results screen until it ends; the views take its `{ k, x, y }` as an extra `render` argument.
- `src/music.js`: generated swing music on the same master gain as `audio.js`, so mute covers it. `intensity()` is the pure mapping from head speed, recent hits, run phase and boss to layer levels; the rest schedules notes a little ahead on a timer.

## Daily board

`board/` is a separate service that re-simulates a submitted run with `src/sim` and `src/game` and keeps its own score. It has no dependencies; `test/board.test.js` covers it, and `board/README.md` has the endpoints, limits and deploy steps. It is not deployed, and the arcade upload leaves it out. A change to the sim needs the board redeployed too.

The game's side is `src/ui/board-client.js`: the results screen's **Submit to board** and the start screen's **Today's board**. Both are hidden while there is no board address, which is the case now (`BOARD_URL` there is empty). To try them locally, start the board, serve the game from `127.0.0.1` (the board's default CORS list allows any port there) and open it with `?board=http://127.0.0.1:8787`. A `?board=` address wins over `BOARD_URL`; only http(s) addresses count.

```sh
node board/server.mjs    # http://127.0.0.1:8787
```

## Starting numbers (ship radius = 1 m)

| | |
|---|---|
| Ship / head mass | 1.0 / 0.6 kg |
| Chain | 3.5 m, 8 links, reels between 1.5 and 5 m at 1.5 m/s |
| Engine | spring k = 40, critically damped, capped at 30 N |
| Damage | `0.25 · m_head · max(0, v_closing − 6)²`, capped at 60 per hit. A 20 m/s hit with the 0.6 kg head does about 29. |
| Hitstop | 40 ms + 2 ms per damage point, capped at 120 ms |
| Knockback | restitution 0.3, plus 0.5 N·s per damage point |
| Gravity well | `80 / (d² + 1.6²)` m/s², capped at 14. About 3 m/s² at 5 m and 0.8 at 10 m. Thrust is stronger than the cap, so the tug can always pull free. |

These are starting points to tune by feel. The squared-speed-above-a-threshold shape is a design choice, not a published formula from either inspiration.

## Deploying

`.github/workflows/arcade.yml` publishes to the live site after CI passes on `main`. Only `index.html`, `styles.css`, `LICENSE`, `src/`, `vendor/` and `social.jpg` (the link preview image, copied from `docs/run.jpg`) are uploaded. The deployed version is the `package.json` version plus the commit.

