// Breakpoint envelope. Pure JS: runs in the AudioWorklet and in Node.
//
// def = { points: [{t, v, c}], sustain: index | -1, release: seconds }
//   t  seconds from note-on (ascending)
//   v  value at that point
//   c  curve of the segment ARRIVING at this point, -1..1 (0 = straight)
//   sustain  index of the point the envelope holds at while the key is down
//            (-1 = one-shot: it runs through every point regardless of the key)
//   release  seconds to fall from wherever it is to zero after note-off

export function shape(x, c) {
  if (!c) return x;
  return Math.pow(x, Math.pow(2, -c * 3));
}

export class Env {
  constructor(def) {
    const pts = (def && def.points) || [];
    const n = (this.n = pts.length);
    this.T = new Float64Array(n);
    this.V = new Float64Array(n);
    this.C = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.T[i] = pts[i].t;
      this.V[i] = pts[i].v;
      this.C[i] = pts[i].c || 0;
    }
    const s = def && def.sustain != null ? def.sustain : -1;
    this.sustain = s >= 0 && s < n ? s : -1;
    this.release = Math.max(0.002, (def && def.release) || 0);
    this.hint = 0;
    this.offT = -1;
    this.offV = 0;
  }

  // Value on the drawn curve at time t, ignoring the key.
  raw(t) {
    const n = this.n, T = this.T, V = this.V;
    if (n === 0) return 1;
    if (t <= T[0]) return V[0];
    if (t >= T[n - 1]) return V[n - 1];
    let i = this.hint;
    if (T[i] > t) i = 0;
    while (i < n - 2 && T[i + 1] <= t) i++;
    this.hint = i;
    const span = T[i + 1] - T[i];
    const x = span > 0 ? (t - T[i]) / span : 1;
    return V[i] + (V[i + 1] - V[i]) * shape(x, this.C[i + 1]);
  }

  // Value while the key is held (stops at the sustain point).
  held(t) {
    return this.sustain >= 0 ? this.raw(Math.min(t, this.T[this.sustain])) : this.raw(t);
  }

  off(t) {
    if (this.offT >= 0) return;
    this.offV = this.held(t);
    this.offT = t;
  }

  at(t) {
    if (this.offT < 0) return this.held(t);
    const x = (t - this.offT) / this.release;
    if (x >= 1) return 0;
    const y = 1 - x;
    return this.offV * y * y * y;
  }

  done(t) {
    if (this.offT >= 0) return t - this.offT >= this.release;
    const n = this.n;
    return this.sustain < 0 && n > 0 && t >= this.T[n - 1] && this.V[n - 1] === 0;
  }
}
