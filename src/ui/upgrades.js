// Upgrade pictures, and the strip that shows what this run's tug is carrying. Icons only, in a
// corner; tap, click or focus one to read what it does (a toast, not a dialog).
import { UPGRADES } from '../game/run.js';

let markers = 0;

/** Small diagram per upgrade: tug, chain and head, drawn to show what changes. */
export function icon(id) {
  const arrow = `ua${++markers}`; // unique: a marker inside a hidden copy of the same id would not paint
  const tug = '<rect x="8" y="22" width="22" height="16" rx="3" fill="#4a4f55" stroke="#ffa040" stroke-width="1.5"/>';
  const chain = (x2, y2, extra = '') => `<line x1="30" y1="30" x2="${x2}" y2="${y2}" stroke="#b8bec6" stroke-width="2.5" stroke-dasharray="4 3" ${extra}/>`;
  const head = (cx, cy, r, fill = '#7a7068') => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="#ffa040" stroke-width="1.5"/>`;
  const parts = {
    longline: tug + chain(104, 30) + head(108, 30, 7) + `<path d="M40 48 H100" stroke="#7fd8ff" stroke-width="2" marker-end="url(#${arrow})"/>`,
    wrecker: tug + chain(78, 30) + head(92, 30, 15, '#5a524a'),
    bungee: tug + '<polyline points="30,30 40,22 50,38 60,22 70,38 80,30" fill="none" stroke="#b8bec6" stroke-width="2.5"/>' + head(90, 30, 8),
    hauler: tug + '<path d="M8 26 L-6 30 L8 34 Z" fill="#7fd8ff" transform="translate(4 0)"/><path d="M8 24 L-12 30 L8 36" fill="none" stroke="#7fd8ff" stroke-width="2" transform="translate(2 0)"/>' + chain(80, 30) + head(88, 30, 8),
    deflector: tug + chain(78, 30) + head(86, 30, 8) + '<path d="M98 14 A20 20 0 0 1 98 46" fill="none" stroke="#7fd8ff" stroke-width="3"/>',
    magnet: tug + chain(78, 30) + head(86, 30, 8) + '<path d="M100 18 A16 16 0 0 1 100 42 M106 12 A24 24 0 0 1 106 48" fill="none" stroke="#7fd8ff" stroke-width="2"/><circle cx="114" cy="30" r="4" fill="#e0503a"/>',
    twin: tug + chain(84, 18) + head(90, 16, 8) + chain(70, 44) + head(75, 46, 5),
    winch: tug + chain(64, 30) + head(72, 30, 8) + `<path d="M100 22 H84 M100 38 H84" stroke="#7fd8ff" stroke-width="2.5" marker-end="url(#${arrow})"/>`,
    bouncy: tug + chain(70, 30) + head(78, 30, 8) + '<rect x="96" y="12" width="8" height="36" fill="#e0503a"/><path d="M88 22 L94 14 M88 38 L94 46" stroke="#7fd8ff" stroke-width="2.5"/>',
    overhaul: tug + '<path d="M70 18 V42 M58 30 H82" stroke="#7fd8ff" stroke-width="7"/>',
    ram: '<path d="M8 22 H30 L40 30 L30 38 H8 Z" fill="#4a4f55" stroke="#ffa040" stroke-width="2"/><path d="M30 22 L44 30 L30 38" fill="#ffa040"/>' + '<line x1="20" y1="30" x2="70" y2="40" stroke="#b8bec6" stroke-width="2.5" stroke-dasharray="4 3"/>' + head(76, 42, 8),
  };
  return `<svg viewBox="-12 0 136 60" aria-hidden="true"><defs><marker id="${arrow}" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 L6 3 L0 6 Z" fill="#7fd8ff"/></marker></defs>${parts[id] || tug}</svg>`;
}

export function createOwned(root, { say }) {
  const list = document.createElement('div');
  list.className = 'owned';
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', 'Your upgrades');
  list.hidden = true;
  root.appendChild(list);
  list.addEventListener('pointerdown', (e) => e.stopPropagation());
  list.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    say(b.title, 3);
    if (e.detail) b.blur(); // after a click or tap, Space goes back to Grab
  });
  let shown = '';

  /** run: world.run, or null outside a run. Rebuilds only when the picks change. */
  function update(run) {
    const key = run && run.phase !== 'over' ? run.picks.join() : '';
    if (key === shown) return;
    shown = key;
    const owned = UPGRADES.filter((u) => key && run.counts[u.id]);
    list.hidden = !owned.length;
    list.innerHTML = owned
      .map((u) => {
        const n = run.counts[u.id];
        const text = `${u.name}${n > 1 ? ` ×${n}` : ''}: ${u.blurb}`;
        return `<button type="button" data-id="${u.id}" title="${text}" aria-label="${text}">${icon(u.id)}${n > 1 ? `<em aria-hidden="true">×${n}</em>` : ''}</button>`;
      })
      .join('');
    // The card pictures have wide margins; at chip size, crop each to what is drawn.
    for (const svg of list.querySelectorAll('svg')) {
      const b = svg.getBBox();
      if (b.width) svg.setAttribute('viewBox', `${b.x - 4} ${b.y - 4} ${b.width + 8} ${b.height + 8}`);
    }
  }

  return { update };
}
