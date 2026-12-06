// Contextual HUD: floating damage numbers, short toasts, and the touch drag line.
// Nothing sits on screen permanently except the two corner buttons.

export function createHud(root) {
  const layer = document.createElement('div');
  layer.className = 'hud';
  root.appendChild(layer);
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  root.appendChild(toast);
  const drag = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  drag.classList.add('drag');
  drag.innerHTML = '<line/><circle class="anchor" r="10"/><circle class="finger" r="18"/>';
  root.appendChild(drag);

  const numbers = []; // { el, x, y, age }
  let toastTimer = 0;

  function say(text, seconds = 3) {
    toast.textContent = text;
    toast.classList.add('show');
    toastTimer = seconds;
  }

  function onEvent(e) {
    if (e.type === 'hit') {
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
      say('Head thrown. Hold Reel in or press Grab to call it back.', 2);
    } else if (e.type === 'burst') {
      say('Fuel tank burst', 1.2);
    }
  }

  function update(dt, view, input) {
    for (const n of numbers) {
      n.age += dt;
      const p = view.worldToScreen(n.x, n.y);
      n.el.style.transform = `translate(${p.sx}px, ${p.sy - 30 - n.age * 60}px) translate(-50%, -50%) scale(${n.size})`;
      n.el.style.opacity = String(Math.max(0, 1 - n.age / 0.9));
    }
    while (numbers.length && numbers[0].age > 0.9) numbers.shift().el.remove();

    if (toastTimer > 0) {
      toastTimer -= dt;
      if (toastTimer <= 0) toast.classList.remove('show');
    }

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

  return { onEvent, update, say };
}
