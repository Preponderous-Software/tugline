// 2D drawing for run mode: enemies, their chains, turret shots and the player's twin head.
// Called from canvas-view.js; does nothing in the sandbox (no world.enemies).

const COLORS = {
  skiff: '#e0503a',
  rival: '#b8402e',
  turret: '#3fb6a8',
  mine: '#ffd23f',
  boss: '#d02a2a',
};

function chain(ctx, nodes, X, Y, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  nodes.forEach((n, i) => (i ? ctx.lineTo(X(n.x), Y(n.y)) : ctx.moveTo(X(n.x), Y(n.y))));
  ctx.stroke();
  ctx.setLineDash([]);
}

function circle(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

export function drawRunBodies(ctx, world, fx, X, Y, u) {
  if (!world.enemies) return;
  const s = world.ship;
  const t = world.t;

  for (const fl of world.extraFlails || []) {
    chain(ctx, fl.nodes, X, Y, '#8a8f96', 2);
    ctx.fillStyle = '#6a625a';
    circle(ctx, X(fl.head.x), Y(fl.head.y), fl.head.r * u);
    ctx.fill();
    ctx.strokeStyle = '#ffa040';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  for (const e of world.enemies) {
    if (e.dead) continue;
    const fl = fx.flash.get(e.id) || 0;
    const col = fl ? '#ffffff' : COLORS[e.type];
    const x = X(e.x);
    const y = Y(e.y);
    const r = e.r * u;
    if (e.flail) {
      chain(ctx, e.flail.nodes, X, Y, '#a05a50', e.type === 'boss' ? 4 : 2.5);
      const hd = e.flail.head;
      ctx.fillStyle = e.stun > 0 ? '#7fd8ff' : '#7a1d1d';
      circle(ctx, X(hd.x), Y(hd.y), hd.r * u);
      ctx.fill();
      ctx.strokeStyle = '#ff5a4a';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    const ang = Math.atan2(s.y - e.y, s.x - e.x);
    ctx.save();
    ctx.translate(x, y);
    if (e.type === 'skiff') {
      // A dart that points at its prey; glows while lining up a charge.
      ctx.rotate(e.state === 'charge' ? Math.atan2(e.cy, e.cx) : ang);
      if (e.state === 'aim' || e.state === 'charge') {
        ctx.fillStyle = 'rgba(255,90,60,0.35)';
        circle(ctx, 0, 0, r * 1.6);
        ctx.fill();
      }
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(r * 1.2, 0);
      ctx.lineTo(-r * 0.9, -r * 0.8);
      ctx.lineTo(-r * 0.5, 0);
      ctx.lineTo(-r * 0.9, r * 0.8);
      ctx.closePath();
      ctx.fill();
    } else if (e.type === 'rival' || e.type === 'boss') {
      ctx.rotate(ang + Math.PI / 2);
      ctx.fillStyle = col;
      ctx.fillRect(-r * 0.95, -r * 0.65, r * 1.9, r * 1.3);
      ctx.fillStyle = '#23262a';
      ctx.fillRect(-r * 0.5, -r * 0.4, r * 0.7, r * 0.8);
      if (e.type === 'boss') {
        ctx.strokeStyle = '#ffd0a0';
        ctx.lineWidth = 3;
        ctx.strokeRect(-r * 0.95, -r * 0.65, r * 1.9, r * 1.3);
      }
    } else if (e.type === 'turret') {
      ctx.rotate(ang);
      const charge = Math.max(0, 1 - e.fire / 0.8);
      ctx.fillStyle = col;
      circle(ctx, 0, 0, r);
      ctx.fill();
      ctx.fillStyle = '#23262a';
      ctx.fillRect(0, -r * 0.22, r * 1.4, r * 0.44);
      ctx.fillStyle = `rgba(255,80,200,${0.3 + 0.7 * charge})`;
      circle(ctx, 0, 0, r * 0.35);
      ctx.fill();
    } else if (e.type === 'mine') {
      const blink = (Math.sin(t * (e.batted > 0 ? 30 : 8)) + 1) / 2;
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + t;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 0.8, Math.sin(a) * r * 0.8);
        ctx.lineTo(Math.cos(a) * r * 1.35, Math.sin(a) * r * 1.35);
        ctx.stroke();
      }
      ctx.fillStyle = '#3a3428';
      circle(ctx, 0, 0, r);
      ctx.fill();
      ctx.fillStyle = `rgba(255,60,40,${0.3 + 0.7 * blink})`;
      circle(ctx, 0, 0, r * 0.4);
      ctx.fill();
    }
    ctx.restore();
    // Health arc only once it's been hurt.
    if (e.hp < e.maxHp) {
      ctx.strokeStyle = '#ff9a40';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, r + 0.35 * u, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * Math.max(0, e.hp)) / e.maxHp);
      ctx.stroke();
    }
    if (e.stun > 0 && e.type !== 'mine') {
      ctx.strokeStyle = 'rgba(127,216,255,0.8)';
      ctx.lineWidth = 2;
      circle(ctx, x, y, r + 0.6 * u);
      ctx.stroke();
      if (e.grabbable && !e.held) {
        // Grabbable: a spinning dashed ring and a GRAB tag, so it reads as "take this one".
        ctx.save();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([0.5 * u, 0.35 * u]);
        ctx.lineDashOffset = -t * 6 * u;
        circle(ctx, x, y, r + 0.95 * u);
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold ${Math.max(10, 0.55 * u)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText('GRAB', x, y - r - 1.2 * u);
      }
    }
  }

  for (const sh of world.shots) {
    ctx.fillStyle = sh.batted ? '#ffa040' : '#ff50c8';
    circle(ctx, X(sh.x), Y(sh.y), sh.r * u * 1.2);
    ctx.fill();
  }
}
