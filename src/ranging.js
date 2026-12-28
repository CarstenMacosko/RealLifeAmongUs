// Works out who is near the hunter (an imposter) from everyone's chirps.
//
// The hunter and every target chirp several times, and all phones record all of
// it. Take one hunter chirp and one target chirp. The hunter hears its own at
// once and the target's late. The target hears its own at once and the
// hunter's late. Adding up both delays gives the time for sound to go there
// and back, and the phones' clocks never have to agree.
//
// Any hunter chirp can be paired with any target chirp, so it is enough if one
// of each gets through.
//
// Phones sync their clocks with the server and know their own speaker delay, so
// everyone chirps in their own time slot and chirps rarely overlap.
const SPEED_OF_SOUND = 343; // meters per second at 20 C
const OWN_SPEAKER_TO_MIC_M = 0.1; // rough gap inside a phone
const FARTHEST_M = 10; // ignore anything that seems farther away
const START_SEC = 0.3;
const AFTER_HUNTER_SEC = 0.3; // let the hunter's own loud chirp fade away
const SLOT_SEC = 0.13;
const MIN_ROUND_SEC = 0.9;
const TAIL_SEC = 0.4;
const SYNC_ERROR_SEC = 0.04; // how far off a phone's timing usually is, at most
const AGREE_SEC = 0.004;
const AGREE_M = 0.6;

function shuffle(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Who chirps when, in seconds: { seconds, hunter: [...], targets: { id: [...] } } */
export function planChirps(targetIds, random = Math.random) {
  const rounds = targetIds.length <= 12 ? 3 : 2;
  const roundSec = Math.max(MIN_ROUND_SEC, AFTER_HUNTER_SEC + targetIds.length * SLOT_SEC);
  const plan = { seconds: 0, hunter: [], targets: Object.fromEntries(targetIds.map((id) => [id, []])) };
  for (let round = 0; round < rounds; round++) {
    const start = START_SEC + round * roundSec;
    plan.hunter.push(start);
    // A new order each round, so two chirps that overlap once don't overlap again.
    shuffle(targetIds, random).forEach((id, slot) => plan.targets[id].push(start + AFTER_HUNTER_SEC + slot * SLOT_SEC));
  }
  plan.seconds = START_SEC + rounds * roundSec + TAIL_SEC;
  return plan;
}

/** The middle of the largest group of values that agree, so one bad value can't win. */
function consensus(values, tolerance) {
  let best = [];
  for (const v of values) {
    const group = values.filter((other) => Math.abs(other - v) <= tolerance);
    // On a tie the smaller value wins: echoes only ever make things seem later.
    if (group.length > best.length || (group.length === best.length && v < best[0])) best = group;
  }
  best.sort((a, b) => a - b);
  return best.length ? best[Math.floor((best.length - 1) / 2)] : null;
}

/**
 * Distance in meters to every target we could measure: Map of id -> meters.
 * hunter and targets[id] are phone reports: { own: [...], heard: [...] }.
 */
export function measureDistances(plan, hunter, targets) {
  // For each target: how late it heard the hunter, on its own clock.
  const lateness = new Map();
  for (const [id, report] of Object.entries(targets)) {
    const values = report.heard.map((time) => {
      let nearest = 0;
      plan.hunter.forEach((at, i) => {
        if (Math.abs(time - at) < Math.abs(time - plan.hunter[nearest])) nearest = i;
      });
      return hunter.own[nearest] == null ? null : time - hunter.own[nearest];
    }).filter((v) => v !== null);
    const late = consensus(values, AGREE_SEC);
    if (late !== null) lateness.set(id, late);
  }

  // So we know when each target's chirps could have reached the hunter.
  const window = (2 * FARTHEST_M) / SPEED_OF_SOUND;
  const expected = [];
  for (const [id, { own }] of Object.entries(targets)) {
    own.forEach((time, round) => {
      if (time === null) return;
      if (lateness.has(id)) expected.push({ id, from: time - lateness.get(id), until: time - lateness.get(id) + window });
      // This phone never heard the hunter, but the hunter may hear it. Go by its time slot.
      else if (hunter.own[round] != null) {
        const slot = hunter.own[round] + plan.targets[id][round] - plan.hunter[round];
        expected.push({ id, from: slot - SYNC_ERROR_SEC, until: slot + window + SYNC_ERROR_SEC });
      }
    });
  }
  const found = new Map([...lateness.keys()].map((id) => [id, { sure: [], all: [] }]));
  for (const time of hunter.heard) {
    const matches = expected.filter((e) => time >= e.from - 0.002 && time <= e.until);
    // Two people may have chirped at almost the same time. Then we can't be sure whose it is.
    const sure = new Set(matches.map((e) => e.id)).size === 1;
    for (const { id, from } of matches) {
      if (!lateness.has(id)) continue;
      const meters = Math.max(0, ((time - from) * SPEED_OF_SOUND) / 2 + OWN_SPEAKER_TO_MIC_M);
      found.get(id).all.push(meters);
      if (sure) found.get(id).sure.push(meters);
    }
  }

  const distances = new Map();
  for (const [id, { sure, all }] of found) {
    // Unsure ones count if they agree with another chirp, since the order changes every round.
    const agreed = all.filter((m) => all.filter((other) => Math.abs(other - m) <= AGREE_M / 2).length > 1);
    const meters = consensus(agreed.length ? agreed : sure, AGREE_M / 2);
    if (meters !== null) distances.set(id, meters);
  }
  return distances;
}
