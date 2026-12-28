// Phone features: sound, vibration, and keeping the screen on.

let wakeLock = null;
export async function keepScreenOn() {
  if (document.visibilityState !== 'visible' || (wakeLock && !wakeLock.released)) return;
  try {
    wakeLock = await navigator.wakeLock?.request('screen');
  } catch {
    // Not supported or low battery. The game still works.
  }
}

let audio = null;
let meetingSound = null;
let meetingBuffer = null;
/** Phones only allow sound after a tap, so call this from a tap. */
export function unlockSound() {
  audio ??= new (window.AudioContext ?? window.webkitAudioContext)();
  audio.resume();
  // Load the meeting sound early, so it can play the moment a body is reported.
  meetingSound ??= fetch('meeting.mp3')
    .then((reply) => reply.arrayBuffer())
    .then((data) => audio.decodeAudioData(data))
    .then((sound) => { meetingBuffer = sound; })
    .catch(() => { meetingSound = null; }); // try again on the next tap
}

/** One beep per second of the countdown, and a longer, higher one at the end. */
export function countdownBeep(last) {
  if (!audio) return;
  const at = audio.currentTime;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = 'triangle';
  osc.frequency.value = last ? 1320 : 660;
  gain.gain.setValueAtTime(0.5, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + (last ? 0.7 : 0.25));
  osc.connect(gain).connect(audio.destination);
  osc.start(at);
  osc.stop(at + 0.75);
}

export function meetingAlarm() {
  navigator.vibrate?.([400, 150, 400, 150, 800]);
  if (!audio) return;
  if (meetingBuffer) {
    const source = audio.createBufferSource();
    source.buffer = meetingBuffer;
    source.connect(audio.destination);
    source.start();
    return;
  }
  // The sound didn't load, so ring some bells instead.
  for (let i = 0; i < 6; i++) {
    const at = audio.currentTime + i * 0.35;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'triangle'; // rings a bit like sleigh bells
    osc.frequency.value = i % 2 ? 1320 : 1760;
    gain.gain.setValueAtTime(0.6, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.33);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + 0.34);
  }
}

/** No sound here: a noise would give the imposter away. (iPhones can't vibrate from a website.) */
export const quietBuzz = () => navigator.vibrate?.([800]);
