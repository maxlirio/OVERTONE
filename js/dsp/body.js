// The body of an instrument: a few fixed resonances that boost the same
// frequencies whatever note is played (a violin's wooden box, a guitar's air
// cavity, the shape of a mouth). Each one is a peaking filter; they run in a
// row on a track's whole output. Pure JS: worklet and Node.

export const MAX_PEAKS = 5;

export class Body {
  constructor(sr) {
    this.sr = sr;
    this.n = 0;
    this.trim = 1;
    this.co = new Float64Array(MAX_PEAKS * 5); // b0 b1 b2 a1 a2 for each peak
    this.st = new Float64Array(MAX_PEAKS * 4); // two state values per channel
  }

  // def = { on, amount 0..1, peaks: [{ freq, gain (dB), q }] }
  set(def) {
    const peaks = def && def.on ? def.peaks || [] : [];
    const amount = def && def.amount != null ? def.amount : 1;
    let n = 0;
    let boost = 0;
    for (const p of peaks) {
      if (n >= MAX_PEAKS) break;
      const db = (p.gain || 0) * amount;
      if (Math.abs(db) < 0.05) continue;
      const f = Math.min(Math.max(p.freq || 1000, 20), this.sr * 0.45);
      const A = Math.pow(10, db / 40);
      const w = (2 * Math.PI * f) / this.sr;
      const alpha = Math.sin(w) / (2 * Math.max(p.q || 1, 0.1));
      const a0 = 1 + alpha / A;
      const o = n * 5;
      this.co[o] = (1 + alpha * A) / a0;
      this.co[o + 1] = (-2 * Math.cos(w)) / a0;
      this.co[o + 2] = (1 - alpha * A) / a0;
      this.co[o + 3] = (-2 * Math.cos(w)) / a0;
      this.co[o + 4] = (1 - alpha / A) / a0;
      if (db > boost) boost = db;
      n++;
    }
    if (n !== this.n) this.st.fill(0);
    this.n = n;
    // a strong boost makes the whole sound louder: take half of it back
    this.trim = Math.pow(10, -boost / 40);
    return n > 0;
  }

  process(L, R, m) {
    const co = this.co, st = this.st;
    for (let k = 0; k < this.n; k++) {
      const o = k * 5, s = k * 4;
      const b0 = co[o], b1 = co[o + 1], b2 = co[o + 2], a1 = co[o + 3], a2 = co[o + 4];
      let l1 = st[s], l2 = st[s + 1], r1 = st[s + 2], r2 = st[s + 3];
      for (let j = 0; j < m; j++) {
        const x = L[j];
        const y = b0 * x + l1;
        l1 = b1 * x - a1 * y + l2;
        l2 = b2 * x - a2 * y;
        L[j] = y;
        const u = R[j];
        const v = b0 * u + r1;
        r1 = b1 * u - a1 * v + r2;
        r2 = b2 * u - a2 * v;
        R[j] = v;
      }
      // a filter left ringing on almost nothing would crawl through denormals
      st[s] = Math.abs(l1) < 1e-20 ? 0 : l1;
      st[s + 1] = Math.abs(l2) < 1e-20 ? 0 : l2;
      st[s + 2] = Math.abs(r1) < 1e-20 ? 0 : r1;
      st[s + 3] = Math.abs(r2) < 1e-20 ? 0 : r2;
    }
    if (this.n && this.trim !== 1) {
      const g = this.trim;
      for (let j = 0; j < m; j++) {
        L[j] *= g;
        R[j] *= g;
      }
    }
  }
}

// How much the body boosts or cuts a frequency, in dB (for drawing the curve).
export function bodyResponse(def, f, sr = 48000) {
  if (!def || !def.peaks) return 0;
  const amount = def.amount != null ? def.amount : 1;
  let db = 0;
  for (const p of def.peaks.slice(0, MAX_PEAKS)) {
    const g = (p.gain || 0) * amount;
    if (Math.abs(g) < 0.05) continue;
    const A = Math.pow(10, g / 40);
    const w0 = (2 * Math.PI * Math.min(Math.max(p.freq, 20), sr * 0.45)) / sr;
    const alpha = Math.sin(w0) / (2 * Math.max(p.q || 1, 0.1));
    const w = (2 * Math.PI * f) / sr;
    const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
    const mag = (b0, b1, b2) => Math.hypot(b0 + b1 * c1 + b2 * c2, b1 * s1 + b2 * s2);
    const num = mag(1 + alpha * A, -2 * Math.cos(w0), 1 - alpha * A);
    const den = mag(1 + alpha / A, -2 * Math.cos(w0), 1 - alpha / A);
    db += 20 * Math.log10(num / den);
  }
  return db;
}
