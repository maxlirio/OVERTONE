// Hands the microphone's samples to the page, block by block, untouched.
class Tap extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0];
    if (ch && ch[0] && ch[0].length) {
      const n = ch[0].length, out = new Float32Array(n);
      for (const c of ch) for (let i = 0; i < n; i++) out[i] += c[i] / ch.length;
      this.port.postMessage(out, [out.buffer]);
    }
    return true;
  }
}
registerProcessor('overtone-tap', Tap);
