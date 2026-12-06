// How to play: a "?" chip, the H key or Escape opens it; the same again closes it.
// The game pauses while it is open. It shows the controls for the input the player is
// actually using and a key to what things in the arena are.

const CONTROLS = {
  mouse: [
    ['Move the mouse', 'fly: the tug pulls toward the aim ring'],
    ['Circle the mouse', 'swing the head on the chain'],
    ['Hold left click / scroll up', 'reel in: the head spins faster'],
    ['Hold right click / scroll down', 'let the chain out'],
    ['Space or middle click', 'grab salvage in reach; again to throw it'],
    ['H, ? or Esc', 'pause and show this help'],
  ],
  touch: [
    ['Drag anywhere', 'fly: the tug pulls toward your finger'],
    ['Drag in circles', 'swing the head on the chain'],
    ['Hold Reel in / Reel out', 'shorten or lengthen the chain'],
    ['Tap Grab', 'grab salvage in reach; again to throw it'],
  ],
  pad: [
    ['Left stick', 'fly'],
    ['Circle the stick', 'swing the head on the chain'],
    ['Hold RT / LT', 'reel in / let out'],
    ['A', 'grab salvage in reach; again to throw it'],
  ],
};

const KEY = [
  ['#ffa040', 'Your tug and its head. Only fast hits from the head do damage.'],
  ['#c8a050', 'Hulks: practice targets. They break and come back.'],
  ['#8f949a', 'Salvage (tanks, satellites, scrap): grab it and it becomes your head.'],
  ['#e04040', 'Enemies in a run. Their name and health show when you are close.'],
  ['#ff6a20', 'Gravity well: bends your swing. Dashed rings show its pull.'],
  ['#8a6a40', 'Marker buoys: the edge of the field. Past it you get pulled back.'],
];

export function createHelp(root, chip, { getMode }) {
  const panel = document.createElement('section');
  panel.className = 'help';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'How to play');
  root.appendChild(panel);

  function render() {
    const mode = CONTROLS[getMode()] ? getMode() : 'mouse';
    panel.innerHTML = `
      <header><h2>How to play <small class="paused">Game paused</small></h2><button type="button" class="close" aria-label="Close help">×</button></header>
      <p class="goal">Swing the heavy head on your chain and smash things with it. The faster it is moving when it hits, the more damage it does.</p>
      <h3>Controls</h3>
      <dl>${CONTROLS[mode].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      <h3>What you're looking at</h3>
      <ul class="key">${KEY.map(([c, t]) => `<li><span class="sw" style="background:${c}"></span>${t}</li>`).join('')}</ul>
      <p class="tip">Tip: reel in mid-swing to spin the head faster, like a skater pulling in their arms.</p>
      <footer><button type="button" class="resume">Back to the game</button></footer>`;
  }

  function open() {
    render();
    panel.hidden = false;
    chip?.setAttribute('aria-expanded', 'true');
    panel.querySelector('.resume').focus();
  }
  function close() {
    panel.hidden = true;
    chip?.setAttribute('aria-expanded', 'false');
  }
  const toggle = () => (panel.hidden ? open() : close());

  chip?.addEventListener('click', toggle); // pages without the chip (demo.html) still get H
  panel.addEventListener('click', (e) => {
    if (e.target.closest('.close, .resume')) close();
  });
  // Keep clicks in the panel from steering the tug.
  for (const t of ['pointerdown', 'wheel']) panel.addEventListener(t, (e) => e.stopPropagation());
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLElement && e.target.matches('input, textarea, select')) return;
    if (e.key === 'h' || e.key === 'H' || e.key === '?') toggle();
    // Escape pauses the way it does in most games; on the menu screens there is nothing to pause.
    else if (e.key === 'Escape' && (!panel.hidden || document.body.dataset.game !== 'menu')) toggle();
  });

  return { open, close, toggle, get isOpen() { return !panel.hidden; } };
}
