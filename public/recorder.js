// Runs on the audio thread and hands the raw microphone samples to the page.
class Recorder extends AudioWorkletProcessor {
  chunk = new Float32Array(2048);
  used = 0;
  process([input]) {
    const samples = input[0];
    // If the microphone hiccups, start a new chunk so its times stay right.
    if (this.used > 0 && (!samples || currentFrame !== this.first + this.used)) this.send();
    if (!samples) return true;
    if (this.used === 0) this.first = currentFrame;
    this.chunk.set(samples, this.used);
    this.used += samples.length;
    if (this.used === this.chunk.length) this.send();
    return true;
  }
  send() {
    this.port.postMessage({ first: this.first, samples: this.chunk.slice(0, this.used) });
    this.used = 0;
  }
}
registerProcessor('recorder', Recorder);
