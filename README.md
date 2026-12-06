# Tugline

A physics toy and the start of a game. You fly a salvage tug, and a heavy head swings from a chain behind it. You never aim the head. You move the tug, and the head follows on its own path. Damage depends on how fast the head is closing on a target when it lands, so momentum is your weapon.

Tugline is inspired by how *Arcanorum* (Bored.com, 2009) and *Hammerfight* (2009) feel. The setting, art and code are original.

Status: **local toy, v0.1.0.** It has one arena, five practice hulks and one sparring post. It isn't in git yet and isn't published.

## Play it

```sh
cd /root/tugline
python3 -m http.server 8800 --bind 127.0.0.1   # then open http://localhost:8800/
```

You need a static server because ES modules don't load from `file://`. To start in a particular view, add `?view=2d` or `?view=3d` to the URL.

## Controls

The engine is a spring with a force cap. Every input device sets an **offset**, and the tug flies toward the point that far from itself.

| | Fly | Reel in | Reel out |
|---|---|---|---|
| Mouse | Point where you want to be | Hold left button / scroll up | Hold right button / scroll down |
| Touch | Drag from wherever your finger lands; lift to brake | Hold **Reel in** | Hold **Reel out** |
| Gamepad | Left stick | RT | LT |

**Reeling in** while the head is swinging makes it spin faster, the way a figure skater speeds up by pulling their arms in. Swing wide on a long chain, then reel in just before you hit.

**Parry:** if your head and the sparring post's red head collide fast (above 8 m/s closing speed), both bounce off hard, nobody takes damage, and both are stunned for a moment.

**Tune** (top right) opens live sliders for the physics. Your values are saved in the browser. **Copy values** puts them on the clipboard as JSON, so you can paste back numbers you liked.

**2D / 3D:** 3D is the default. The 2D view is a full fallback that never downloads three.js. The game remembers which one you picked, and it switches to 2D if WebGL won't start.

## How it works

- `src/sim/`: the pure simulation. It has no DOM and no randomness, and it's tested with `node --test`.
  - Every body is a Verlet particle.
  - The chain is a set of max-length position constraints, so it can go slack. The tug, the links and the head all share mass, so the head pulls the tug as hard as the tug pulls the head.
  - The sim runs at a fixed 120 Hz, split into 6 substeps with 2 constraint passes each.
- `src/fx.js`: sparks, shock rings, screen shake and the head's trail. They all scale with impact energy and keep moving during hitstop.
- `src/view/three-view.js` and `src/view/canvas-view.js`: two views of the same flat world. In 3D, the world lies on the y = 0 plane.
- `src/input.js`: mouse, touch and gamepad all reduce to one `{ ox, oy, reel }`.
- `src/ui/`: the contextual HUD (damage numbers, short toasts, the touch drag line) and the Tune panel.

### Starting numbers (ship radius = 1 m)

| | |
|---|---|
| Ship / head mass | 1.0 / 0.6 kg |
| Chain | 3.5 m, 8 links, reels between 1.5 and 5 m at 1.5 m/s |
| Engine | spring k = 40, critically damped, capped at 30 N |
| Damage | `0.25 · m_head · max(0, v_closing − 6)²`, capped at 60 per hit. A 20 m/s hit with the 0.6 kg head does about 29. |
| Hitstop | 40 ms + 2 ms per damage point, capped at 120 ms |
| Knockback | restitution 0.3, plus 0.5 N·s per damage point |

These are starting points to tune by feel. No published Hammerfight formula exists. The squared-speed-above-a-threshold shape is a design choice.

## Tests

```sh
npm test                                                     # 12 simulation tests
PW=/root/casework/node_modules/playwright node tools/smoke.cjs shots   # 17 browser checks; needs the server on :8800
```

`tools/smoke.cjs` drives real input against the running game:
- **Desktop:** mouse circles that must land hits, reeling with left and right click, a Tune slider that must change the physics, the 2D/3D switch and that it's remembered.
- **2D view:** three.js must never be requested.
- **iPhone 13 emulation:** real touch drags sent through Chrome DevTools, plus holding the reel buttons.

It saves screenshots to the folder you pass. It doesn't measure frame rate on a real phone: headless runs use software GL (about 20 fps), which says nothing about real devices.

## What's next

Planned, not built yet:
1. **Feel pass.** Play with the sliders and settle the numbers.
2. **Grab anything (the Tugline hook).** Grapple debris or a stunned enemy, and it becomes your head, with its own mass.
3. **Throw and recall** the head.
4. **A planet's gravity well** in the arena, to bend swings.
5. **Wave runs:** about 10 minutes, a choice of 1 of 3 upgrades that change the physics between waves, and a boss at the end.

Open decisions for the owner: repository and licence (MIT code and CC0 art are the usual defaults), and whether and when it goes on the arcade.
