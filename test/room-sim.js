// Makes the sound that phones in a room would record, for testing scans.
import { analyze, makeChirp } from '../public/dsp.js';
import { measureDistances, planChirps } from '../src/ranging.js';

let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/**
 * people: { id: { x, y, rate?, lost? } } with the hunter called 'hunter'.
 * badClock = how far off this phone's clock can be, in seconds.
 * lost = the chance that a chirp from or to this phone isn't heard at all.
 */
export function scan(people, { band = 'silent', echo = 0.5 } = {}) {
  const ids = Object.keys(people).filter((id) => id !== 'hunter');
  const plan = planChirps(ids, random);
  const phones = Object.entries(people).map(([id, p]) => ({
    id, rate: 48000, lost: 0, ...p,
    role: id === 'hunter' ? 'hunter' : 'target',
    chirpAt: id === 'hunter' ? plan.hunter : plan.targets[id],
    startsLate: (random() * 2 - 1) * (p.badClock ?? 0.025), // clocks never match exactly
    soundDelay: random() * 0.01, // what is left after a phone corrects for its own delay
  }));
  const reports = {};
  for (const ear of phones) {
    const recording = new Float64Array(Math.round(plan.seconds * ear.rate));
    for (let i = 0; i < recording.length; i++) recording[i] = (random() * 2 - 1) * 0.004;
    for (const mouth of phones) {
      const fine = makeChirp(mouth.role, band, ear.rate * 8).re;
      for (const at of mouth.chirpAt) {
        const same = mouth === ear;
        if (!same && (random() < mouth.lost || random() < ear.lost)) continue;
        const meters = same ? 0.1 : Math.hypot(mouth.x - ear.x, mouth.y - ear.y);
        const arrives = mouth.startsLate + mouth.soundDelay + at + meters / 343 - ear.startsLate;
        const volume = same ? 0.5 : 0.02 / Math.max(0.5, meters);
        for (const [delay, loud] of same ? [[0, 1]] : [[0, 1], [0.005, echo]]) {
          const start = (arrives + delay) * ear.rate;
          for (let i = Math.max(0, Math.ceil(start)); i < recording.length; i++) {
            const j = Math.round((i - start) * 8);
            if (j >= fine.length) break;
            recording[i] += fine[j] * volume * loud;
          }
        }
      }
    }
    reports[ear.id] = analyze(recording, ear.rate, ear.role, band, ear.chirpAt);
  }
  const { hunter, ...targets } = reports;
  return { plan, distances: measureDistances(plan, hunter, targets) };
}
