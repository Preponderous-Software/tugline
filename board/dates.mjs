// Which daily seeds a submission may claim. The game names the daily seed after the player's LOCAL date
// (dailySeed in src/game/run.js), and the server does not know the player's time zone. So it accepts every
// date that is "today" or "yesterday" somewhere on Earth right now: time zones run from UTC-12 to UTC+14.
// That is 3 dates, or 4 for two hours of each UTC day.
const HOUR = 3600 * 1000;
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

export function openDates(now) {
  const t = now.getTime();
  const out = [];
  const last = day(t + 14 * HOUR);
  for (let d = t - 36 * HOUR; ; d += 24 * HOUR) {
    out.push(day(d));
    if (day(d) >= last) return out;
  }
}
