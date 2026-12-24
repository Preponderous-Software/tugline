// Contextual HUD: floating damage numbers, short toasts, and the touch drag line.
// Nothing sits on screen permanently except the corner buttons.

import { ENEMY_TYPES } from '../sim/enemies.js';

const ENEMY_NAMES = Object.fromEntries(Object.entries(ENEMY_TYPES).map(([k, v]) => [k, v.name]));
const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : '');

/**
 * Pushes a floating line down until it is clear of the HUD pieces above it. Only pieces that share
 * some of its width count, and its CSS position is kept when nothing is in the way.
 * `ink` is the part of `el` that is actually visible, for boxes wider than their text.
 */
export function keepBelow(el, selectors, ink = el) {
  const own = ink.getBoundingClientRect();
  const margin = parseFloat(el.style.marginTop) || 0;
  const base = el.offsetTop - margin; // offsetTop ignores the show / hide transforms
  let top = base;
  for (const sel of selectors) {
    const o = document.querySelector(sel);
    if (!o || !o.offsetHeight) continue;
    const r = o.getBoundingClientRect();
    if (r.right > own.left && r.left < own.right) top = Math.max(top, o.offsetTop + o.offsetHeight + 8);
  }
  if (Math.abs(top - base - margin) > 0.5) el.style.marginTop = `${top - base}px`;
}

const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** Whether the placed tag `t` reads `name` within two tag heights of `box`, above or below. */
export function repeats(box, name, t) {
  const reach = 2 * (box.bottom - box.top);
  return t.name === name && box.left < t.right && box.right > t.left && box.top - reach < t.bottom && box.bottom + reach > t.top;
}

export function createHud(root) {
  const layer = document.createElement('div');
  layer.className = 'hud';
  layer.setAttribute('aria-hidden', 'true');
  root.appendChild(layer);
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  root.appendChild(toast);
  const drag = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  drag.classList.add('drag');
  drag.innerHTML = '<line/><circle class="anchor" r="10"/><circle class="finger" r="18"/>';
  root.appendChild(drag);
  // Mouse steering reticle: replaces the system pointer over the arena, with a faint pull line from the tug.
  const aim = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  aim.classList.add('aim');
  aim.innerHTML = '<line/><circle r="11"/><circle class="dot" r="2.5"/>';
  root.appendChild(aim);

  // Name tags: what is near the tug or was just hit, with a health bar where it has health.
  const tagLayer = document.createElement('div');
  tagLayer.className = 'tags';
  tagLayer.setAttribute('aria-hidden', 'true');
  root.appendChild(tagLayer);
  const tagEls = new Map(); // id -> element
  const recentHits = new Map(); // id -> seconds left showing

  const numbers = []; // { el, x, y, age }
  let toastTimer = 0;
  const lowToast = window.matchMedia('(max-width: 560px) and (orientation: portrait)'); // a phone held upright

  function say(text, seconds = 3) {
    toast.textContent = text;
    toast.classList.toggle('low', lowToast.matches);
    toast.classList.add('show');
    toastTimer = seconds;
  }

  function onEvent(e) {
    if (e.type === 'hit') {
      if (e.id) recentHits.set(e.id, 2.5);
      const el = document.createElement('div');
      el.className = 'num' + (e.dmg >= 30 ? ' big' : '');
      el.textContent = Math.round(e.dmg);
      layer.appendChild(el);
      numbers.push({ el, x: e.x, y: e.y, age: 0, size: 0.8 + Math.min(1.4, e.dmg / 30) });
      if (e.best && e.dmg >= 15) say(`Best hit: ${Math.round(e.dmg)}`, 1.6);
    } else if (e.type === 'parry') {
      say('Parried', 0.9);
    } else if (e.type === 'break' && !e.enemy) { // run-mode kills have their own feedback
      say('Hulk broken', 1.2);
    } else if (e.type === 'grab') {
      say(`Grabbed a ${e.label} (${e.m} kg)`, 1.4);
    } else if (e.type === 'release') {
      say(document.body.dataset.mode === 'touch' ? 'Head thrown. Hold Reel in or tap Recall to call it back.' : 'Head thrown. Hold Reel in or press Grab to call it back.', 2);
    } else if (e.type === 'burst') {
      say('Fuel tank burst', 1.2);
    }
  }

  function update(dt, view, input, world) {
    for (const n of numbers) {
      n.age += dt;
      const p = view.worldToScreen(n.x, n.y);
      n.el.style.transform = `translate(${p.sx}px, ${p.sy - 30 - n.age * 60}px) translate(-50%, -50%) scale(${n.size})`;
      n.el.style.opacity = String(Math.max(0, 1 - n.age / 0.9));
    }
    while (numbers.length && numbers[0].age > 0.9) numbers.shift().el.remove();

    if (toastTimer > 0) {
      if (!toast.classList.contains('low')) keepBelow(toast, ['.coach.show', '.owned:not([hidden])']);
      toastTimer -= dt;
      if (toastTimer <= 0) toast.classList.remove('show');
    }

    // Reticle only while the pointer is over the arena itself (menus and panels keep the normal pointer).
    const c = input.state.mode === 'mouse' ? input.state.cursor : null;
    const overArena = c && document.elementFromPoint(c.sx, c.sy)?.closest('#stage');
    aim.style.display = overArena ? 'block' : 'none';
    if (overArena) {
      const [line, ring, dot] = aim.children;
      ring.setAttribute('cx', c.sx);
      ring.setAttribute('cy', c.sy);
      dot.setAttribute('cx', c.sx);
      dot.setAttribute('cy', c.sy);
      const t = world ? view.worldToScreen(world.ship.x, world.ship.y) : null;
      line.style.display = t ? '' : 'none';
      if (t) {
        line.setAttribute('x1', t.sx);
        line.setAttribute('y1', t.sy);
        line.setAttribute('x2', c.sx);
        line.setAttribute('y2', c.sy);
      }
    }

    // No tags behind the start / game-over menus.
    if (world && document.body.dataset.game !== 'menu' && document.body.dataset.screen !== 'over') updateTags(world, view, dt);
    else for (const [id, el] of tagEls) (el.remove(), tagEls.delete(id));

    const d = input.state.mode === 'touch' ? input.state.drag : null;
    drag.style.display = d ? 'block' : 'none';
    if (d) {
      const [line, a, f] = drag.children;
      line.setAttribute('x1', d.ax);
      line.setAttribute('y1', d.ay);
      line.setAttribute('x2', d.x);
      line.setAttribute('y2', d.y);
      a.setAttribute('cx', d.ax);
      a.setAttribute('cy', d.ay);
      f.setAttribute('cx', d.x);
      f.setAttribute('cy', d.y);
    }
  }

  /** Everything that can carry a tag: { id, x, y, r, name, hp (0..1 or null) }. */
  function taggable(world) {
    const out = [];
    for (const e of world.enemies || []) if (!e.dead) out.push({ id: e.id, x: e.x, y: e.y, r: e.r, name: (ENEMY_NAMES[e.type] || e.type) + (e.stun > 0 && e.grabbable && !e.held ? ' · grab' : ''), hp: e.hp / e.maxHp, foe: true });
    for (const d of world.dummies || []) if (!d.dead) out.push({ id: d.id, x: d.x, y: d.y, r: d.r, name: 'Hulk (practice)', hp: d.hp / world.p.dummyHp });
    const held = world.grab?.held;
    for (const d of world.debris || []) if (!d.gone && d !== held) out.push({ id: d.id, x: d.x, y: d.y, r: d.r, name: cap(d.label) + ' · grab', hp: null, salvage: true, target: d === world.grab?.target });
    return out;
  }

  // Enemies matter most ("what am I hitting?"), then hulks, then salvage, which gives way.
  const rank = (o) => (o.foe ? (recentHits.has(o.id) ? 0 : 1) : !o.salvage ? 2 : o.target ? 3 : 4);

  function tagFor(o) {
    let el = tagEls.get(o.id);
    if (!el) {
      el = document.createElement('div');
      el.innerHTML = '<span class="n"></span><span class="bar"><i></i></span>';
      tagLayer.appendChild(el);
      tagEls.set(o.id, el);
    }
    el.className = 'nametag' + (o.foe ? ' foe' : '') + (recentHits.has(o.id) ? ' hit' : '');
    el.firstChild.textContent = o.name;
    el.lastChild.style.display = o.hp == null ? 'none' : '';
    if (o.hp != null) el.lastChild.firstChild.style.width = `${Math.max(0, Math.min(1, o.hp)) * 100}%`;
    return el;
  }

  /** Screen box of a body, so that salvage tags stay off enemy hulls. */
  function hull(view, o) {
    const c = view.worldToScreen(o.x, o.y);
    const r = Math.abs(view.worldToScreen(o.x + o.r, o.y).sx - c.sx);
    return { left: c.sx - r, right: c.sx + r, top: c.sy - r, bottom: c.sy + r, hull: true };
  }

  function updateTags(world, view, dt) {
    for (const [id, t] of recentHits) (t > dt ? recentHits.set(id, t - dt) : recentHits.delete(id));
    const s = world.ship;
    const near = taggable(world)
      .map((o) => ({ ...o, d: Math.hypot(o.x - s.x, o.y - s.y) - o.r }))
      .filter((o) => o.d < 9 || recentHits.has(o.id))
      .sort((a, b) => rank(a) - rank(b) || a.d - b.d);
    const taken = near.filter((o) => o.foe).map((o) => hull(view, o));
    let salvageLeft = window.innerWidth <= 560 ? 2 : 3;
    let slots = 5;
    const keep = new Set();
    for (const o of near) {
      if (!slots) break;
      if (o.salvage && !salvageLeft) continue;
      const at = view.worldToScreen(o.x, o.y + o.r + 0.4);
      if (!at) continue;
      const el = tagFor(o);
      keep.add(o.id);
      const w = el.offsetWidth;
      const box = { left: at.sx - w / 2 - 3, right: at.sx + w / 2 + 3, top: at.sy, bottom: at.sy + el.offsetHeight + 2 };
      // Salvage keeps off everything already placed; other tags only off other tags.
      // A second salvage tag with the same words close by says nothing new: the first one speaks for both.
      const blocker = () => taken.find((t) => (o.salvage || !t.hull) && (overlaps(box, t) || (o.salvage && repeats(box, o.name, t))));
      let t = blocker();
      // Enemy and hulk tags step down past each other (twice at most, so a tag stays near its owner);
      // a tag that still collides is left out, and the nearer one (placed first) keeps its name.
      for (let i = 0; t && !o.salvage && i < 2; i++, t = blocker()) {
        box.bottom += t.bottom - box.top;
        box.top = t.bottom;
      }
      const show = !t;
      el.style.visibility = show ? '' : 'hidden';
      el.style.transform = `translate(${at.sx}px, ${box.top}px) translate(-50%, 0)`;
      if (!show) continue;
      taken.push({ ...box, name: o.name });
      slots--;
      if (o.salvage) salvageLeft--;
    }
    for (const [id, el] of tagEls) if (!keep.has(id)) (el.remove(), tagEls.delete(id));
  }

  return { onEvent, update, say };
}
