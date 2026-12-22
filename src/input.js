// Mouse, touch and gamepad all produce the same thing: a steering offset from the ship.
//  - Mouse: the cursor's point on the arena floor, relative to the ship (aim where you want to be).
//  - Touch: drag from wherever the finger lands; the drag vector is the offset. Lift = brake.
//  - Gamepad: left stick deflection is the offset. RT reels in, LT reels out.
// Reel: hold left mouse / Reel in button / RT to pull in; right mouse / Reel out / LT to let out.
// Grab: Space / middle mouse / Grab button / gamepad A. Edge-triggered: read() returns grab: true once per press.

const TOUCH_PX_PER_M = 25; // ~110 px of drag ≈ 4.4 m offset ≈ 14 m/s cruise

export function createInput(target, { screenToWorld, onFirstInput, onModeChange, initialMode = 'mouse', blocked = () => false, padSkip = () => false }) {
  const st = {
    mode: initialMode, // mouse | touch | pad
    cursor: null, // {sx, sy} last mouse position in CSS pixels
    drag: null, // {id, ax, ay, x, y} active touch drag
    reelIn: false,
    reelOut: false,
    wheel: 0,
    pad: null,
    started: false,
    grab: false, // a Grab press waiting for the next read()
    padA: false, // gamepad A held last poll (for edge detection)
  };

  const setMode = (m) => {
    if (st.mode !== m) {
      st.mode = m;
      onModeChange?.(m);
    }
  };
  const first = () => {
    if (!st.started) {
      st.started = true;
      onFirstInput?.();
    }
  };

  target.addEventListener('pointerdown', (e) => {
    first();
    if (e.pointerType === 'touch') {
      setMode('touch');
      if (!st.drag) st.drag = { id: e.pointerId, ax: e.clientX, ay: e.clientY, x: e.clientX, y: e.clientY };
      e.preventDefault();
      return;
    }
    setMode('mouse');
    st.cursor = { sx: e.clientX, sy: e.clientY };
    if (e.button === 1) {
      st.grab = true; // middle mouse: Grab
      e.preventDefault();
    }
    if (e.button === 0) st.reelIn = true;
    if (e.button === 2) st.reelOut = true;
  });
  target.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') {
      if (st.drag && st.drag.id === e.pointerId) {
        st.drag.x = e.clientX;
        st.drag.y = e.clientY;
      }
      return;
    }
    // A second mouse button pressed or released while one is held only shows up here, not as pointerdown/up.
    if (st.reelIn || st.reelOut) {
      st.reelIn = !!(e.buttons & 1);
      st.reelOut = !!(e.buttons & 2);
    }
    if (st.mode !== 'mouse' && st.mode !== 'pad') return;
    if (st.mode === 'pad' && st.cursor && Math.hypot(e.clientX - st.cursor.sx, e.clientY - st.cursor.sy) < 8) return;
    setMode('mouse');
    st.cursor = { sx: e.clientX, sy: e.clientY };
  });
  const up = (e) => {
    if (e.pointerType === 'touch') {
      if (st.drag && st.drag.id === e.pointerId) st.drag = null;
      return;
    }
    if (e.button === 0) st.reelIn = false;
    if (e.button === 2) st.reelOut = false;
  };
  // Listen on window so a release outside the play area still lets go.
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  target.addEventListener('contextmenu', (e) => e.preventDefault());
  // Middle click would start autoscroll.
  target.addEventListener('mousedown', (e) => e.button === 1 && e.preventDefault());
  // Space: Grab. Ignored while typing in a field (the Tune sliders keep their keys).
  const typing = (e) => e.target instanceof HTMLElement && e.target.matches('input, textarea, select');
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || typing(e)) return;
    if (blocked()) return; // in a menu Space presses the focused button, as usual
    e.preventDefault(); // no page scroll, no click on a focused button
    if (e.repeat) return;
    first();
    st.grab = true;
  });
  window.addEventListener('keyup', (e) => e.code === 'Space' && !typing(e) && !blocked() && e.preventDefault());
  target.addEventListener(
    'wheel',
    (e) => {
      first();
      st.wheel = Math.max(-1, Math.min(1, st.wheel + Math.sign(e.deltaY) * 0.5));
      e.preventDefault();
    },
    { passive: false },
  );
  const held = new Set(); // on-screen buttons showing as pressed
  /** Let go of everything: on leaving the window, and when How to play opens or closes. */
  function release() {
    st.reelIn = st.reelOut = st.grab = false;
    st.drag = null;
    st.pad = null;
    st.wheel = 0;
    st.padA = true; // an A button still held from a menu must be let go before it grabs
    for (const el of held) el.classList.remove('held');
  }
  window.addEventListener('blur', release);
  document.addEventListener('visibilitychange', () => document.hidden && release());

  /** Hold-to-reel buttons for touch. */
  function bindReelButton(el, dir) {
    held.add(el);
    const on = (e) => {
      first();
      if (dir > 0) st.reelIn = true;
      else st.reelOut = true;
      el.classList.add('held');
      e.preventDefault();
      e.stopPropagation();
    };
    const off = (e) => {
      if (dir > 0) st.reelIn = false;
      else st.reelOut = false;
      el.classList.remove('held');
      e?.stopPropagation();
    };
    el.addEventListener('pointerdown', on);
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
    el.addEventListener('pointerleave', off);
  }

  /** Tap-to-grab button for touch. */
  function bindGrabButton(el) {
    held.add(el);
    el.addEventListener('pointerdown', (e) => {
      first();
      st.grab = true;
      el.classList.add('held');
      e.preventDefault();
      e.stopPropagation();
    });
    const off = (e) => {
      el.classList.remove('held');
      e?.stopPropagation();
    };
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
    el.addEventListener('pointerleave', off);
  }

  function pollPad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p || !p.connected || padSkip(p.index)) continue; // versus: player 2's pad
      let x = p.axes[0] || 0;
      let y = p.axes[1] || 0;
      const m = Math.hypot(x, y);
      const dead = 0.15;
      const rt = p.buttons[7]?.value || 0;
      const lt = p.buttons[6]?.value || 0;
      const a = !!p.buttons[0]?.pressed;
      if (a && !st.padA) {
        first();
        setMode('pad');
        st.grab = true;
      }
      st.padA = a;
      if (m < dead && rt < 0.1 && lt < 0.1) {
        st.pad = st.mode === 'pad' ? { x: 0, y: 0, rt, lt } : null;
        return;
      }
      first();
      setMode('pad');
      const k = m < dead ? 0 : ((m - dead) / (1 - dead)) ** 1.4 / m;
      st.pad = { x: x * k, y: y * k, rt, lt };
      return;
    }
    st.pad = null;
  }

  /**
   * Read the steering offset for this tick. ship = {x, y} in world metres.
   * Returns { ox, oy, reel, grab } where reel > 0 pulls in and grab is true once per press.
   */
  function read(ship, offsetMax) {
    pollPad();
    let ox = 0;
    let oy = 0;
    let reel = (st.reelIn ? 1 : 0) - (st.reelOut ? 1 : 0);
    if (st.mode === 'pad' && st.pad) {
      ox = st.pad.x * offsetMax;
      oy = st.pad.y * offsetMax;
      reel += st.pad.rt - st.pad.lt;
    } else if (st.mode === 'touch') {
      if (st.drag) {
        // Screen-space drag mapped onto the floor: right is +x, down is +y in the world.
        ox = (st.drag.x - st.drag.ax) / TOUCH_PX_PER_M;
        oy = (st.drag.y - st.drag.ay) / TOUCH_PX_PER_M;
      }
    } else if (st.cursor) {
      const p = screenToWorld(st.cursor.sx, st.cursor.sy);
      if (p) {
        ox = p.x - ship.x;
        oy = p.y - ship.y;
      }
    }
    if (st.wheel !== 0) {
      reel += -st.wheel * 2; // scroll down lets out, scroll up pulls in
      st.wheel *= 0.85;
      if (Math.abs(st.wheel) < 0.02) st.wheel = 0;
    }
    const grab = st.grab && !blocked();
    st.grab = false;
    return { ox, oy, reel: Math.max(-1, Math.min(1, reel)), grab };
  }

  return { read, release, bindReelButton, bindGrabButton, state: st };
}

/**
 * Player 2 in versus. A second gamepad (pad index 1) if there is one: left stick flies, RT reels in,
 * LT reels out. Otherwise the keyboard: WASD flies, Q reels in, E reels out.
 * read(offsetMax) returns { ox, oy, reel, grab } like the main input (grab is always false: no salvage in versus).
 */
export function createPlayer2Input() {
  const keys = new Set();
  const typing = (e) => e.target instanceof HTMLElement && e.target.matches('input, textarea, select');
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
    if (!['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE'].includes(e.code)) return;
    keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  const clear = () => keys.clear();
  window.addEventListener('blur', clear);
  document.addEventListener('visibilitychange', () => document.hidden && clear());

  /** padIndex: which gamepad is player 2's (see versusPadRoles), or null for keyboard only. */
  function read(offsetMax, padIndex = null) {
    const pad = padIndex != null && navigator.getGamepads ? navigator.getGamepads()[padIndex] : null;
    let ox = 0;
    let oy = 0;
    let reel = 0;
    if (pad && pad.connected) {
      const x = pad.axes[0] || 0;
      const y = pad.axes[1] || 0;
      const m = Math.hypot(x, y);
      const dead = 0.15;
      if (m >= dead) {
        const k = ((m - dead) / (1 - dead)) ** 1.4 / m;
        ox = x * k * offsetMax;
        oy = y * k * offsetMax;
      }
      reel = (pad.buttons[7]?.value || 0) - (pad.buttons[6]?.value || 0);
    }
    if (!ox && !oy) {
      const dx = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
      const dy = (keys.has('KeyS') ? 1 : 0) - (keys.has('KeyW') ? 1 : 0);
      const m = Math.hypot(dx, dy);
      if (m) {
        ox = (dx / m) * offsetMax;
        oy = (dy / m) * offsetMax;
      }
    }
    reel += (keys.has('KeyQ') ? 1 : 0) - (keys.has('KeyE') ? 1 : 0);
    return { ox, oy, reel: Math.max(-1, Math.min(1, reel)), grab: false }; // no salvage in versus, so nothing to grab
  }
  return { read };
}

/**
 * Versus: who gets which gamepad. Player 1 keeps a pad only if they were already on one when the
 * match began; otherwise the first pad goes to player 2 (mouse + one pad is the usual couch setup).
 * connected: the indices of the connected pads, in order. Returns { p1, p2 }: a pad index or null.
 */
export function versusPadRoles(connected, p1OnPad) {
  if (p1OnPad) return { p1: connected[0] ?? null, p2: connected[1] ?? null };
  return { p1: null, p2: connected[0] ?? null };
}
