// Effects, written in plain JS so an exported WAV matches what was heard.

// Feedback delay, one per track. Processes in place.
export class Delay {
  constructor(sr, maxSeconds = 2) {
    this.sr = sr;
    this.size = Math.ceil(sr * maxSeconds) + 1;
    this.bl = new Float32Array(this.size);
    this.br = new Float32Array(this.size);
    this.w = 0;
    this.set(0.3, 0.35, 0);
  }

  set(time, feedback, mix) {
    this.d = Math.max(1, Math.min(this.size - 1, Math.round(time * this.sr)));
    this.fb = Math.max(0, Math.min(0.95, feedback));
    this.mix = Math.max(0, Math.min(1, mix));
  }

  process(L, R, n) {
    const { bl, br, size, d, fb, mix } = this;
    let w = this.w;
    for (let j = 0; j < n; j++) {
      let r = w - d;
      if (r < 0) r += size;
      const dl = bl[r], dr = br[r];
      bl[w] = L[j] + dl * fb;
      br[w] = R[j] + dr * fb;
      L[j] += dl * mix;
      R[j] += dr * mix;
      if (++w === size) w = 0;
    }
    this.w = w;
  }
}

// Freeverb-style room: 8 damped comb filters into 4 all-pass filters per side.
const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASS = [556, 441, 341, 225];
const SPREAD = 23;

class Comb {
  constructor(n) {
    this.b = new Float32Array(n);
    this.i = 0;
    this.store = 0;
  }
}

export class Reverb {
  constructor(sr) {
    const k = sr / 44100;
    const mk = (list, extra) => list.map((n) => new Comb(Math.max(1, Math.round((n + extra) * k))));
    this.cl = mk(COMBS, 0);
    this.cr = mk(COMBS, SPREAD);
    this.al = mk(ALLPASS, 0);
    this.ar = mk(ALLPASS, SPREAD);
    this.set(0.84, 0.25);
  }

  set(room, damp) {
    this.room = room;
    this.damp = damp;
  }

  // Reads inL/inR[0..n), adds the wet signal into outL/outR[off..off+n).
  process(inL, inR, outL, outR, off, n) {
    const fb = this.room, d1 = this.damp, d2 = 1 - d1;
    for (let j = 0; j < n; j++) {
      const x = (inL[j] + inR[j]) * 0.015;
      let l = 0, r = 0;
      for (let k = 0; k < 8; k++) {
        let c = this.cl[k];
        let y = c.b[c.i];
        c.store = y * d2 + c.store * d1;
        c.b[c.i] = x + c.store * fb;
        if (++c.i === c.b.length) c.i = 0;
        l += y;
        c = this.cr[k];
        y = c.b[c.i];
        c.store = y * d2 + c.store * d1;
        c.b[c.i] = x + c.store * fb;
        if (++c.i === c.b.length) c.i = 0;
        r += y;
      }
      for (let k = 0; k < 4; k++) {
        let a = this.al[k];
        let bo = a.b[a.i];
        a.b[a.i] = l + bo * 0.5;
        if (++a.i === a.b.length) a.i = 0;
        l = bo - l;
        a = this.ar[k];
        bo = a.b[a.i];
        a.b[a.i] = r + bo * 0.5;
        if (++a.i === a.b.length) a.i = 0;
        r = bo - r;
      }
      outL[off + j] += l * 3;
      outR[off + j] += r * 3;
    }
  }
}
