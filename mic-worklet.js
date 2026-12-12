"use strict";

// 24 kHz mono PCM16, about 100 ms per chunk. The AudioContext rate may differ;
// resample with the previous block's last sample so chunk edges stay continuous.
const TARGET_RATE = 24000;

class MicChunks extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / TARGET_RATE;
    this.size = TARGET_RATE / 10;
    this.out = new Int16Array(this.size);
    this.fill = 0;
    this.pos = -1;
    this.carry = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch || !ch.length) return true;
    const n = ch.length;
    let pos = this.pos;
    while (pos < n - 1) {
      const i = Math.floor(pos);
      const frac = pos - i;
      const a = i < 0 ? this.carry : ch[i];
      const b = ch[i + 1];
      const v = Math.max(-1, Math.min(1, a + (b - a) * frac));
      this.out[this.fill++] = v < 0 ? v * 0x8000 : v * 0x7fff;
      if (this.fill === this.size) {
        this.port.postMessage(this.out.buffer.slice(0));
        this.fill = 0;
      }
      pos += this.ratio;
    }
    this.pos = pos - n;
    this.carry = ch[n - 1];
    return true;
  }
}

registerProcessor("mic-chunks", MicChunks);
