// The Tune panel: live sliders over the physics, saved between visits.
import { DEFAULTS, TUNABLE } from '../sim/params.js';

const KEY = 'tugline.tune.v1';

export function loadTune() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    const out = {};
    for (const [k] of TUNABLE) if (typeof raw[k] === 'number' && Number.isFinite(raw[k])) out[k] = raw[k];
    return out;
  } catch {
    return {};
  }
}

function saveTune(p) {
  const out = {};
  for (const [k] of TUNABLE) if (p[k] !== DEFAULTS[k]) out[k] = p[k];
  try {
    localStorage.setItem(KEY, JSON.stringify(out));
  } catch {
    /* private mode: tuning just won't persist */
  }
}

export function createTunePanel(root, button, { getWorld, apply }) {
  const panel = document.createElement('aside');
  panel.className = 'tune';
  panel.setAttribute('aria-label', 'Tuning');
  panel.hidden = true;
  const rows = TUNABLE.map(([key, label, min, max, step]) => {
    const id = 'tune-' + key;
    return `<label for="${id}"><span>${label}</span><output id="${id}-out"></output><input id="${id}" data-key="${key}" type="range" min="${min}" max="${max}" step="${step}"></label>`;
  }).join('');
  panel.innerHTML = `<header><h2>Tune</h2><button type="button" class="close" aria-label="Close">✕</button></header>
    <div class="rows">${rows}</div>
    <footer><button type="button" class="reset">Reset</button><button type="button" class="copy">Copy values</button></footer>`;
  root.appendChild(panel);

  const fmt = (v, step) => (step >= 1 ? String(Math.round(v)) : v.toFixed(step < 0.01 ? 3 : 2));

  function sync() {
    const w = getWorld();
    for (const input of panel.querySelectorAll('input[type=range]')) {
      const k = input.dataset.key;
      const v = k === 'chainLength' ? w.len : w.p[k];
      input.value = v;
      panel.querySelector(`#tune-${k}-out`).textContent = fmt(v, +input.step);
    }
  }

  panel.addEventListener('input', (e) => {
    const input = e.target.closest('input[type=range]');
    if (!input) return;
    const k = input.dataset.key;
    const v = +input.value;
    apply(k, v);
    panel.querySelector(`#tune-${k}-out`).textContent = fmt(v, +input.step);
    saveTune(getWorld().p);
  });
  panel.querySelector('.reset').addEventListener('click', () => {
    for (const [k] of TUNABLE) apply(k, DEFAULTS[k]);
    saveTune(getWorld().p);
    sync();
  });
  panel.querySelector('.copy').addEventListener('click', async (e) => {
    const p = getWorld().p;
    const vals = Object.fromEntries(TUNABLE.map(([k]) => [k, p[k]]));
    try {
      await navigator.clipboard.writeText(JSON.stringify(vals, null, 2));
      e.target.textContent = 'Copied';
    } catch {
      e.target.textContent = 'Copy failed';
    }
    setTimeout(() => (e.target.textContent = 'Copy values'), 1200);
  });

  const setOpen = (open) => {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) sync();
  };
  button.addEventListener('click', () => setOpen(panel.hidden));
  panel.querySelector('.close').addEventListener('click', () => setOpen(false));
  panel.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation(); // Escape closes the panel here, instead of opening How to play
    setOpen(false);
    button.focus();
  });
  // Keep slider drags from steering the ship.
  for (const t of ['pointerdown', 'pointermove', 'wheel']) panel.addEventListener(t, (e) => e.stopPropagation());

  return { sync, setOpen };
}
