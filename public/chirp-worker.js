import { analyze } from './dsp.js';

self.onmessage = ({ data: { recording, sampleRate, role, sound, chirpAt } }) => {
  self.postMessage(analyze(recording, sampleRate, role, sound, chirpAt));
};
