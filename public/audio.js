// The phone's speaker and microphone, for finding out who is close by.
import { makeChirp } from './dsp.js';

export class PhoneAudio {
  #chunks = [];
  #newest = 0;

  /** Call this from a tap: phones insist on it before allowing sound. */
  async start() {
    // Asks iPhones to play and record at once, even with the silent switch on.
    if (navigator.audioSession) navigator.audioSession.type = 'play-and-record';
    this.context = new (window.AudioContext ?? window.webkitAudioContext)();
    const resumed = this.context.resume();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('The microphone needs an https:// link');
    // These filters are meant for voices, and they would delete our chirps.
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    await resumed;
    await this.context.audioWorklet.addModule('recorder.js');
    const mic = this.context.createMediaStreamSource(this.stream);
    const recorder = new AudioWorkletNode(this.context, 'recorder', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
    recorder.port.onmessage = ({ data }) => {
      this.#newest = data.first + data.samples.length;
      this.#chunks.push(data);
      while (this.#newest - this.#chunks[0].first > 12 * this.sampleRate) this.#chunks.shift();
    };
    mic.connect(recorder);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.context.resume().catch(() => {});
    });
  }

  get sampleRate() {
    return this.context.sampleRate;
  }
  get ready() {
    return this.context?.state === 'running' && this.stream?.getAudioTracks()[0]?.readyState === 'live' && this.#newest > 0;
  }

  /** The time on the audio clock. Playing and recording both count from it, so lag can't shift them. */
  get now() {
    return this.context.currentTime;
  }

  play(role, band, delaysSec, now) {
    const chirp = makeChirp(role, band, this.sampleRate).re;
    const buffer = this.context.createBuffer(1, chirp.length, this.sampleRate);
    buffer.copyToChannel(Float32Array.from(chirp), 0);
    for (const delay of delaysSec) {
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.connect(this.context.destination);
      if (delay >= 0) source.start(now + delay); // too late for this one otherwise
    }
  }

  /** Record, starting at a time on the audio clock. Short gaps become silence, so one hiccup can't ruin a scan. */
  async record(seconds, now) {
    const from = Math.round(now * this.sampleRate);
    const length = Math.round(seconds * this.sampleRate);
    const deadline = performance.now() + (seconds + 1.5) * 1000;
    while (this.#newest < from + length) {
      if (performance.now() > deadline) throw new Error('the microphone stopped. Reload the page');
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    const out = new Float32Array(length);
    for (const { first, samples } of this.#chunks) {
      if (first + samples.length <= from || first >= from + length) continue;
      const at = first - from;
      if (at < 0) out.set(samples.subarray(-at), 0);
      else out.set(samples.subarray(0, Math.min(samples.length, length - at)), at);
    }
    return out;
  }
}
