// The microphone for speech recognition on the device (lib/native-speech.ts
// pcmFeed): mono 16-bit samples at the context's rate (16 kHz), a tenth of a
// second per message. Puts out silence.
class FlowplanPcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Int16Array(sampleRate / 10);
    this.filled = 0;
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i++) {
      const s = Math.max(-1, Math.min(1, channel[i]));
      this.samples[this.filled++] = s < 0 ? s * 32768 : s * 32767;
      if (this.filled === this.samples.length) {
        this.port.postMessage(this.samples.buffer, [this.samples.buffer]);
        this.samples = new Int16Array(sampleRate / 10);
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor("flowplan-pcm", FlowplanPcm);
