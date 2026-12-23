// Play milestones: the page announces each one as an 'arcade:reached' event, which only the arcade
// listens for. It reads the world's events after the sim has stepped and never writes to the world.
// A replay being watched and a versus match announce nothing. It never throws.

export function reached(id) {
  try {
    globalThis.window?.dispatchEvent(new CustomEvent('arcade:reached', { detail: id }));
  } catch {
    /* never into the game */
  }
}

/** The milestone one of the world's events stands for, or null. */
export function milestoneFor(world, e) {
  if (world.replay || world.versus) return null;
  if (e.type === 'hit') return 'first-hit';
  if (e.type === 'cleared') return e.n === 1 ? 'first-wave-cleared' : e.n === 4 ? 'fourth-wave-cleared' : null;
  if (e.type === 'wave') return e.boss ? 'boss-wave' : null;
  if (e.type === 'over') return e.won ? 'run-won' : null;
  return null;
}

const sent = new WeakMap(); // world -> ids already announced from it: hits come many times a second

export function watchReached(world, events) {
  for (const e of events) {
    const id = milestoneFor(world, e);
    if (!id) continue;
    let seen = sent.get(world);
    if (!seen) sent.set(world, (seen = new Set()));
    if (seen.has(id)) continue;
    seen.add(id);
    reached(id);
  }
}
