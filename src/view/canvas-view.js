// 2D fallback view: top-down canvas drawing of the same world. Never loads three.js.
import { heat } from '../fx.js';
import { wreckBlink } from '../sim/debris.js';
import { KILLCAM } from '../killcam.js';
import { versusFrame } from '../sim/versus.js';
import { drawRunBodies, drawVersusBodies, drawGhostBodies } from './run-2d.js'; // run mode: enemies, shots, twin head

/** A pre-rendered radial glow in one colour, drawn scaled with drawImage (no per-frame gradients). */
function glowSprite(r, g, b) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const grad = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, `rgba(255,255,255,1)`);
  grad.addColorStop(0.18, `rgba(${r},${g},${b},0.8)`);
  grad.addColorStop(0.5, `rgba(${r},${g},${b},0.22)`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  x.fillStyle = grad;
  x.fillRect(0, 0, 64, 64);
  return c;
}

export function createCanvasView(container) {
  const canvas = document.createElement('canvas');
  canvas.className = 'view';
  container.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  const cam = { x: 0, y: 0, ppm: 20, base: 20 }; // base: pixels per metre at the usual zoom
  let w = 1;
  let h = 1;
  let dpr = 1;

  const stars = [];
  {
    let s = 11;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 260; i++) stars.push({ x: r(), y: r(), style: `rgba(190,205,255,${(0.3 + r() * 0.7) * 0.6})` });
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = container.clientWidth || window.innerWidth;
    h = container.clientHeight || window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    // Phones: show about what the 3D view does (22 m across a portrait screen, ~26 m tall on
    // a landscape one), so enemies are not smaller in 2D. Larger screens keep 34 m on the short side.
    const small = Math.min(w, h) < 600;
    cam.base = cam.ppm = small ? (h > w ? w / 22 : h / 26) : Math.min(w, h) / 34;
  }
  resize();

  const glowHot = glowSprite(255, 150, 60);
  const glowWhite = glowSprite(255, 230, 190);
  const glowWell = glowSprite(255, 90, 30);
  let clock = 0;

  const X = (x) => (x - cam.x) * cam.ppm + w / 2;
  const Y = (y) => (y - cam.y) * cam.ppm + h / 2;

  function render(world, fx, dt, cine = null) {
    if (Math.min(window.devicePixelRatio || 1, 2) !== dpr) resize(); // a move between screens may fire no resize event
    const s = world.ship;
    const k = 1 - Math.exp(-dt * 4);
    if (world.versus) {
      // Versus: look at the middle of both tugs and zoom out as they separate.
      const fr = versusFrame(world);
      cam.x += (fr.x - cam.x) * k;
      cam.y += (fr.y - cam.y) * k;
      cam.ppm += (cam.base / fr.zoom - cam.ppm) * k;
    } else {
      // Kill cam (src/killcam.js): lean toward the wreck and zoom in a little.
      const lean = cine?.k || 0;
      const pull = lean * KILLCAM.lean;
      const tx = s.x * 0.7 + (cine ? (cine.x - s.x * 0.7) * pull : 0);
      const ty = s.y * 0.7 + (cine ? (cine.y - s.y * 0.7) * pull : 0);
      const kk = lean > 0 ? Math.max(k, 1 - Math.exp(-dt * 10)) : k;
      cam.x += (tx - cam.x) * kk;
      cam.y += (ty - cam.y) * kk;
      cam.ppm = cam.base * (1 + KILLCAM.zoom * lean);
    }
    const ox = fx.shake.x * cam.ppm * 0.6;
    const oy = fx.shake.y * cam.ppm * 0.6;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#05060a';
    ctx.fillRect(0, 0, w, h);
    for (const st of stars) {
      ctx.fillStyle = st.style;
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
    // Soft edge (a pull home, not a wall): a faint dashed ring.
    ctx.strokeStyle = 'rgba(255,160,64,0.3)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 10]);
    ctx.beginPath();
    ctx.arc(X(0), Y(0), R * cam.ppm, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    clock += dt;
    drawWells(world);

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
      if (!d.gone && !wreckBlink(d, world.p.wreckFade)) drawDebris(d);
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
    drawVersusBodies(ctx, world, fx, X, Y, cam.ppm); // versus only: player 2 and its chain
    drawGhostBodies(ctx, world, X, Y, cam.ppm); // the best run today, faint


    // Trail: a glowing ribbon, a wide dim pass then a hot thin core, added onto the scene.
    drawTrail(fx.trail, world.head.r);

    // Chain.
    ctx.strokeStyle = '#8a8f96';
    ctx.lineWidth = 3;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    // The chain pays out of the winch's fairlead, a little off the ship's centre toward the chain.
    const n1 = world.nodes[1] || world.head;
    const fa = Math.atan2(n1.y - s.y, n1.x - s.x);
    const chainEnd = grab.free ? world.nodes.length - 1 : world.nodes.length; // GRAB HOOK: a free head is off the chain
    ctx.moveTo(X(world.nodes[0].x + Math.cos(fa) * 0.6), Y(world.nodes[0].y + Math.sin(fa) * 0.6));
    for (let i = 1; i < chainEnd; i++) ctx.lineTo(X(world.nodes[i].x), Y(world.nodes[i].y));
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
    drawTugDetails(u, tm);
    ctx.restore();
    drawWinch(s, fa, u);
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
    // A light steel rim: at rest the head's dark fill alone all but vanishes into the backdrop.
    ctx.strokeStyle = grab.free ? (grab.recalling ? '#7fd8ff' : 'rgba(127,216,255,0.6)') : '#8a8f96';
    ctx.lineWidth = grab.free ? 3 : 2;
    ctx.stroke();
    if (ht > 0.02) additive(glowHot, hd.x, hd.y, hd.r * (2 + 4 * ht), Math.min(1, ht * 1.2));

    drawChunks(fx.chunks);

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
    drawBlooms(fx.blooms);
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
    } else if (d.kind === 'head') {
      ctx.fillStyle = '#4a2a24';
      ctx.beginPath();
      ctx.arc(0, 0, d.r * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#a05a50';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (d.kind === 'barrel') {
      ctx.fillStyle = '#5c6168';
      ctx.fillRect(-d.r * u, -0.35 * d.r * u, 2 * d.r * u, 0.7 * d.r * u);
      ctx.fillStyle = '#8f949a';
      ctx.fillRect(-0.85 * d.r * u, -0.48 * d.r * u, 0.3 * d.r * u, 0.96 * d.r * u);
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

  // --- Helpers for the well, trail, tug details, debris and blooms ---

  /** Draw a glow sprite centred on world (x, y), `size` metres across, with additive blending. */
  function additive(img, x, y, size, alpha) {
    const px = size * cam.ppm;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;
    ctx.drawImage(img, X(x) - px / 2, Y(y) - px / 2, px, px);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Gravity wells: dashed rings where the pull is 6, 2.5 and 1.2 m/s², crawling inward, and a dark core. */
  function drawWells(world) {
    const G = world.p.wellStrength || 0;
    const k = Math.min(1, G / 120);
    for (const well of world.wells || []) {
      const cx = X(well.x);
      const cy = Y(well.y);
      const gm = G * well.strength;
      const reach = (a) => Math.sqrt(Math.max(0, gm / a - well.radius * well.radius));
      if (k > 0) {
        additive(glowWell, well.x, well.y, reach(1.2) * 2, 0.12 + 0.2 * k);
        const levels = [6, 2.5, 1.2];
        ctx.lineWidth = 1.5;
        for (let i = 0; i < 3; i++) {
          const rr = reach(levels[i]);
          if (rr <= well.radius * 1.05) continue;
          ctx.strokeStyle = `rgba(255,138,58,${(0.5 - i * 0.12) * (0.4 + 0.6 * k)})`;
          ctx.setLineDash([0.5 * cam.ppm, 0.45 * cam.ppm]);
          ctx.lineDashOffset = -((clock * cam.ppm * (1.2 - i * 0.3) * (0.4 + k)) % (0.95 * cam.ppm));
          ctx.beginPath();
          ctx.arc(cx, cy, rr * cam.ppm, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.lineDashOffset = 0;
      }
      ctx.fillStyle = '#050505';
      ctx.beginPath();
      ctx.arc(cx, cy, well.radius * 0.6 * cam.ppm, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `rgba(255,106,32,${0.35 + 0.6 * k})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, well.radius * 0.72 * cam.ppm, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function drawTrail(tr, r) {
    if (tr.length < 2) return;
    ctx.globalCompositeOperation = 'lighter'; // butt caps: round ones overlap into bright beads
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < tr.length; i++) {
        const a = tr[i - 1];
        const b = tr[i];
        const sp = Math.min(1, Math.max(0, ((a.speed + b.speed) / 2 - 4) / 20));
        const f = (i / tr.length) * sp;
        if (f <= 0.01) continue;
        if (pass === 0) {
          ctx.strokeStyle = `rgba(255,${90 + 60 * f},30,${0.35 * f})`;
          ctx.lineWidth = r * cam.ppm * (0.6 + 1.8 * f);
        } else {
          ctx.strokeStyle = `rgba(255,${170 + 70 * f * f},${90 + 120 * f * f},${f})`;
          ctx.lineWidth = r * cam.ppm * 0.5 * f;
        }
        ctx.beginPath();
        ctx.moveTo(X(a.x), Y(a.y));
        ctx.lineTo(X(b.x), Y(b.y));
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Drawn in the tug's frame (x forward): twin nozzles, a lit windscreen, the roof beacon. */
  function drawTugDetails(u, tm) {
    ctx.fillStyle = '#8a5a22';
    ctx.fillRect(0.25 * u, -0.5 * u, 0.75 * u, 1.0 * u); // cab
    ctx.fillStyle = '#7fd8ff';
    ctx.fillRect(0.95 * u, -0.4 * u, 0.07 * u, 0.8 * u); // windscreen
    ctx.globalCompositeOperation = 'lighter';
    for (const z of [-0.42, 0.42]) {
      ctx.fillStyle = `rgba(58,156,255,${0.25 + 0.6 * tm})`;
      ctx.beginPath();
      ctx.moveTo(-1.0 * u, (z - 0.18) * u);
      ctx.lineTo((-1.15 - 0.2 - 1.1 * tm) * u, z * u);
      ctx.lineTo(-1.0 * u, (z + 0.18) * u);
      ctx.fill();
    }
    const ph = clock % 1.1;
    if (ph < 0.08 || (ph > 0.18 && ph < 0.26)) {
      ctx.fillStyle = 'rgba(255,90,26,0.9)';
      ctx.beginPath();
      ctx.arc(0.5 * u, 0, 0.22 * u, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /** The winch turret on top of the tug, its arm pointing along the chain. */
  function drawWinch(s, fa, u) {
    ctx.save();
    ctx.translate(X(s.x), Y(s.y));
    ctx.rotate(fa);
    ctx.fillStyle = '#23262a';
    ctx.beginPath();
    ctx.arc(0, 0, 0.42 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#6a5a40';
    ctx.fillRect(-0.24 * u, -0.3 * u, 0.48 * u, 0.6 * u); // drum
    ctx.fillStyle = '#ffa040';
    ctx.fillRect(-0.3 * u, -0.36 * u, 0.6 * u, 0.07 * u);
    ctx.fillRect(-0.3 * u, 0.29 * u, 0.6 * u, 0.07 * u);
    ctx.fillStyle = '#4a4f55';
    ctx.fillRect(0.1 * u, -0.07 * u, 0.5 * u, 0.14 * u); // arm to the fairlead
    ctx.restore();
  }

  function drawChunks(chunks) {
    for (const c of chunks) {
      const f = c.life / c.max;
      const sz = c.size * Math.min(1, f * 2.5) * cam.ppm;
      const hot = Math.max(0, f - 0.6) / 0.4;
      ctx.save();
      ctx.translate(X(c.x), Y(c.y));
      ctx.rotate(c.rx);
      ctx.scale(1, 0.35 + 0.65 * Math.abs(Math.cos(c.ry))); // tumbling plate foreshortens
      const base = c.tint < 0.6 ? [190, 150, 45] : [115, 120, 128];
      ctx.fillStyle = `rgb(${base[0] + (255 - base[0]) * hot},${base[1] + (140 - base[1]) * hot},${base[2] + (40 - base[2]) * hot})`;
      ctx.beginPath();
      ctx.moveTo(-sz, -sz * 0.6);
      ctx.lineTo(sz * 0.9, -sz * 0.3);
      ctx.lineTo(sz * 0.4, sz * 0.7);
      ctx.lineTo(-sz * 0.7, sz * 0.4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  function drawBlooms(blooms) {
    for (const b of blooms) {
      const f = b.life / b.max;
      additive(glowWhite, b.x, b.y, b.size * (1.3 - 0.3 * f) * 1.4, Math.min(1, f * (0.6 + 0.6 * Math.min(1, b.k))));
    }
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
