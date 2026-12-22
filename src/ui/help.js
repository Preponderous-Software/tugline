// How to play: a "?" chip, the H key or Escape opens it; the same again closes it.
// The game pauses while it is open. It shows the controls for the input the player is
// actually using and a key to what things in the arena are.

import { boardUrl } from './board-client.js';

const CONTROLS = {
  mouse: [
    ['Move the mouse', 'fly: the tug pulls toward the aim ring'],
    ['Circle the mouse', 'swing the head on the chain'],
    ['Hold left click / scroll up', 'reel in: the head spins faster'],
    ['Hold right click / scroll down', 'let the chain out'],
    ['Space or middle click', 'grab salvage, or a stunned enemy, in reach; again to throw it'],
    ['M or the speaker button', 'sound on / off'],
    ['H, ? or Esc', 'pause and show this help'],
  ],
  touch: [
    ['Drag anywhere', 'fly: the tug pulls toward your finger'],
    ['Drag in circles', 'swing the head on the chain'],
    ['Hold Reel in / Reel out', 'shorten or lengthen the chain'],
    ['Tap Grab', 'grab salvage, or a stunned enemy, in reach; again to throw it'],
    ['Tap the speaker button', 'sound on / off'],
  ],
  pad: [
    ['Left stick', 'fly'],
    ['Circle the stick', 'swing the head on the chain'],
    ['Hold RT / LT', 'reel in / let out'],
    ['A', 'grab salvage, or a stunned enemy, in reach; again to throw it'],
    ['M or the speaker button', 'sound on / off'],
    ['Start', 'pause and show this help'],
    ['Back', 'menu, or press twice to end a run'],
  ],
};

const BOARD = ['Submit to board', "on a daily run's results: 3 initials put it on today's board, listed on the menu"];

// Versus is the same for every input: player 1 keeps the controls above, player 2 gets these.
const REPLAYS = [
  ['Watch replay', 'on the results screen: the whole run again, by itself. Exit replay goes back to the results'],
  ['F', 'while watching: speed 1x, 2x, 4x'],
  ['Save replay', 'on the results screen: keep the run as a small file you can send to someone'],
  ['Open replay', 'on the menu: watch a saved replay file. It comes back to the menu when it ends'],
  ['G', 'show or hide the ghost: a pale tug that replays your best run today alongside you'],
];

const VERSUS = [
  ['4 on the menu', 'two players on one screen, best of 5: knock the other tug out with your head. Player 1 keeps the controls above'],
  ['P2: gamepad', 'left stick to fly, RT / LT to reel in / let out. Player 2 gets the first pad, or the second one if player 1 is playing on a pad'],
  ['P2: keyboard', 'W A S D to fly, Q to reel in, E to let out'],
  ['Edge arrows', 'point at a tug that is off screen (orange P1, blue P2)'],
];

const KEY = [
  ['#ffa040', 'Your tug and its head. Only fast hits from the head do damage.'],
  ['#c8a050', 'Hulks: practice targets. They break and come back.'],
  ['#8f949a', 'Salvage (tanks, satellites, scrap): grab it and it becomes your head. Smashed enemies leave more, for 20 s.'],
  ['#e04040', 'Enemies in a run. Their name and health show when you are close.'],
  ['#7fd8ff', 'A stunned enemy (blue ring, GRAB): grab it, swing it and throw it into the others.'],
  ['#ff6a20', 'Gravity well: bends your swing. Dashed rings show its pull.'],
  ['#8a6a40', 'Marker buoys: the edge of the field. Past it you get pulled back.'],
];

export function createHelp(root, chip, { getMode, onToggle }) {
  const panel = document.createElement('section');
  panel.className = 'help';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', 'How to play');
  root.appendChild(panel);

  function render() {
    const mode = CONTROLS[getMode()] ? getMode() : 'mouse';
    const menu = document.body.dataset.game === 'menu'; // nothing is running to pause
    panel.innerHTML = `
      <header><h2>How to play${menu ? '' : ' <small class="paused">Game paused</small>'}</h2><button type="button" class="close" aria-label="Close help">×</button></header>
      <div class="body" tabindex="0">
      <p class="goal">Swing the heavy head on your chain and smash things with it. The faster it is moving when it hits, the more damage it does.</p>
      <h3>Controls</h3>
      <dl>${CONTROLS[mode].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      <h3>Versus</h3>
      <dl class="versus">${VERSUS.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      <h3>Replays and ghosts</h3>
      <dl class="replays">${(boardUrl() ? [...REPLAYS, BOARD] : REPLAYS).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      <h3>What you're looking at</h3>
      <ul class="key">${KEY.map(([c, t]) => `<li><span class="sw" style="background:${c}"></span>${t}</li>`).join('')}</ul>
      <p class="tip">Tip: reel in mid-swing to spin the head faster, like a skater pulling in their arms.</p>
      </div>
      <footer><button type="button" class="resume">${menu ? 'Close' : 'Back to the game'}</button></footer>`;
  }

  function open() {
    render();
    panel.hidden = false;
    chip?.setAttribute('aria-expanded', 'true');
    panel.querySelector('.resume').focus({ preventScroll: true });
    panel.querySelector('.body').scrollTop = 0;
    onToggle?.();
  }
  function close() {
    if (panel.hidden) return;
    panel.hidden = true;
    onToggle?.();
    chip?.setAttribute('aria-expanded', 'false');
  }
  const toggle = () => (panel.hidden ? open() : close());

  chip?.addEventListener('click', toggle); // a page without the chip still gets H
  panel.addEventListener('click', (e) => {
    if (e.target.closest('.close, .resume')) close();
  });
  // Keep clicks in the panel from steering the tug.
  for (const t of ['pointerdown', 'wheel']) panel.addEventListener(t, (e) => e.stopPropagation());
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Tab' && !panel.hidden) {
      // Keep keyboard focus inside the dialog while it is up.
      const stops = [...panel.querySelectorAll('button, [tabindex]')];
      const i = stops.indexOf(document.activeElement);
      e.preventDefault();
      stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
      return;
    }
    if (e.target instanceof HTMLElement && e.target.matches('input, textarea, select')) return;
    if (e.repeat) return;
    if (e.key === 'h' || e.key === 'H' || e.key === '?') toggle();
    // Escape pauses the way it does in most games; on the menu screens there is nothing to pause.
    else if (e.key === 'Escape' && (!panel.hidden || document.body.dataset.game !== 'menu')) toggle();
  });

  const scroll = (dy) => panel.querySelector('.body')?.scrollBy(0, dy);

  return { open, close, toggle, scroll, get isOpen() { return !panel.hidden; } };
}
