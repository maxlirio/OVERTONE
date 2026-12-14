// One sounding note: a bank of sine waves (the partials), a noise layer, a
// filter, and the envelopes and wobbles that move them. Pure JS, no browser
// APIs, so the same code runs live in the AudioWorklet and offline in Node.
//
// Slow-moving values (envelopes, vibrato, filter cutoff) are worked out every
// CTRL samples and ramped linearly in between. The control clock counts the
// voice's own samples, so the output does not depend on the render block size.

import { Env } from './envelope.js';
import { SVF } from './filter.js';
import { getSample, pickZone, zonesOf } from './samples.js';

export const CTRL = 16;

// The kinds of noise. White is equal energy at every frequency; pink and brown
// lean low (-3 and -6 dB an octave); blue and violet lean high (+3 and +6).
// Crackle is separate clicks; stepped is noise held in steps (old game consoles).
export const NOISE_KINDS = ['white', 'pink', 'brown', 'blue', 'violet', 'crackle', 'stepped'];

// One sample of coloured noise from one sample of white. st: that channel's state.
function colour(kind, w, st, p, hold) {
  switch (kind) {
    case 1: // pink (Paul Kellet's filter)
      st[0] = 0.99765 * st[0] + w * 0.099046;
      st[1] = 0.963 * st[1] + w * 0.2965164;
      st[2] = 0.57 * st[2] + w * 1.0526913;
      return (st[0] + st[1] + st[2] + w * 0.1848) * 0.25;
    case 2: // brown: white noise added up, leaking a little so it cannot wander off
      st[3] = (st[3] + 0.02 * w) / 1.02;
      return st[3] * 7.5;
    case 3: { // blue: the sample-to-sample change of pink
      st[0] = 0.99765 * st[0] + w * 0.099046;
      st[1] = 0.963 * st[1] + w * 0.2965164;
      st[2] = 0.57 * st[2] + w * 1.0526913;
      const pk = (st[0] + st[1] + st[2] + w * 0.1848) * 0.25, d = pk - st[4];
      st[4] = pk;
      return d * 2.4;
    }
    case 4: { // violet: the sample-to-sample change of white
      const d = w - st[4];
      st[4] = w;
      return d * 0.7071;
    }
    case 5: { // crackle: mostly silence, now and then a click of random size
      const u = w * 0.5 + 0.5;
      if (u >= p) return 0;
      return (u / p * 2 - 1) * 4;
    }
    case 6: // stepped: a random level, held
      if (--st[6] <= 0) {
        st[5] = w;
        st[6] += hold;
      }
      return st[5];
    default:
      return w;
  }
}

// A repeatable random number in 0..1 for a whole number and a seed.
function hash01(i, seed) {
  let x = Math.imul(i ^ seed, 0x45d9f3b) | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x45d9f3b);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
export const MAX_PARTIALS = 64;
export const MAX_UNISON = 7;
const MAX_OSC = MAX_PARTIALS * MAX_UNISON;
const TAU = Math.PI * 2;

export function midiToFreq(m, a4 = 440) {
  return a4 * Math.pow(2, (m - 69) / 12);
}

export class Voice {
  constructor(sr) {
    this.sr = sr;
    this.active = false;
    const f = () => new Float64Array(MAX_OSC);
    this.s = f(); // sine state
    this.c = f(); // cosine state
    this.cw = f(); // per-sample rotation
    this.sw = f();
    this.a = f(); // current amplitude
    this.da = f(); // amplitude step per sample
    this.gl = f(); // left / right gains
    this.gr = f();
    this.base = f(); // level before envelopes
    this.ratio = f(); // frequency ratio including unison detune
    this.part = new Int16Array(MAX_OSC); // which partial an oscillator belongs to
    this.alias = new Uint8Array(MAX_OSC); // above Nyquist: muted
    this.pe = new Float64Array(MAX_PARTIALS); // per-partial envelope value
    this.pr = new Float64Array(MAX_PARTIALS); // per-partial ratio (for damping)
    this.penv = new Array(MAX_PARTIALS).fill(null);
    this.tl = new Float64Array(CTRL);
    this.tr = new Float64Array(CTRL);
    this.fL = new SVF();
    this.fR = new SVF();
    this.nF = new SVF();
    this.nF2 = new SVF(); // right channel, when the noise is spread in stereo
    this.nsA = new Float64Array(8); // generator state: left
    this.nsB = new Float64Array(8); // and right
    this.nOsc = 0;
    this.nPart = 0;
    this.started = 0;
  }

  start(patch, pitch, vel, o = {}) {
    this.pitch = pitch;
    this.vel = vel;
    this.id = o.id != null ? o.id : 0;
    this.track = o.track != null ? o.track : null;
    this.started = o.started || 0;
    this.f0 = midiToFreq(pitch, o.a4 || 440);
    this.n = 0;
    this.ctrlLeft = 0;
    this.active = true;
    this.released = false;
    this.kill = 1;
    this.killStep = 0;
    this.seed = Math.imul((o.seed != null ? o.seed : 1) | 0, 2654435761) | 0 || 0x9e3779b9 | 0;
    this.fromPitch = o.fromPitch != null ? o.fromPitch : null;
    this.turn = (o.seed != null ? o.seed : 0) | 0; // which of several takes of the same note to play
    this._setup(patch, true);
  }

  // Re-read the patch while the note is sounding, so moving a slider is heard
  // at once. Returns false when the number of sine waves changed (the next note
  // picks that up instead).
  update(patch) {
    if (!this.active) return false;
    const U = Math.max(1, Math.min(MAX_UNISON, Math.round((patch.unison && patch.unison.voices) || 1)));
    let np = 0;
    for (const p of patch.partials || []) if (p.ratio > 0 && np < MAX_PARTIALS) np++;
    if (np !== this.nPart || np * U !== this.nOsc) return false;
    this._setup(patch, false);
    return true;
  }

  _setup(patch, first) {
    const sr = this.sr, pitch = this.pitch, vel = this.vel;
    const tNow = this.n / sr;
    this.patch = patch;
    let seed = this.seed;
    const rand = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) / 4294967296;
    };
    // a replaced envelope keeps its place: same clock, same release moment
    const carry = (old, def) => {
      if (!def) return null;
      const e = new Env(def);
      if (!first && old && old.offT >= 0) e.off(old.offT);
      else if (!first && this.released) e.off(tNow);
      return e;
    };

    const velo = patch.velocity || {};
    const vAmp = 1 - (velo.amp || 0) * (1 - vel);
    const tilt = (velo.bright || 0) * (1 - vel) * 2;
    this.gain = (patch.gain != null ? patch.gain : 0.5) * vAmp;
    this.damping = patch.damping || 0;

    const uni = patch.unison || {};
    const U = Math.max(1, Math.min(MAX_UNISON, Math.round(uni.voices || 1)));
    const uDet = uni.detune || 0;
    const uSpread = uni.spread || 0;
    const uNorm = 1 / Math.sqrt(U);

    const ps = patch.partials || [];
    const tone = patch.tone != null ? patch.tone : 1; // level of all the sine waves together
    let np = 0;
    let k = 0;
    for (let i = 0; i < ps.length && np < MAX_PARTIALS; i++) {
      const p = ps[i];
      if (!(p.ratio > 0)) continue;
      this.pr[np] = p.ratio;
      this.penv[np] = carry(this.penv[np], p.env);
      const lvl = Math.max(0, p.level || 0) * (tilt ? Math.pow(p.ratio, -tilt) : 1) * uNorm * tone;
      for (let u = 0; u < U; u++) {
        const x = U > 1 ? (u / (U - 1)) * 2 - 1 : 0;
        this.ratio[k] = p.ratio * (x ? Math.pow(2, (uDet * x) / 1200) : 1);
        let pan = (p.pan || 0) + uSpread * x;
        pan = pan < -1 ? -1 : pan > 1 ? 1 : pan;
        // constant power, scaled so centre = 1 on both sides
        this.gl[k] = pan === 0 ? 1 : Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
        this.gr[k] = pan === 0 ? 1 : Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
        const r = u > 0 ? rand() : 0;
        if (first) {
          const ph = TAU * ((p.phase || 0) + r);
          this.s[k] = Math.sin(ph);
          this.c[k] = Math.cos(ph);
          this.alias[k] = 0;
        }
        this.base[k] = lvl;
        this.part[k] = np;
        k++;
      }
      np++;
    }
    this.nPart = np;
    this.nOsc = k;
    // everything centred: sum once and copy, instead of mixing two channels
    this.mono = true;
    for (let i = 0; i < k; i++) if (this.gl[i] !== this.gr[i]) this.mono = false;

    this.ampEnv = carry(this.ampEnv, patch.amp) || new Env(null);

    // pitch movement
    const pd = patch.pitch || {};
    this.pitchEnv = pd.env ? new Env(pd.env) : null;
    this.glideTime = pd.glide || 0;
    this.glide = this.glideTime > 0 && this.fromPitch != null ? this.fromPitch - pitch : 0;
    const vb = patch.vibrato || {};
    this.vibDepth = vb.depth || 0;
    this.vibRate = vb.rate || 5;
    this.vibDelay = vb.delay || 0;
    this.vibFade = vb.fade || 0;
    const tm = patch.tremolo || {};
    this.tremDepth = tm.depth || 0;
    this.tremRate = tm.rate || 4;
    this.lastMul = NaN;

    // noise layer
    const nz = patch.noise || {};
    const hadNoise = !first && this.noiseOn;
    this.noiseOn = nz.level > 0;
    if (this.noiseOn) {
      this.noiseLevel = nz.level;
      this.noiseKind = NOISE_KINDS.indexOf(nz.color) < 0 ? 0 : NOISE_KINDS.indexOf(nz.color);
      this.nRate = Math.max(0.2, nz.rate || 40); // clicks or steps a second
      this.nFollow = nz.follow || 0; // how far the filter follows the note
      this.nSweep = nz.sweep || 0; // octaves the filter starts away from its resting place
      this.nSweepTime = Math.max(0.005, nz.sweepTime || 0.3);
      this.nPulse = nz.pulse || 0; // chopped once per cycle of the note
      this.nFlutter = nz.flutter || 0; // unsteady loudness
      this.nFlutterRate = nz.flutterRate || 3;
      this.nWidth = nz.width || 0;
      this.nEnv = carry(hadNoise ? this.nEnv : null, nz.env) || new Env(null);
      const nf = nz.filter || {};
      if (!hadNoise) {
        this.nF.reset();
        this.nl = this.noiseLevel * this.nEnv.at(tNow);
        this.dnl = 0;
        this.nF2.reset();
        this.nsA.fill(0);
        this.nsB.fill(0);
        this.nseed = seed ^ 0x5bd1e995 || 1;
        this.nseed2 = seed ^ 0x2545f491 || 7;
        this.nPhase = 0;
      }
      this.nType = nf.type || 'lowpass';
      this.nQ = nf.q || 0.7;
      this.nCut = (nf.cutoff || 8000) * (this.nFollow ? Math.pow(this.f0 / 261.6256, this.nFollow) : 1);
      this.nCutNow = -1;
      this._noiseFilter(tNow, 1);
    }

    // recording layer: the recording itself, played faster or slower for the note
    const top = patch.sample || null;
    // which recording: chosen for the key and the strength when the note starts
    const sm = top && top.level > 0 ? (first ? pickZone(top, pitch, vel, this.turn) : (this.smpZone && zonesOf(top).find((z) => z.id === this.smpZone)) || pickZone(top, pitch, vel, this.turn)) : null;
    const audio = sm ? getSample(sm.id) : null;
    const hadSample = !first && this.smpOn && this.smpId === (sm && sm.id);
    this.smpOn = !!audio && (first || hadSample);
    if (this.smpOn) {
      this.smpId = sm.id;
      this.smpZone = sm.id;
      this.smpCh = audio.ch === 2 ? 2 : 1;
      this.smpOnce = !!(top.once || sm.once) && !sm.loop; // plays to its end whatever the key does
      this.smpData = audio.data;
      this.smpScale = audio.scale || 1;
      this.smpLevel = top.level * (sm.gain != null ? sm.gain : 1);
      const rootHz = 440 * Math.pow(2, ((sm.root != null ? sm.root : 60) - 69) / 12);
      this.smpRate = (this.f0 / rootHz) * Math.pow(2, (top.tune || 0) / 1200) * (audio.sr / sr);
      const n = Math.floor(audio.data.length / this.smpCh);
      const ls = Math.max(0, Math.min(n - 2, Math.round((sm.loopStart || 0) * audio.sr)));
      const le = Math.max(ls + 2, Math.min(n - 1, Math.round((sm.loopEnd || 0) * audio.sr)));
      this.smpLoop = !!sm.loop && le - ls > 8;
      this.smpLs = ls;
      this.smpLe = le;
      this.smpFade = Math.max(0, Math.min(Math.round((sm.fade || 0) * audio.sr), ls, le - ls));
      this.smpEq = !!sm.eq; // equal-power blend at the join, for material that does not line up wave for wave
      // attack: the recording is faded in over this long, which takes the bite off its start
      const atk = top.attack > 0.001 ? top.attack : 0;
      this.smpEnv = carry(hadSample ? this.smpEnv : null, atk ? { points: [{ t: 0, v: 0, c: 0 }, { t: atk, v: 1, c: -0.3 }], sustain: 1, release: top.release || 0.15 } : { points: [{ t: 0, v: 1, c: 0 }], sustain: 0, release: top.release || 0.15 });
      if (!hadSample) {
        this.smpPos = Math.max(0, Math.min(n - 2, (sm.start || 0) * audio.sr));
        this.sg = 0;
        this.dsg = 0;
        this.smpInc = this.smpRate;
      }
    }

    // filter
    const fl = patch.filter || {};
    const hadFilter = !first && this.filterOn;
    this.filterOn = !!fl.on;
    if (this.filterOn) {
      this.fEnv = carry(hadFilter ? this.fEnv : null, fl.env);
      if (!hadFilter) {
        this.fL.reset();
        this.fR.reset();
      }
      this.fBase =
        (fl.cutoff || 4000) *
        Math.pow(2, ((fl.keyTrack || 0) * (pitch - 60)) / 12 - (velo.bright || 0) * (1 - vel) * 2);
      this.fAmt = fl.envAmount || 0;
      this.fType = fl.type || 'lowpass';
      this.fQ = fl.q || 0.7;
    }

    if (first) {
      // starting values, so the first control period ramps from the right place
      this._partialEnvs(0);
      for (let i = 0; i < k; i++) this.a[i] = this.base[i] * this.pe[this.part[i]];
      this.g = this.ampEnv.at(0) * this.gain;
      this.dg = 0;
    }
  }

  noteOff() {
    if (this.released || !this.active) return;
    this.released = true;
    const t = this.n / this.sr;
    this.ampEnv.off(t);
    for (let i = 0; i < this.nPart; i++) if (this.penv[i]) this.penv[i].off(t);
    if (this.noiseOn) this.nEnv.off(t);
    if (this.filterOn && this.fEnv) this.fEnv.off(t);
    if (this.smpOn && !this.smpOnce) this.smpEnv.off(t);
  }

  // Fade out fast (voice stealing, panic) without a click.
  stop(seconds = 0.004) {
    if (!this.killStep) this.killStep = CTRL / Math.max(CTRL, seconds * this.sr);
  }

  // where the noise filter sits right now: its resting place, the sweep towards
  // it at the start of the note, and the bend of the pitch if it follows the note
  _noiseFilter(t, mul) {
    let c = this.nCut;
    if (this.nSweep) {
      const x = t / this.nSweepTime;
      if (x < 1) c *= Math.pow(2, this.nSweep * (1 - x) * (1 - x));
    }
    if (this.nFollow && mul !== 1) c *= Math.pow(mul, this.nFollow);
    c = Math.max(20, Math.min(this.sr * 0.45, c));
    if (c === this.nCutNow && this.nTypeNow === this.nType && this.nQNow === this.nQ) return;
    this.nCutNow = c;
    this.nTypeNow = this.nType;
    this.nQNow = this.nQ;
    this.nF.set(this.nType, c, this.nQ, this.sr);
    this.nF2.set(this.nType, c, this.nQ, this.sr);
  }

  _partialEnvs(t) {
    const d = this.damping;
    for (let j = 0; j < this.nPart; j++) {
      let e = this.penv[j] ? this.penv[j].at(t) : 1;
      if (d) {
        const r = this.pr[j] - 1;
        if (r > 0) e *= Math.exp(-t * d * r);
      }
      this.pe[j] = e;
    }
  }

  _control() {
    const sr = this.sr;
    const t = this.n / sr;
    const t1 = (this.n + CTRL) / sr;

    // the note is over when the sines have ended and the recording has too
    const smpLive = this.smpOn && !this.smpEnv.done(t) && (this.smpLoop || this.smpPos < this.smpData.length / this.smpCh - 1);
    if ((this.ampEnv.done(t) && !smpLive) || (this.killStep && this.kill <= 0)) {
      this.active = false;
      return;
    }

    // pitch: envelope + glide + vibrato, in semitones
    let semis = 0;
    if (this.pitchEnv) semis += this.pitchEnv.held(t);
    if (this.glide) {
      const x = t / this.glideTime;
      if (x < 1) semis += this.glide * (1 - x);
    }
    if (this.vibDepth > 0) {
      const td = t - this.vibDelay;
      if (td > 0) {
        const fade = this.vibFade > 0 ? Math.min(1, td / this.vibFade) : 1;
        semis += (this.vibDepth / 100) * fade * Math.sin(TAU * this.vibRate * td);
      }
    }
    const mul = semis === 0 ? 1 : Math.pow(2, semis / 12);
    const N = this.nOsc;
    const { s, c, cw, sw, a, da, base, ratio, part, alias, pe } = this;
    if (mul !== this.lastMul) {
      this.lastMul = mul;
      const kf = (TAU * this.f0 * mul) / sr;
      for (let i = 0; i < N; i++) {
        const w = kf * ratio[i];
        if (w >= Math.PI * 0.95) {
          alias[i] = 1;
        } else {
          alias[i] = 0;
          cw[i] = Math.cos(w);
          sw[i] = Math.sin(w);
        }
      }
    }

    this._partialEnvs(t1);
    for (let i = 0; i < N; i++) {
      // keep the rotating pair on the unit circle
      const r = (3 - (s[i] * s[i] + c[i] * c[i])) * 0.5;
      s[i] *= r;
      c[i] *= r;
      const target = alias[i] ? 0 : base[i] * pe[part[i]];
      da[i] = (target - a[i]) / CTRL;
    }

    let g1 = this.ampEnv.at(t1) * this.gain;
    if (this.tremDepth > 0) g1 *= 1 - this.tremDepth * (0.5 - 0.5 * Math.cos(TAU * this.tremRate * t1));
    if (this.killStep) {
      this.kill = Math.max(0, this.kill - this.killStep);
      g1 *= this.kill;
    }
    this.dg = (g1 - this.g) / CTRL;
    if (this.smpOn) {
      let sg1 = this.smpLevel * this.gain * this.smpEnv.at(t1);
      if (this.tremDepth > 0) sg1 *= 1 - this.tremDepth * (0.5 - 0.5 * Math.cos(TAU * this.tremRate * t1));
      if (this.killStep) sg1 *= this.kill;
      if (this.n === 0) this.sg = sg1;
      this.dsg = (sg1 - this.sg) / CTRL;
      this.smpInc = this.smpRate * mul;
    }

    if (this.noiseOn) {
      let target = this.noiseLevel * this.nEnv.at(t1);
      if (this.nFlutter > 0) {
        // a smooth random wander: a new random height every 1/rate seconds
        const x = t1 * this.nFlutterRate, i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
        target *= 1 - this.nFlutter * (hash01(i, this.seed) * (1 - u) + hash01(i + 1, this.seed) * u);
      }
      this.dnl = (target - this.nl) / CTRL;
      this.nInc = (TAU * this.f0 * mul) / sr;
      if (this.nSweep || this.nFollow) this._noiseFilter(t1, mul);
    }

    if (this.filterOn) {
      let fc = this.fBase;
      if (this.fEnv && this.fAmt) fc *= Math.pow(2, this.fAmt * this.fEnv.at(t));
      this.fL.set(this.fType, fc, this.fQ, sr);
      this.fR.set(this.fType, fc, this.fQ, sr);
    }
  }

  // Advance a silent oscillator by m samples without producing sound.
  _skip(k, m) {
    let s = this.s[k], c = this.c[k];
    const cw = this.cw[k], sw = this.sw[k];
    for (let j = 0; j < m; j++) {
      const ns = s * cw + c * sw;
      c = c * cw - s * sw;
      s = ns;
    }
    this.s[k] = s;
    this.c[k] = c;
  }

  // Adds this voice into L/R for len samples starting at off.
  render(L, R, off, len) {
    let i = off;
    const end = off + len;
    while (i < end) {
      if (this.ctrlLeft === 0) {
        this._control();
        if (!this.active) return;
        this.ctrlLeft = CTRL;
      }
      const m = Math.min(this.ctrlLeft, end - i);
      this._chunk(L, R, i, m);
      i += m;
      this.ctrlLeft -= m;
      this.n += m;
    }
  }

  _chunk(L, R, off, m) {
    const tl = this.tl, tr = this.tr;
    for (let j = 0; j < m; j++) {
      tl[j] = 0;
      tr[j] = 0;
    }
    const N = this.nOsc;
    const S = this.s, C = this.c, CW = this.cw, SW = this.sw, A = this.a, DA = this.da, GL = this.gl, GR = this.gr;
    for (let k = 0; k < N; k++) {
      let s = S[k], c = C[k], a = A[k];
      const cw = CW[k], sw = SW[k], da = DA[k], gl = GL[k], gr = GR[k];
      if (this.alias[k] || (a === 0 && da === 0)) {
        A[k] = a + da * m;
        // keep the phase moving so a partial brought up later is in step
        if (!this.alias[k]) this._skip(k, m);
        continue;
      }
      if (this.mono) {
        for (let j = 0; j < m; j++) {
          tl[j] += s * a;
          a += da;
          const ns = s * cw + c * sw;
          c = c * cw - s * sw;
          s = ns;
        }
      } else {
        for (let j = 0; j < m; j++) {
          const x = s * a;
          tl[j] += x * gl;
          tr[j] += x * gr;
          a += da;
          const ns = s * cw + c * sw;
          c = c * cw - s * sw;
          s = ns;
        }
      }
      S[k] = s;
      C[k] = c;
      A[k] = a;
    }
    if (this.mono) for (let j = 0; j < m; j++) tr[j] = tl[j];

    if (this.noiseOn) {
      let seed = this.nseed, seed2 = this.nseed2, nl = this.nl, ph = this.nPhase;
      const dnl = this.dnl, nF = this.nF, nF2 = this.nF2, kind = this.noiseKind, A = this.nsA, B = this.nsB;
      const pulse = this.nPulse, inc = this.nInc || 0, width = this.nWidth, stereo = width > 0;
      const p = kind === 5 ? this.nRate / this.sr : 0, hold = kind === 6 ? Math.max(1, this.sr / this.nRate) : 0;
      for (let j = 0; j < m; j++) {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        let g = nl;
        if (pulse > 0) {
          const c = 0.5 + 0.5 * Math.cos(ph);
          g *= 1 - pulse + pulse * c * c * 2.6667;
          ph += inc;
          if (ph > TAU) ph -= TAU;
        }
        const a = nF.process(colour(kind, (seed >>> 0) / 2147483648 - 1, A, p, hold));
        let b = a;
        if (stereo) {
          seed2 ^= seed2 << 13;
          seed2 ^= seed2 >>> 17;
          seed2 ^= seed2 << 5;
          b = a + width * (nF2.process(colour(kind, (seed2 >>> 0) / 2147483648 - 1, B, p, hold)) - a);
        }
        tl[j] += a * g;
        tr[j] += b * g;
        nl += dnl;
      }
      this.nseed = seed;
      this.nseed2 = seed2;
      this.nl = nl;
      this.nPhase = ph;
    }

    // the loudness shape of the sines and the noise
    let g = this.g;
    const dg = this.dg;
    for (let j = 0; j < m; j++) {
      tl[j] *= g;
      tr[j] *= g;
      g += dg;
    }
    this.g = g;

    if (this.smpOn) {
      const d = this.smpData, two = this.smpCh === 2, last = (two ? d.length >> 1 : d.length) - 1, inc = this.smpInc, dsg = this.dsg * this.smpScale, eq = this.smpEq;
      const loop = this.smpLoop, ls = this.smpLs, le = this.smpLe, F = this.smpFade, L0 = le - ls;
      let pos = this.smpPos, sg = this.sg * this.smpScale;
      // one sample between the stored ones (a curve through four neighbours);
      // k: 0 for the left channel (or the only one), 1 for the right
      const read = two
        ? (p, k) => {
            const i = p | 0, f = p - i;
            const x0 = d[(i > 0 ? i - 1 : 0) * 2 + k], x1 = d[i * 2 + k], x2 = d[(i < last ? i + 1 : last) * 2 + k], x3 = d[(i + 2 <= last ? i + 2 : last) * 2 + k];
            const c1 = 0.5 * (x2 - x0), c2 = x0 - 2.5 * x1 + 2 * x2 - 0.5 * x3, c3 = 0.5 * (x3 - x0) + 1.5 * (x1 - x2);
            return ((c3 * f + c2) * f + c1) * f + x1;
          }
        : (p) => {
            const i = p | 0, f = p - i;
            const x0 = d[i > 0 ? i - 1 : 0], x1 = d[i], x2 = d[i < last ? i + 1 : last], x3 = d[i + 2 <= last ? i + 2 : last];
            const c1 = 0.5 * (x2 - x0), c2 = x0 - 2.5 * x1 + 2 * x2 - 0.5 * x3, c3 = 0.5 * (x3 - x0) + 1.5 * (x1 - x2);
            return ((c3 * f + c2) * f + c1) * f + x1;
          };
      for (let j = 0; j < m; j++) {
        let vl = 0, vr = 0;
        if (loop) {
          if (pos >= le) pos -= L0;
          vl = read(pos, 0);
          vr = two ? read(pos, 1) : vl;
          // near the end of the loop, cross over into what comes before its start
          if (F > 0 && pos > le - F) {
            const u = (pos - (le - F)) / F;
            const a = eq ? Math.cos(u * 1.5707963) : 1 - u, b = eq ? Math.sin(u * 1.5707963) : u;
            const wl = read(pos - L0, 0);
            vl = vl * a + wl * b;
            vr = two ? vr * a + read(pos - L0, 1) * b : vl;
          }
        } else if (pos < last) {
          vl = read(pos, 0);
          vr = two ? read(pos, 1) : vl;
        }
        tl[j] += vl * sg;
        tr[j] += vr * sg;
        pos += inc;
        sg += dsg;
      }
      this.smpPos = pos;
      this.sg = sg / this.smpScale;
    }

    if (this.filterOn) {
      const fL = this.fL, fR = this.fR;
      for (let j = 0; j < m; j++) {
        tl[j] = fL.process(tl[j]);
        tr[j] = fR.process(tr[j]);
      }
    }

    for (let j = 0; j < m; j++) {
      L[off + j] += tl[j];
      R[off + j] += tr[j];
    }
  }
}
