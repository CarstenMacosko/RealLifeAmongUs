// Lets this phone take part in chirp scans, which find out who is close by.
import { PhoneAudio } from './audio.js';

const audio = new PhoneAudio();
let changed = () => {};
export let status = 'off'; // off | starting | on | blocked | failed
export const onChange = (callback) => { changed = callback; };

/** Did this phone turn the microphone on in an earlier visit? */
export function wantedBefore() {
  try {
    return localStorage.getItem('mic') === 'on';
  } catch {
    return false;
  }
}

/** Call this from a tap. */
export async function turnOn() {
  if (status === 'starting' || status === 'on') return;
  status = 'starting';
  try {
    await audio.start();
    status = 'on';
    calibrate().catch(console.warn);
    localStorage.setItem('mic', 'on');
  } catch (err) {
    if (err.name === 'NotAllowedError') status = 'blocked';
    else if (status !== 'on') status = 'failed';
    console.warn(err);
  }
  // A phone call or another app can take the microphone away.
  audio.stream?.getAudioTracks()[0]?.addEventListener('ended', () => { status = 'failed'; changed(); });
}

/** A phone call or a locked screen can pause the sound. Any tap starts it again. */
export const wake = () => audio.context?.resume().catch(() => {});

/** This phone's delay between asking for a sound and hearing it, in seconds. */
let ownDelay = 0.1;

function learnDelay(own, chirpAt) {
  const errors = own.map((time, i) => (time === null ? null : time - chirpAt[i])).filter((e) => e !== null).sort((a, b) => a - b);
  if (errors.length) ownDelay = Math.min(0.6, Math.max(0, ownDelay + errors[errors.length >> 1]));
}

/** Chirp quietly to ourselves, to find out how long our own speaker takes. */
async function calibrate() {
  const chirpAt = [0.8, 1.2, 1.6];
  for (let i = 0; i < 2; i++) {
    const { own } = await chirpAndListen({ role: 'target', sound: 'silent', chirpAt, seconds: 2.2 }, 0);
    if (own.some((time) => time !== null)) return;
    ownDelay = 0.4; // some phones are slow: look later
  }
  ownDelay = 0.1;
}

async function chirpAndListen({ role, sound, chirpAt, seconds }, startsInSec) {
  const at = chirpAt.map((t) => t + startsInSec);
  const now = audio.now;
  const recording = audio.record(seconds + startsInSec, now);
  audio.play(role, sound, at.map((t) => t - ownDelay), now);
  const { own, heard } = await analyzeInBackground({
    recording: await recording, sampleRate: audio.sampleRate, role, sound, chirpAt: at,
  });
  learnDelay(own, at);
  // Report times on the shared clock, where the scan starts at 0.
  return { own: own.map((t) => (t === null ? null : t - startsInSec)), heard: heard.map((t) => t - startsInSec) };
}

/** Chirp and listen as told. Resolves to what we heard, or {} if that failed. */
export async function answerScan(orders, startsInMs) {
  if (!audio.ready) return {};
  try {
    return await chirpAndListen(orders, Math.max(0, startsInMs / 1000));
  } catch (err) {
    console.warn(err);
    return {};
  }
}

/** The math takes a moment, so a worker does it and the screen never freezes. */
function analyzeInBackground(job) {
  const worker = new Worker('chirp-worker.js', { type: 'module' });
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => resolve(data);
    worker.onerror = () => reject(new Error('could not analyze the recording'));
    worker.postMessage(job, [job.recording.buffer]);
  }).finally(() => worker.terminate());
}
