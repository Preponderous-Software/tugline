# Tugline

A browser game about momentum. You fly a salvage tug with a heavy head swinging from a chain behind it. You never aim the head: you move the tug, and the head follows on its own path. The faster it's closing on a target when it lands, the more it hurts.

**[Play it in your browser](https://tugline.play.danielstephenson.dev)** (mouse, touch or gamepad; nothing to install)

![A wave run: the tug swinging its head at pirate skiffs](docs/run.jpg)

| Sandbox | Upgrades between waves |
|---|---|
| ![The sandbox arena with practice hulks and salvage](docs/sandbox.jpg) | ![Three upgrade cards offered after a wave](docs/upgrades.jpg) |

Status: **prototype.** One arena, with a sandbox, an 8-wave run with a boss, and an endless mode.

Tugline is inspired by how *Arcanorum* (Bored.com, 2009) and *Hammerfight* (2009) feel. The setting, art and code are original.

## How to play

Move in circles to get the head swinging, then drive it into things. Slow bumps do nothing.

The start screen offers **Start run** (key **1**), **Endless** (**2**), **Sandbox** (**3**) and **Versus** (**4**, two players on one screen). New players should try the Sandbox first: a line at the top walks you through swinging, hitting, reeling and grabbing.

### Controls

| | Fly | Reel in | Reel out | Grab / throw |
|---|---|---|---|---|
| Mouse + keyboard | Point where you want to be | Hold left button / scroll up | Hold right button / scroll down | **Space** or middle click |
| Touch | Drag from wherever your finger lands; lift to brake | Hold **Reel in** | Hold **Reel out** | Tap **Grab** (it reads **Throw** or **Recall** when that's what a tap will do) |
| Gamepad | Left stick | RT | LT | A |

- **Help and pause:** **H**, **?** or **Esc**, or the **?** button in the corner. Press again to carry on. A run also pauses when the window loses focus.
- **Menus:** click, tap or press the number shown. Arrow keys also move between menu buttons. On a gamepad, move with the d-pad or stick and press A (on upgrade cards the first press only highlights); Start opens help and Back works the Menu / End run chip.
- **Leaving:** the corner button reads **Menu** in the sandbox and **End run** in a run (press it twice).

### Moves

- **Reel in** mid-swing to spin the head faster, the way a figure skater speeds up by pulling their arms in. Swing wide on a long chain, then reel in just before you hit.
- **Grab salvage.** Scrap plates (0.4 kg), fuel tanks (1.2 kg) and dead satellites (2.5 kg) drift around the arena. A dashed blue ring shows one is in reach of your head. Grab it and it becomes your weapon: a satellite hits more than five times as hard as the bare head (up to the cap per hit) but drags the tug around, while a scrap plate stays quick.
- **Throw it.** Press Grab again and it flies off at the speed it was swinging. It damages any hulk it hits in the sandbox, and any enemy it hits in a run (for 1.5 s after the throw), harder the heavier and faster it is. A fuel tank that hits one above 16 m/s bursts and splashes damage nearby.
- **Throw and recall the head.** Press Grab with nothing in reach and the head comes off the chain and flies on by itself; it still hits things. You're unarmed until it's back. Hold Reel in (or press Grab again) to winch it home. The tug feels the pull.
- **Wreckage:** a smashed enemy breaks into salvage you can grab. A skiff leaves two scrap plates, a turret its barrel (1.8 kg) and a plate, and a rival tug a plate and its loose head. The Breaker leaves its 1.4 kg head, a satellite, a fuel tank and two plates. Wreckage blinks and is gone after 20 s on the loose (sooner once 16 pieces are out), so smash, grab and smash something bigger.
- **Grab a stunned enemy:** a hard hit (8+ damage) or a parry leaves an enemy stunned for a moment, shown by a white, pulsing ring and a GRAB tag. Press Grab with it in reach and it rides your head like salvage, for up to 1.6 s. Swing it, then press Grab again to throw it; it hurts what it hits by the same rule as thrown salvage. Mines and the Breaker can't be grabbed.
- **Parry:** when your head meets an enemy head (or the sandbox sparring post's red one) above 8 m/s closing speed, both bounce off hard and are stunned for a moment.
- **Gravity well:** a dead reactor core sits to the lower right of the arena. It pulls the tug, the chain and the head, so a swing that passes close bends round it and speeds up. Dashed rings mark where the pull reaches 6, 2.5 and 1.2 m/s².

### Runs

A run is 8 waves in the debris belt, then a boss.

- **Enemies** are physics bodies, so your head knocks them around, and they hurt you by the same speed-and-mass rule.
  - **Pirate skiff:** light and fast. It glows as it lines up, then rams you.
  - **Rival tug:** has its own chain and head, and circles you to swing.
  - **Turret buoy:** heavy and slow. It keeps its distance and fires slugs. Bat a slug with your head and it hurts the enemy it hits.
  - **Mine:** drifts toward you and blows up on contact. Tap it gently and it flies off armed, to blow up on an enemy it hits.
  - **The Breaker (boss):** a big rival tug with a 1.4 kg head and 500 hp. At half health it calls for help: two skiffs and a mine.
- **Upgrades:** after each wave, pick 1 of 3. Each changes the physics: Long line, Wrecking ball, Bungee line, Hauler engine, Deflector rim, Magnet head, Twin head, Fast winch, Spring plating and Ram prow. A small strip in the top left shows what you own; tap one to read it.
- **Health:** the hull has 150 hp and doesn't regenerate. You get 35 hp back with each upgrade, and nothing can hurt you while the upgrade cards are up. The ring around the tug is your health.
- **Kill cam:** when the last enemy of a wave breaks, or the Breaker does (or a tug is knocked out in Versus), the game drops to slow motion for about a second and the camera leans in on the wreck. The hit's freeze and shake play out at normal speed first.
- **Score** is the damage you deal times a hit-speed multiplier: 1× up to 10 m/s closing speed, rising to 3× at 30 m/s. Knocking one enemy into another, thrown salvage, batted slugs and mines also score.
- **Keep going:** beat the Breaker and the results screen offers to carry on in Endless with the same tug, upgrades and score. The win stays in the normal table; where you end up goes in the Endless one. **Run again** after that starts a new normal run.
- **Endless:** waves never stop. They start small, reach the normal run's size around wave 8, and a Breaker arrives every 5th wave. Later waves have tougher hulls and harder hits, at most 12 enemies are out at once, and once upgrades run short you're also offered an Overhaul (full hull).
- **Daily seed:** the seed is today's date, so everyone gets the same waves and upgrade offers that day. Your 10 best scores are kept in your browser, with a separate table for Endless.

### Versus

Two players, one screen, best of 5. Player 1 flies as usual (mouse, touch or a gamepad). Player 2 flies a blue tug with its own chain and head, on a gamepad or the keyboard. Gamepads: if player 1 is already on a pad when the match starts, they keep the first one and player 2 gets the second; otherwise player 2 gets the first pad, so a mouse and one pad is enough for two players.

| Player 2 | Fly | Reel in | Reel out |
|---|---|---|---|
| Keyboard | **W A S D** | **Q** | **E** |
| Gamepad | Left stick | RT | LT |

- **Hits** use the same speed-and-mass rule both ways: a slow bump does nothing, a fast head hurts. Heads that clash above the parry speed bounce off and stun both tugs.
- **Rounds:** each tug has 100 hp, shown as the ring around it, and no regeneration. A round ends when one tug is lost; a short banner shows the score. The first to win 3 rounds takes the match, then the results screen offers **Rematch** or **Menu**. If both tugs are lost in the same instant the round is replayed.
- **The arena:** no salvage, no upgrades. The gravity well sits in the middle so neither side gets it. The camera keeps both tugs in frame and zooms out as they separate.
- **The camera keeps both tugs in frame** up to its widest zoom; past that (on a portrait phone, say) an arrow at the edge of the screen, in the tug's colour, points at it.
- **Menu mid-match asks first:** the first click (or Back) shows "Leave match?", the second leaves.
- Help and pause work as always. Player 2 has no Grab, since there is no salvage to grab. Player 2 has no touch controls yet: on a phone, player 2 needs a gamepad or a keyboard.

### Replays and ghosts

- **Watch replay** (results screen): the whole run plays again by itself, with its upgrade picks. **F** cycles 1x, 2x and 4x speed; **Exit replay** goes back to the results, and so does the end of the run.
- **Save replay** (under the results): downloads the run as a small JSON file, `tugline-<seed>-<score>.json`.
- **Open replay** (start screen): plays a saved file the same way and returns to the start screen when it ends or on **Exit replay**. Files over 2 MB, damaged ones and ones from another replay version are refused with a message.
- **Ghost:** a daily run (same seed, not Endless) saves its replay when it beats the stored best (one ghost is kept, for the latest seed). The next run on that seed shows that run as a faint pale-blue tug, chain and head, in step with your own clock, so you can race your best. **G** hides or shows it. The start card shows the score to beat.
- Replays are exact: they store the inputs, not the video, so a run is about 60 KB at most, and they stay in your browser (local storage) unless you save one to a file.
- **Checking a score:** `node tools/verify-run.mjs <replay.json>` plays a saved file again without a browser and says whether it reaches the score written in it (exit code 1 if not).
- **Daily board (not live yet):** off unless a board address is set, so the live game shows nothing of it. With one, a finished daily run can be submitted under 3 initials from the results screen, and the start screen lists today's best. To try it, run `node board/server.mjs` and open the game with `?board=http://127.0.0.1:8787`.

### Settings

- **2D / 3D** (corner button): 3D is the default. The 2D view is a full fallback that never downloads three.js. The game remembers your choice and switches to 2D if WebGL won't start.
- **Sound** (speaker button in the corner, or **M**): on or off, for the impact sounds and the swing music (a soft pad that builds a pulse, percussion and an arpeggio as the head swings faster and hits chain, and goes quiet on menus and cards). The game remembers your choice.
- **Reduced motion:** with the system's reduce-motion setting on, the screen doesn't shake and the kill cam doesn't lean or zoom (the slow motion stays).

## Run it locally

```sh
git clone https://github.com/Preponderous-Software/tugline && cd tugline
python3 -m http.server 8800 --bind 127.0.0.1   # then open http://localhost:8800/
```

There's no build step. You need a static server because ES modules don't load from `file://`. Tests, code layout, the physics numbers and URL parameters are in [docs/development.md](docs/development.md).

## What's next

Planned, not built yet:

1. **Feel pass.** Play with the [Tune sliders](docs/development.md#run-it) and settle the numbers.
2. **Balance** runs and the Endless difficulty curve from real play.

## License

The code is [MIT](LICENSE). The art (the icon in `tools/icon.ico`, the inline SVG graphics and the screenshots in `docs/`) is dedicated to the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Sounds and music are generated in code. three.js r170 is vendored in `vendor/three` under its own MIT license (`vendor/three/LICENSE`).
