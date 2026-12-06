// 2D fallback view: top-down canvas drawing of the same world. Never loads three.js.
import { heat } from '../fx.js';
import { drawRunBodies } from './run-2d.js'; // run mode: enemies, shots, twin head

export function createCanvasView(container) {
  const canvas = document.createElement('canvas');
  canvas.className = 'view';
  container.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  const cam = { x: 0, y: 0, ppm: 20 };
  let w = 1;
  let h = 1;
  let dpr = 1;

  const stars = [];
  {
    let s = 11;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 260; i++) stars.push({ x: r(), y: r(), b: 0.3 + r() * 0.7 });
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = container.clientWidth || window.innerWidth;
    h = container.clientHeight || window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    cam.ppm = Math.min(w, h) / 34;
  }
  resize();

  const X = (x) => (x - cam.x) * cam.ppm + w / 2;
  const Y = (y) => (y - cam.y) * cam.ppm + h / 2;

  function render(world, fx, dt) {
    const s = world.ship;
    const k = 1 - Math.exp(-dt * 4);
    cam.x += (s.x * 0.7 - cam.x) * k;
    cam.y += (s.y * 0.7 - cam.y) * k;
    const ox = fx.shake.x * cam.ppm * 0.6;
    const oy = fx.shake.y * cam.ppm * 0.6;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#05060a';
    ctx.fillRect(0, 0, w, h);
    for (const st of stars) {
      ctx.fillStyle = `rgba(190,205,255,${st.b * 0.6})`;
      ctx.fillRect(((st.x * w - cam.x * 2) % w + w) % w, ((st.y * h - cam.y * 2) % h + h) % h, 1.5, 1.5);
    }
    ctx.translate(ox, oy);

    // Arena.
    const R = world.p.arenaRadius;
    ctx.strokeStyle = 'rgba(255,160,64,0.12)';
    ctx.lineWidth = 1;
    for (let r = R / 6; r < R; r += R / 6) {
      ctx.beginPath();
      ctx.arc(X(0), Y(0), r * cam.ppm, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255,160,64,0.7)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(X(0), Y(0), R * cam.ppm, 0, Math.PI * 2);
    ctx.stroke();

    // Hulks.
    for (const d of world.dummies) {
      if (d.dead) continue;
      const hp = Math.max(0, d.hp / world.p.dummyHp);
      const fl = fx.flash.get(d.id) || 0;
      ctx.fillStyle = fl ? '#fff' : `rgb(${60 + 140 * hp},${45 + 115 * hp},${15 + 25 * hp})`;
      ctx.beginPath();
      ctx.arc(X(d.x), Y(d.y), d.r * cam.ppm * (1 + fl * 2), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#23262a';
      ctx.lineWidth = d.r * cam.ppm * 0.25;
      ctx.beginPath();
      ctx.arc(X(d.x), Y(d.y), d.r * cam.ppm * 0.55, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Sparring posts.
    for (const sp of world.spinners) {
      ctx.strokeStyle = '#8a8f96';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(X(sp.cx), Y(sp.cy));
      ctx.lineTo(X(sp.head.x), Y(sp.head.y));
      ctx.stroke();
      ctx.fillStyle = '#23262a';
      ctx.beginPath();
      ctx.arc(X(sp.cx), Y(sp.cy), sp.r * cam.ppm, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ff3b3b';
      ctx.beginPath();
      ctx.arc(X(sp.cx), Y(sp.cy), 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#c0302a';
      ctx.beginPath();
      ctx.arc(X(sp.head.x), Y(sp.head.y), sp.head.r * cam.ppm, 0, Math.PI * 2);
      ctx.fill();
    }

    // Debris (GRAB HOOK): salvage to grab; held debris rides on the chain end.
    const grab = world.grab || {};
    for (const d of world.debris || []) {
      if (!d.gone) drawDebris(d);
    }
    if (grab.target) {
      ctx.strokeStyle = 'rgba(127,216,255,0.85)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(X(grab.target.x), Y(grab.target.y), (grab.target.r + 0.3) * cam.ppm, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    drawRunBodies(ctx, world, fx, X, Y, cam.ppm); // run mode only; no-op in the sandbox

    // Trail.
    const tr = fx.trail;
    for (let i = 1; i < tr.length; i++) {
      const a = tr[i - 1];
      const b = tr[i];
      const f = (i / tr.length) * Math.min(1, Math.max(0, (b.speed - 4) / 20));
      if (f <= 0.01) continue;
      ctx.strokeStyle = `rgba(255,${150 + 60 * f},64,${f})`;
      ctx.lineWidth = world.head.r * cam.ppm * 1.2 * f;
      ctx.beginPath();
      ctx.moveTo(X(a.x), Y(a.y));
      ctx.lineTo(X(b.x), Y(b.y));
      ctx.stroke();
    }

    // Chain.
    ctx.strokeStyle = '#8a8f96';
    ctx.lineWidth = 3;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    const chainEnd = grab.free ? world.nodes.length - 1 : world.nodes.length; // GRAB HOOK: a free head is off the chain
    world.nodes.slice(0, chainEnd).forEach((n, i) => (i ? ctx.lineTo(X(n.x), Y(n.y)) : ctx.moveTo(X(n.x), Y(n.y))));
    ctx.stroke();
    ctx.setLineDash([]);

    // Ship.
    const th = s.thrust || { x: 0, y: 0 };
    const ang = Math.atan2(th.y, th.x);
    ctx.save();
    ctx.translate(X(s.x), Y(s.y));
    ctx.rotate(ang);
    const u = cam.ppm;
    ctx.fillStyle = fx.flash.get('ship') ? '#ff5050' : '#4a4f55';
    ctx.fillRect(-0.95 * u, -0.65 * u, 1.9 * u, 1.3 * u);
    ctx.fillStyle = '#23262a';
    ctx.fillRect(-0.8 * u, -0.45 * u, 0.7 * u, 0.9 * u);
    ctx.fillStyle = '#ffa040';
    ctx.fillRect(-0.85 * u, -0.68 * u, 1.7 * u, 0.08 * u);
    ctx.fillRect(-0.85 * u, 0.6 * u, 1.7 * u, 0.08 * u);
    const tm = Math.hypot(th.x, th.y) / world.p.thrustMax;
    ctx.fillStyle = `rgba(127,216,255,${0.3 + tm * 0.7})`;
    ctx.beginPath();
    ctx.arc(-1.2 * u, 0, (0.15 + tm * 0.3) * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    if (s.hp < world.p.shipHp) {
      ctx.strokeStyle = '#ff4040';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(X(s.x), Y(s.y), 1.45 * u, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * s.hp) / world.p.shipHp);
      ctx.stroke();
    }

    // Head.
    const hd = world.head;
    const ht = heat(fx, world);
    ctx.fillStyle = `rgb(${58 + 197 * ht},${54 + 106 * ht},${50 + 14 * ht})`;
    ctx.beginPath();
    // GRAB HOOK: holding something, the head is a small claw on top of it; free, it gets a cool rim.
    const headR = grab.held ? world.p.headRadius * 0.55 : hd.r;
    ctx.arc(X(hd.x), Y(hd.y), headR * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = grab.free ? (grab.recalling ? '#7fd8ff' : 'rgba(127,216,255,0.6)') : '#23262a';
    ctx.lineWidth = grab.free ? 3 : 2;
    ctx.stroke();

    // Sparks and rings.
    for (const p of fx.sparks) {
      const f = p.life / p.max;
      ctx.fillStyle = p.hot ? `rgba(255,${150 + 80 * f},64,${f})` : `rgba(127,216,255,${f})`;
      ctx.fillRect(X(p.x) - 1.5, Y(p.y) - 1.5, 3, 3);
    }
    for (const r of fx.rings) {
      const t = 1 - r.life / r.max;
      ctx.strokeStyle = r.color === 'cool' ? `rgba(127,216,255,${1 - t})` : `rgba(255,160,64,${1 - t})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(X(r.x), Y(r.y), (0.3 + r.size * t) * u, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Salvage, top-down: fuel tank (capsule), dead satellite (box + panels), scrap plate (shard). */
  function drawDebris(d) {
    const u = cam.ppm;
    ctx.save();
    ctx.translate(X(d.x), Y(d.y));
    ctx.rotate(d.a);
    if (d.kind === 'tank') {
      ctx.fillStyle = '#b8462e';
      ctx.beginPath();
      ctx.roundRect(-d.r * u, -d.r * 0.62 * u, 2 * d.r * u, 1.24 * d.r * u, 0.6 * d.r * u);
      ctx.fill();
      ctx.fillStyle = '#e8d8b0';
      ctx.fillRect(-0.15 * d.r * u, -d.r * 0.62 * u, 0.3 * d.r * u, 1.24 * d.r * u);
    } else if (d.kind === 'sat') {
      ctx.fillStyle = '#2c4f7a';
      ctx.fillRect(-d.r * u, -0.3 * d.r * u, 2 * d.r * u, 0.6 * d.r * u);
      ctx.fillStyle = '#c9b98a';
      ctx.fillRect(-0.38 * d.r * u, -0.45 * d.r * u, 0.76 * d.r * u, 0.9 * d.r * u);
      ctx.strokeStyle = '#7fd8ff55';
      ctx.lineWidth = 1;
      for (const sx of [-0.75, 0.75]) ctx.strokeRect((sx - 0.2) * d.r * u, -0.3 * d.r * u, 0.4 * d.r * u, 0.6 * d.r * u);
    } else {
      ctx.fillStyle = '#8f949a';
      ctx.beginPath();
      ctx.moveTo(-d.r * u, -0.5 * d.r * u);
      ctx.lineTo(0.7 * d.r * u, -0.8 * d.r * u);
      ctx.lineTo(d.r * u, 0.4 * d.r * u);
      ctx.lineTo(-0.4 * d.r * u, 0.8 * d.r * u);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#4a4f55';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  function screenToWorld(sx, sy) {
    const rect = canvas.getBoundingClientRect();
    return { x: (sx - rect.left - w / 2) / cam.ppm + cam.x, y: (sy - rect.top - h / 2) / cam.ppm + cam.y };
  }
  function worldToScreen(x, y) {
    const rect = canvas.getBoundingClientRect();
    return { sx: rect.left + X(x), sy: rect.top + Y(y) };
  }
  function dispose() {
    canvas.remove();
  }

  return { name: '2d', render, resize, screenToWorld, worldToScreen, dispose, canvas };
}
