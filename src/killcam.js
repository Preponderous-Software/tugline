// Kill cam: when a wave's last enemy (or any Breaker, or a versus tug) breaks, the game slows to a fifth of its
// speed for about a second while the camera leans in on the wreck, then eases back.
// The sim stays fixed-step: main.js only feeds it less time. The hitstop on the killing blow plays
// out first at normal speed, so the freeze and shake feel exactly as they do on any other hit.
// Pure: no DOM; the views read { k, x, y } and main.js reads scale.

export const KILLCAM = Object.freeze({
  slow: 0.2, // time scale at the bottom
  inS: 0.08, // real seconds to slow down
  holdS: 0.75, // real seconds at the bottom
  outS: 0.35, // real seconds back to full speed
  zoom: 0.3, // extra zoom at full lean (1.3x)
  lean: 0.6, // how far the camera moves from its usual spot toward the wreck, so the tug stays in view
});

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * Whether a run's current wave has nothing left to fight: no enemy alive and none still to spawn.
 * Read right after a break: the wave-clear event itself only comes a step or more later, since
 * kills happen in substeps, the run checks for a clear at the start of the next step, and the
 * killing blow's hitstop holds that step back.
 */
export function waveDone(w) {
  const run = w.run;
  return !!run && run.phase !== 'over' && !run.queue.length && !w.enemies.some((e) => !e.dead);
}

/**
 * The finishing break in one frame's events, or null: the last enemy break in the batch when that
 * wave is done (see waveDone), or the batch wins the run or ends a versus round, or a Breaker break at any time.
 */
export function finisher(events, done = false) {
  let last = null;
  let ends = done;
  let boss = null;
  for (const e of events) {
    if (e.type === 'break' && e.enemy) {
      last = e;
      if (e.kind === 'boss') boss = e;
    } else if (e.type === 'cleared' || e.type === 'roundend' || (e.type === 'over' && e.won)) ends = true;
  }
  return boss || (ends ? last : null);
}

export function createKillCam(cfg = KILLCAM) {
  const total = cfg.inS + cfg.holdS + cfg.outS;
  const st = { t: total, x: 0, y: 0 };
  return {
    /** Start the slow-down on a break at (x, y). */
    trigger(x, y) {
      st.t = 0;
      st.x = x;
      st.y = y;
    },
    /** Whether the kill cam is still running (main.js holds the wave-end screens until it's done). */
    get active() {
      return st.t < total;
    },
    /** Stop at once (a new world, End run). */
    cancel() {
      st.t = total;
    },
    /**
     * Advance by `dt` real seconds. While `frozen` (hitstop) the clock waits, so the freeze stays
     * its normal length. Returns { scale, k, x, y }: k is 0..1, how far the camera leans in.
     */
    update(dt, frozen = false) {
      if (st.t >= total) return { scale: 1, k: 0, x: st.x, y: st.y };
      if (!frozen) st.t = Math.min(total, st.t + dt);
      const t = st.t;
      let k;
      if (t < cfg.inS) k = smooth(t / cfg.inS);
      else if (t < cfg.inS + cfg.holdS) k = 1;
      else k = 1 - smooth((t - cfg.inS - cfg.holdS) / cfg.outS);
      const scale = frozen ? 1 : 1 - (1 - cfg.slow) * k;
      return { scale, k, x: st.x, y: st.y };
    },
  };
}
