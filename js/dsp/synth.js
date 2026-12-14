// The instrument rack: tracks (each with a sound), a pool of voices, a queue of
// note events with sample-exact times, per-track delay and one shared reverb.
// Pure JS. Driven by the AudioWorklet live and by render.js offline.

import { Voice } from './voice.js';
import { Delay, Reverb } from './fx.js';
import { Body } from './body.js';

const SPARE = 8;

export class Synth {
  constructor(sr, { maxVoices = 32 } = {}) {
    this.sr = sr;
    this.now = 0; // samples rendered so far
    this.master = 0.8;
    this.a4 = 440;
    this.maxVoices = maxVoices;
    this.voices = Array.from({ length: maxVoices + SPARE }, () => new Voice(sr));
    this.tracks = new Map();
    this.events = [];
    this.seq = 0;
    this.noteSeed = 1;
    this.reverb = new Reverb(sr);
    this.revTail = 0;
    this.cap = 0;
    this._alloc(128);
  }

  _alloc(n) {
    this.cap = n;
    this.tl = new Float64Array(n);
    this.tr = new Float64Array(n);
    this.rl = new Float64Array(n);
    this.rr = new Float64Array(n);
  }

  // o: { patch, gain, pan, audible, reverb }
  setTrack(id, o = {}) {
    let t = this.tracks.get(id);
    if (!t) {
      t = { id, patch: null, gain: 1, pan: 0, audible: true, reverb: 0, lastPitch: null, delay: null, body: null, bodyOn: false, tail: 0, tailLen: 0, gl: 1, gr: 1, rev: 0 };
      this.tracks.set(id, t);
    }
    const prev = t.patch;
    Object.assign(t, o);
    if (o.patch && o.patch !== prev) for (const v of this.voices) if (v.active && v.track === id) v.update(o.patch);
    t.gl = t.gain * Math.min(1, 1 - t.pan);
    t.gr = t.gain * Math.min(1, 1 + t.pan);
    const fx = (t.patch && t.patch.fx) || {};
    t.rev = Math.max(0, Math.min(1, (fx.reverb || 0) + (t.reverb || 0)));
    if (fx.delay > 0) {
      if (!t.delay) t.delay = new Delay(this.sr);
      t.delay.set(fx.delayTime || 0.3, fx.delayFeedback || 0, fx.delay);
      t.tailLen = Math.round(this.sr * 10);
    } else {
      if (t.delay) t.delay.set(fx.delayTime || 0.3, 0, 0);
      t.tailLen = 0;
    }
    const bd = t.patch && t.patch.body;
    if (bd && bd.on) {
      if (!t.body) t.body = new Body(this.sr);
      t.bodyOn = t.body.set(bd);
      // let the resonances ring out after the last note stops
      if (t.bodyOn) t.tailLen = Math.max(t.tailLen, Math.round(this.sr * 0.4));
    } else t.bodyOn = false;
    return t;
  }

  removeTrack(id) {
    for (const v of this.voices) if (v.active && v.track === id) v.stop();
    this.tracks.delete(id);
  }

  _push(e) {
    e.time = Math.max(this.now, Math.round(e.time));
    e.seq = this.seq++;
    const ev = this.events;
    let i = ev.length;
    while (i > 0 && ev[i - 1].time > e.time) i--;
    ev.splice(i, 0, e);
  }

  // when: absolute sample time (defaults to now). id pairs a noteOn with its noteOff.
  noteOn(track, pitch, vel = 0.8, when = this.now, id = null) {
    this._push({ kind: 1, track, pitch, vel, id, time: when });
  }

  noteOff(track, key, when = this.now, byId = false) {
    this._push({ kind: 0, track, key, byId, time: when });
  }

  // Release everything and drop anything still queued.
  allOff(hard = false) {
    this.events.length = 0;
    for (const v of this.voices) {
      if (!v.active) continue;
      if (hard) v.stop();
      else v.noteOff();
    }
  }

  activeVoices() {
    let n = 0;
    for (const v of this.voices) if (v.active) n++;
    return n;
  }

  _handle(e) {
    const t = this.tracks.get(e.track);
    if (!t) return;
    if (e.kind === 0) {
      for (const v of this.voices) {
        if (!v.active || v.released || v.track !== e.track) continue;
        if (e.byId ? v.id === e.key : v.pitch === e.key) v.noteOff();
      }
      return;
    }
    if (!t.patch) return;
    let free = null;
    let live = 0;
    let oldest = null;
    for (const v of this.voices) {
      if (!v.active) {
        if (!free) free = v;
        continue;
      }
      if (v.killStep) continue;
      live++;
      if (!oldest || (v.released && !oldest.released) || (v.released === oldest.released && v.started < oldest.started)) oldest = v;
    }
    if (live >= this.maxVoices && oldest) oldest.stop();
    if (!free) {
      // every spare is still fading: take the one that started first
      free = this.voices[0];
      for (const v of this.voices) if (v.started < free.started) free = v;
    }
    free.start(t.patch, e.pitch, e.vel, {
      id: e.id,
      track: e.track,
      seed: this.noteSeed++,
      a4: this.a4,
      fromPitch: t.lastPitch,
      started: this.now + 1,
    });
    t.lastPitch = e.pitch;
  }

  // Fills L and R (overwrites) with n samples.
  process(L, R, n) {
    L.fill(0, 0, n);
    R.fill(0, 0, n);
    let pos = 0;
    const ev = this.events;
    while (pos < n) {
      while (ev.length && ev[0].time <= this.now) this._handle(ev.shift());
      let m = n - pos;
      if (m > this.cap) m = this.cap;
      if (ev.length) {
        const d = ev[0].time - this.now;
        if (d < m) m = d;
      }
      this._render(L, R, pos, m);
      pos += m;
      this.now += m;
    }
  }

  _render(L, R, off, m) {
    const { tl, tr, rl, rr } = this;
    rl.fill(0, 0, m);
    rr.fill(0, 0, m);
    let fed = false;
    for (const t of this.tracks.values()) {
      tl.fill(0, 0, m);
      tr.fill(0, 0, m);
      let any = false;
      for (const v of this.voices) {
        if (v.active && v.track === t.id) {
          v.render(tl, tr, 0, m);
          any = true;
        }
      }
      if (any) t.tail = t.tailLen;
      else if (t.tail <= 0) continue;
      else t.tail -= m;
      if (t.bodyOn) t.body.process(tl, tr, m);
      if (t.delay) t.delay.process(tl, tr, m);
      if (!t.audible) continue;
      const gl = t.gl, gr = t.gr;
      for (let j = 0; j < m; j++) {
        L[off + j] += tl[j] * gl;
        R[off + j] += tr[j] * gr;
      }
      if (t.rev > 0) {
        const a = gl * t.rev, b = gr * t.rev;
        for (let j = 0; j < m; j++) {
          rl[j] += tl[j] * a;
          rr[j] += tr[j] * b;
        }
        fed = true;
      }
    }
    if (fed) this.revTail = Math.round(this.sr * 8);
    if (this.revTail > 0) {
      this.reverb.process(rl, rr, L, R, off, m);
      this.revTail -= m;
    }
    const g = this.master;
    for (let j = off; j < off + m; j++) {
      L[j] = clip(L[j] * g);
      R[j] = clip(R[j] * g);
    }
  }
}

// Clean below 0.8, then eases into the ceiling instead of cracking.
function clip(x) {
  if (x > 0.8) return 0.8 + 0.2 * Math.tanh((x - 0.8) / 0.2);
  if (x < -0.8) return -0.8 - 0.2 * Math.tanh((-x - 0.8) / 0.2);
  return x;
}
