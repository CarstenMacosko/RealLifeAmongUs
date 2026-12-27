// Phone features: location, sound, vibration, and keeping the screen on.

let watchId = null;
let lastFix = null;
let lastSent = 0;
export let gpsStatus = 'off'; // off | waiting | ok | denied | insecure
export const gpsAccuracy = () => lastFix?.accuracy ?? null;

/** Start sending locations. Calls send(position) now and then while GPS works. */
export function startGps(send, onChange) {
  if (watchId !== null || gpsStatus === 'denied') return;
  const set = (status) => {
    if (gpsStatus === status) return;
    gpsStatus = status;
    onChange();
  };
  // Phones only share location with https:// pages (or localhost).
  if (!window.isSecureContext || !navigator.geolocation) return set('insecure');
  set('waiting');
  watchId = navigator.geolocation.watchPosition(
    ({ coords }) => {
      lastFix = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy };
      set('ok');
      if (Date.now() - lastSent < 1000) return; // once a second is plenty
      lastSent = Date.now();
      send(lastFix);
    },
    (err) => {
      if (err.code !== err.PERMISSION_DENIED) return; // brief signal loss, keep watching
      stopGps();
      set('denied');
    },
    { enableHighAccuracy: true, maximumAge: 1000 },
  );
  // Phones may stay quiet while you stand still, so repeat the last location.
  heartbeat = setInterval(() => lastFix && send(lastFix), 10_000);
}
let heartbeat;

export function stopGps() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  clearInterval(heartbeat);
  watchId = null;
  lastFix = null;
  gpsStatus = 'off';
}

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
/** Phones only allow sound after a tap, so call this from a tap. */
export function unlockSound() {
  audio ??= new (window.AudioContext ?? window.webkitAudioContext)();
  audio.resume();
}

export function meetingAlarm() {
  navigator.vibrate?.([400, 150, 400, 150, 800]);
  if (!audio) return;
  for (let i = 0; i < 6; i++) {
    const at = audio.currentTime + i * 0.35;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'square';
    osc.frequency.value = i % 2 ? 660 : 880;
    gain.gain.setValueAtTime(0.25, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.33);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + 0.34);
  }
}

/** No sound here: a noise would give the imposter away. */
export const deathBuzz = () => navigator.vibrate?.([800]);
