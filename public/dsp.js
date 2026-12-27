// The math for chirps: making them, and finding them in a recording.
// This runs on the phones. src/ranging.js turns the times into distances.

export const BANDS = {
  silent: [18000, 20500], // most adults can't hear this
  quiet: [16000, 19000], // easier for phones, some people hear it
};
export const CHIRP_SEC = 0.05;
const MIN_PEAK = 8; // times louder than the background to count as heard
const ECHO_LOOKBACK_SEC = 0.012; // the direct sound can be weaker than an echo just after it
const ECHO_FRACTION = 0.35;
const OWN_CHIRP_GUARD_SEC = 0.1; // ignore this much around our own, much louder, chirps
const OWN_EARLY_SEC = 0.1; // our own chirps may come this much sooner than planned
const OWN_LATE_SEC = 0.35; // or this much later
const SPACING_SEC = 0.03; // sounds closer together than this count as one

/** The hunter's chirp sweeps up and everyone else's sweeps down, to tell them apart. */
export function makeChirp(role, band, sampleRate) {
  const [low, high] = BANDS[band];
  const [from, to] = role === 'hunter' ? [low, high] : [high, low];
  const length = Math.round(CHIRP_SEC * sampleRate);
  const re = new Float64Array(length);
  const im = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const phase = 2 * Math.PI * (from * t + ((to - from) * t * t) / (2 * CHIRP_SEC));
    const fade = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (length - 1)); // no clicks
    re[i] = fade * Math.cos(phase); // this part is what the speaker plays
    im[i] = fade * Math.sin(phase);
  }
  return { re, im };
}

/** In-place FFT. The length must be a power of two. */
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((-2 * Math.PI * i) / n);
    sin[i] = Math.sin((-2 * Math.PI * i) / n);
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const a = start + k;
        const b = a + half;
        const c = cos[k * step];
        const s = sin[k * step];
        const xr = re[b] * c - im[b] * s;
        const xi = re[b] * s + im[b] * c;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
}

/** How strongly the recording matches the chirp, for every starting sample. */
export function matchStrength(recording, chirp) {
  let n = 1;
  while (n < recording.length + chirp.re.length) n *= 2;
  const xr = new Float64Array(n);
  const xi = new Float64Array(n);
  const cr = new Float64Array(n);
  const ci = new Float64Array(n);
  xr.set(recording);
  cr.set(chirp.re);
  ci.set(chirp.im);
  fft(xr, xi);
  fft(cr, ci);
  // Correlate: multiply by the conjugate, then invert (by conjugating again).
  for (let i = 0; i < n; i++) {
    const r = xr[i] * cr[i] + xi[i] * ci[i];
    const m = xi[i] * cr[i] - xr[i] * ci[i];
    xr[i] = r;
    xi[i] = -m;
  }
  fft(xr, xi);
  const out = new Float64Array(Math.max(0, recording.length - chirp.re.length));
  for (let i = 0; i < out.length; i++) out[i] = Math.hypot(xr[i], xi[i]) / n;
  return out;
}

function median(values) {
  const sorted = Float64Array.from(values).sort();
  if (!sorted.length) return NaN;
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const loudest = (strength, from, to) => {
  let best = -1;
  for (let i = Math.max(0, from); i < Math.min(strength.length, to); i++) {
    if (best < 0 || strength[i] > strength[best]) best = i;
  }
  return best;
};

/**
 * What one phone learns from its recording. All times are seconds into it.
 * own: when it heard each of its own chirps (null if it didn't).
 * heard: when it heard the other kind of chirp, loudest first.
 */
export function analyze(recording, sampleRate, role, band, chirpAt) {
  const level = (strength) => (median(strength.filter((_, i) => i % 7 === 0)) || 1e-12) * MIN_PEAK;
  const samples = (sec) => Math.round(sec * sampleRate);
  const seconds = (i) => Math.round((i / sampleRate) * 1e6) / 1e6;

  const mine = matchStrength(recording, makeChirp(role, band, sampleRate));
  const mineLevel = level(mine);
  const own = chirpAt.map((at) => {
    const peak = loudest(mine, samples(at - OWN_EARLY_SEC), samples(at + OWN_LATE_SEC));
    return peak >= 0 && mine[peak] >= mineLevel ? peak : null;
  });

  const theirs = matchStrength(recording, makeChirp(role === 'hunter' ? 'target' : 'hunter', band, sampleRate));
  const theirLevel = level(theirs);
  const clear = (i, sec) => theirs.fill(0, Math.max(0, i - samples(sec)), Math.max(0, i + samples(sec)));
  for (const i of own) if (i !== null) clear(i, OWN_CHIRP_GUARD_SEC);
  const heard = [];
  while (heard.length < 60) {
    const peak = loudest(theirs, 0, theirs.length);
    if (peak < 0 || theirs[peak] < theirLevel) break;
    // Echoes arrive after the direct sound, so take the first clear bump.
    const enough = Math.max(theirs[peak] * ECHO_FRACTION, theirLevel);
    let first = peak;
    for (let i = Math.max(1, peak - samples(ECHO_LOOKBACK_SEC)); i < peak; i++) {
      if (theirs[i] >= enough && theirs[i] >= theirs[i - 1] && theirs[i] > theirs[i + 1]) {
        first = i;
        break;
      }
    }
    heard.push(seconds(first));
    clear(peak, SPACING_SEC);
  }
  return { own: own.map((i) => (i === null ? null : seconds(i))), heard };
}
