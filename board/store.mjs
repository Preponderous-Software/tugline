// Board storage: one JSON file per day, plus the log of every run on the board so it can be re-checked.
//   <dir>/<date>.json               { entries: [{ key, name, score, wave, result, at, log }] }, best first
//   <dir>/logs/<date>/<log>.json    the verified log (tools/verify-run.mjs reads it)
// Swap this module for a database by keeping submit() and top(). Calls are synchronous, so within one
// server process each read-modify-write is whole. Run only one server per data directory.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const MAX_PER_DAY = 500; // bounds the disk one day can take

export function createStore(dir, { maxPerDay = MAX_PER_DAY } = {}) {
  mkdirSync(dir, { recursive: true });

  const dayFile = (date) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`bad date ${date}`);
    return join(dir, `${date}.json`);
  };
  const logFile = (date, id) => join(dir, 'logs', date, `${id}.json`);

  function read(date) {
    try {
      return JSON.parse(readFileSync(dayFile(date), 'utf8')).entries;
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err; // a damaged file is left for a person to look at, never overwritten
    }
  }
  function writeAtomic(file, value) {
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(value));
    renameSync(tmp, file);
  }

  return {
    top(date, limit = 20) {
      return read(date)
        .slice(0, limit)
        .map(({ name, score, wave }, i) => ({ rank: i + 1, name, score, wave }));
    },
    /** Keep the best run per key per day. Returns that player's rank, or null if the day is full of better runs. */
    submit(date, { key, name, score, wave, result, log }) {
      const entries = read(date);
      // The run itself, not the file around it: the same inputs give the same id whatever the field order.
      const id = createHash('sha256').update(JSON.stringify([log.seed, log.n, log.data, log.actions])).digest('hex').slice(0, 32);
      if (entries.some((e) => e.log === id && e.key !== key)) {
        throw Object.assign(new Error('That run is already on the board under another name.'), { status: 409 });
      }
      const at = entries.findIndex((e) => e.key === key);
      if (at >= 0 && entries[at].score >= score) return at + 1;
      const entry = { key, name, score, wave, result, at: new Date().toISOString(), log: id };
      const old = at >= 0 ? entries.splice(at, 1) : [];
      // Ties: the run that got there first stays ahead.
      let i = entries.findIndex((e) => e.score < score);
      if (i < 0) i = entries.length;
      entries.splice(i, 0, entry);
      const dropped = [...old, ...entries.splice(maxPerDay)];
      const kept = !dropped.includes(entry);
      if (kept) {
        mkdirSync(join(dir, 'logs', date), { recursive: true });
        writeAtomic(logFile(date, id), { ...log, score, result, wave });
      }
      writeAtomic(dayFile(date), { entries });
      for (const e of dropped) if (!entries.some((k) => k.log === e.log)) rmSync(logFile(date, e.log), { force: true });
      return kept ? i + 1 : null;
    },
  };
}
