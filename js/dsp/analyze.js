// Rebuild a sound from a recording of one note.
//
// The recording is taken apart into what the designer can edit: a list of sine
// waves (frequency as a multiple of the note, strength, and how each one fades
// over time), an overall loudness curve, and whatever is left over as noise.
//
// Method (sinusoidal modelling, "sines + noise"):
//   1. find the note's pitch (YIN autocorrelation, several frames)
//   2. decide whether the overtones sit on multiples of it (strings, winds,
//      voices) or anywhere (bells, bars, drums)
//   3. follow each overtone: multiply the recording by a spinning reference at
//      the overtone's frequency and average over two periods of the note. The
//      average rejects the neighbouring overtones and leaves this one's
//      loudness and phase over time. The drift of the phase corrects the
//      frequency, so tuning comes out far finer than an FFT bin.
//   4. subtract every overtone found: the remainder is the noise layer
//   5. reduce each loudness track to a few editable curve points
//
// Pure JS, no browser APIs: runs in the page and in Node (tests).

import { Env, shape } from './envelope.js';
import { renderNote } from './render.js';
import { defaultPatch, normalizePatch, MAX_PARTIALS } from '../model/sound.js';

const MAX_SEC = 12;
const HOP_SEC = 0.002;
const TAU = Math.PI * 2;

const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
const freqToMidi = (f) => 69 + 12 * Math.log2(f / 440);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function median(a) {
  if (!a.length) return 0;
  const s = Array.from(a).sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// ---- 0. tidy the recording ----------------------------------------------------

function trim(input, sr) {
  const n = input.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += input[i];
  mean /= n || 1;
  const fr = Math.max(8, Math.round(sr * 0.005));
  const frames = Math.floor(n / fr);
  if (frames < 6) return null;
  const e = new Float64Array(frames);
  let peak = 0;
  for (let f = 0; f < frames; f++) {
    let s = 0;
    for (let j = f * fr; j < (f + 1) * fr; j++) s += (input[j] - mean) * (input[j] - mean);
    e[f] = Math.sqrt(s / fr);
    if (e[f] > peak) peak = e[f];
  }
  if (!(peak > 1e-5)) return null;
  let a = 0;
  while (a < frames && e[a] < peak * 0.03) a++;
  let b = frames - 1;
  while (b > a && e[b] < peak * 0.003) b--;
  const start = Math.max(0, (a - 1) * fr);
  let end = Math.min(n, (b + 2) * fr);
  let cut = false;
  if (end - start > MAX_SEC * sr) {
    end = start + Math.round(MAX_SEC * sr);
    cut = true;
  }
  if (end - start < sr * 0.03) return null;
  const x = new Float32Array(end - start);
  for (let i = 0; i < x.length; i++) x[i] = input[start + i] - mean;
  if (cut) {
    const f = Math.round(sr * 0.02);
    for (let i = 0; i < f; i++) x[x.length - 1 - i] *= i / f;
  }
  return { x, start: start / sr, cut };
}

// Loudness of the whole recording over time (20 ms windows, one value per hop).
function broadband(x, sr, H) {
  const W = Math.round(sr * 0.02);
  const M = Math.floor(x.length / H) + 1;
  const pre = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) pre[i + 1] = pre[i] + x[i] * x[i];
  const out = new Float32Array(M);
  for (let m = 0; m < M; m++) {
    const c = Math.min(x.length, m * H);
    const a = Math.max(0, c - (W >> 1)), b = Math.min(x.length, c + (W >> 1));
    out[m] = b > a ? Math.sqrt((pre[b] - pre[a]) / (b - a)) : 0;
  }
  return out;
}

// ---- 1. pitch ---------------------------------------------------------------

// YIN: the lag at which the wave best matches a shifted copy of itself.
function yin(x, start, W, tauMax, sr, tauMin = 10) {
  const d = new Float64Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let s = 0;
    for (let j = start, e = start + W; j < e; j++) {
      const v = x[j] - x[j + tau];
      s += v * v;
    }
    d[tau] = s;
  }
  const c = new Float64Array(tauMax + 1);
  c[0] = 1;
  let run = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    run += d[tau];
    c[tau] = run > 0 ? (d[tau] * tau) / run : 1;
  }
  let best = -1;
  for (let tau = tauMin; tau < tauMax; tau++) {
    if (c[tau] < 0.15) {
      while (tau + 1 < tauMax && c[tau + 1] < c[tau]) tau++;
      best = tau;
      break;
    }
  }
  if (best < 0) {
    best = tauMin;
    for (let tau = tauMin; tau < tauMax; tau++) if (c[tau] < c[best]) best = tau;
  }
  let t = best;
  if (best > 1 && best < tauMax) {
    const a = c[best - 1], b = c[best], g = c[best + 1];
    const den = a - 2 * b + g;
    if (den > 0) t = best + (0.5 * (a - g)) / den;
  }
  return { f: sr / t, clarity: 1 - c[best] };
}

function yinAt(x, sr, centre, W = 2048) {
  const N = x.length;
  W = Math.min(W, Math.floor(N / 3));
  const tauMax = Math.min(Math.floor(sr / 27), N - W - 2);
  if (W < 64 || tauMax < 24) return null;
  const start = clamp(Math.round(centre - W / 2), 0, N - W - tauMax - 1);
  let e = 0;
  for (let j = start; j < start + W; j++) e += x[j] * x[j];
  return { ...yin(x, start, W, tauMax, sr), rms: Math.sqrt(e / W), t: (start + W / 2) / sr };
}

// Pitch over the course of the sound: [{ t, f }] where it could be heard clearly.
function pitchTrack(x, sr, times, W) {
  const frames = [];
  let loud = 0;
  for (const t of times) {
    const r = yinAt(x, sr, t * sr, W);
    if (!r) continue;
    frames.push(r);
    if (r.rms > loud) loud = r.rms;
  }
  return frames.filter((r) => r.clarity > 0.8 && r.rms > loud * 0.05 && r.f > 25 && r.f < 4500);
}

// Pitch cycle by cycle, for sounds whose pitch slides too fast for anything
// slower: smooth away everything above `top` Hz, then time the upward zero
// crossings. Good for drums, whose thump is close to a single sine.
function crossings(x, sr, top) {
  const L = Math.max(2, Math.round(sr / top / 2));
  const N = x.length;
  let y = Float64Array.from(x);
  for (let pass = 0; pass < 2; pass++) {
    const pre = new Float64Array(N + 1);
    for (let i = 0; i < N; i++) pre[i + 1] = pre[i] + y[i];
    const z = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, i - (L >> 1)), b = Math.min(N, a + L);
      z[i] = (pre[b] - pre[a]) / L;
    }
    y = z;
  }
  let peak = 0;
  for (let i = 0; i < N; i++) if (Math.abs(y[i]) > peak) peak = Math.abs(y[i]);
  const at = [];
  let armed = false;
  for (let i = 1; i < N; i++) {
    if (y[i] < -peak * 0.02) armed = true; // must really go negative first: ignores ripple
    if (armed && y[i - 1] < 0 && y[i] >= 0) {
      at.push(i - 1 + -y[i - 1] / (y[i] - y[i - 1]));
      armed = false;
    }
  }
  const out = [];
  for (let i = 1; i < at.length; i++) out.push({ t: (at[i] + at[i - 1]) / 2 / sr, f: sr / (at[i] - at[i - 1]) });
  for (let i = 1; i + 1 < out.length; i++) out[i].m = median([out[i - 1].f, out[i].f, out[i + 1].f]);
  for (const o of out) if (o.m) o.f = o.m;
  return out;
}

// ---- 2. spectrum ------------------------------------------------------------

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -TAU / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

// The loudest each frequency ever gets, so an overtone that only rings for a
// moment still shows. Blackman-Harris window: its side lobes are 92 dB down, so
// every bump in the result is a real component and not a shadow of a loud one.
function maxSpectrum(x, sr, N) {
  const w = new Float64Array(N);
  let sum = 0;
  for (let i = 0; i < N; i++) {
    const p = (TAU * i) / N;
    w[i] = 0.35875 - 0.48829 * Math.cos(p) + 0.14128 * Math.cos(2 * p) - 0.01168 * Math.cos(3 * p);
    sum += w[i];
  }
  const half = N >> 1;
  const mag = new Float64Array(half);
  const avg = new Float64Array(half);
  const re = new Float64Array(N), im = new Float64Array(N);
  let hop = N >> 2;
  const span = x.length + N;
  if (span / hop > 160) hop = Math.ceil(span / 160);
  let count = 0;
  for (let s = -(N >> 1); s < x.length; s += hop) {
    for (let i = 0; i < N; i++) {
      const j = s + i;
      re[i] = j >= 0 && j < x.length ? x[j] * w[i] : 0;
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < half; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      if (p > mag[k]) mag[k] = p;
      avg[k] += p;
    }
    count++;
  }
  for (let k = 0; k < half; k++) {
    mag[k] = (Math.sqrt(mag[k]) * 2) / sum;
    avg[k] = (Math.sqrt(avg[k] / count) * 2) / sum;
  }
  return { mag, avg, binHz: sr / N };
}

// Bumps in the spectrum that stand clear of their surroundings.
function findPeaks(sp, floorDb = -62) {
  const { mag, binHz } = sp;
  let top = 0;
  for (let k = 0; k < mag.length; k++) if (mag[k] > top) top = mag[k];
  const floor = top * Math.pow(10, floorDb / 20);
  const out = [];
  for (let k = 3; k < mag.length - 3; k++) {
    const v = mag[k];
    if (v < floor || v < mag[k - 1] || v <= mag[k + 1] || v < mag[k - 2] || v < mag[k + 2]) continue;
    // surroundings: a third of an octave either side, skipping the bump itself
    const lo = Math.max(1, Math.floor(k / 1.26)), hi = Math.min(mag.length - 1, Math.ceil(k * 1.26));
    const near = [];
    for (let j = lo; j <= hi; j++) if (Math.abs(j - k) > 6) near.push(mag[j]);
    if (near.length < 4) for (let j = Math.max(1, k - 40); j <= Math.min(mag.length - 1, k + 40); j++) if (Math.abs(j - k) > 6) near.push(mag[j]);
    const base = near.length ? median(near) : 0;
    const a = Math.log(mag[k - 1] + 1e-30), b = Math.log(v + 1e-30), c = Math.log(mag[k + 1] + 1e-30);
    const den = a - 2 * b + c;
    const off = den < 0 ? (0.5 * (a - c)) / den : 0;
    out.push({ f: (k + off) * binHz, amp: v, clear: base > 0 ? v / base : 1e6 });
  }
  return out.sort((p, q) => q.amp - p.amp);
}

// ---- 5. curves --------------------------------------------------------------

// Reduce a measured track (ts, vs) to at most maxPts editable points. Works on
// the square root of the values so quiet tails count for as much as the ear
// gives them. Each segment also gets the bend that fits it best, so a natural
// (exponential) fade needs two points and not ten.
export function fitCurve(ts, vs, { maxPts = 8, tol = 0.03, warp = true } = {}) {
  const n = ts.length;
  if (n === 0) return [{ t: 0, v: 1, c: 0 }];
  if (n === 1) return [{ t: ts[0], v: vs[0], c: 0 }];
  const w = new Float64Array(n);
  const wf = (v) => (warp ? Math.sqrt(Math.max(0, v) + 0.05) : v);
  for (let i = 0; i < n; i++) w[i] = wf(vs[i]);
  const CURVES = [0, -0.2, 0.2, -0.4, 0.4, -0.6, 0.6, -0.8, 0.8];
  const seg = (a, b) => {
    const span = ts[b] - ts[a];
    const dv = vs[b] - vs[a];
    let best = { c: 0, sse: Infinity, err: 0 };
    let split = -1; // where a straight line is furthest out: the corner to add next
    const tryCurves = b - a >= 4 && Math.abs(dv) > 0.04 ? CURVES : [0];
    for (const c of tryCurves) {
      let sse = 0, worst = -1, err = 0;
      for (let i = a + 1; i < b; i++) {
        const x = span > 0 ? (ts[i] - ts[a]) / span : 1;
        const e = Math.abs(wf(vs[a] + dv * shape(x, c)) - w[i]);
        sse += e * e;
        if (e > err) {
          err = e;
          worst = i;
        }
      }
      if (c === 0) split = worst;
      if (sse < best.sse) best = { c, sse, err };
    }
    return { a, b, ...best, worst: split };
  };
  let segs = [seg(0, n - 1)];
  while (segs.length + 1 < maxPts) {
    let k = -1;
    for (let i = 0; i < segs.length; i++) if (segs[i].worst >= 0 && segs[i].err > tol && (k < 0 || segs[i].err > segs[k].err)) k = i;
    if (k < 0) break;
    const s = segs[k];
    segs.splice(k, 1, seg(s.a, s.worst), seg(s.worst, s.b));
  }
  const pts = [{ t: ts[0], v: vs[0], c: 0 }];
  for (const s of segs) pts.push({ t: ts[s.b], v: vs[s.b], c: s.c });
  return pts;
}

// ---- the analysis -----------------------------------------------------------

// input: mono Float32Array. opts: { count, pitch (MIDI note, to overrule the
// detected one), kind: 'auto' | 'ring' | 'hold', tuning: 'auto' | 'multiples' | 'free' }
// Returns { patch, info }.
export function analyze(input, sr, opts = {}) {
  const want = clamp(Math.round(opts.count || 48), 1, MAX_PARTIALS);
  const tr = trim(input, sr);
  if (!tr) throw new Error('That recording is silent or too short to measure.');
  const x = tr.x;
  const N = x.length;
  const dur = N / sr;
  const H = Math.max(1, Math.round(sr * HOP_SEC));
  const M = Math.floor(N / H) + 1;
  const tOf = (m) => (m * H) / sr;

  // does it ring out by itself, or hold steady until it is stopped?
  const bb = broadband(x, sr, H);
  let bbPeak = 0;
  for (let m = 0; m < M; m++) if (bb[m] > bbPeak) bbPeak = bb[m];
  const at = (frac) => bb[clamp(Math.round(frac * (M - 1)), 0, M - 1)];
  const steady = dur > 0.3 && at(0.7) > 0.3 * bbPeak && at(0.7) / Math.max(at(0.3), 1e-9) > 0.85 && at(0.5) / Math.max(at(0.2), 1e-9) > 0.85;
  const hold = opts.kind === 'hold' ? true : opts.kind === 'ring' ? false : steady;

  // 1. pitch
  const coarse = pitchTrack(x, sr, Array.from({ length: 24 }, (_, i) => dur * (0.02 + 0.9 * Math.pow(i / 23, 1.6))));
  let f0 = coarse.length >= 3 ? median(coarse.slice(Math.floor(coarse.length / 3)).map((r) => r.f)) : 0;
  let heard = f0 > 0;
  let sweep = null;
  let sweepF = 0;
  if (heard) {
    const fs = coarse.map((r) => r.f).filter((f) => f > f0 * 0.45 && f < f0 * 6.5);
    const span = Math.max(...fs) / Math.min(...fs);
    if (!hold && span > 1.122 && span < 14) {
      // the pitch slides (a drum's thump): follow it closely where it moves fastest
      const dense = crossings(x, sr, Math.max(...fs) * 1.6).filter((r) => r.f > f0 * 0.45 && r.f < f0 * 6.5);
      // a real slide moves smoothly and ends somewhere else than it began;
      // a bell or a noisy sound makes the pitch reading jump about instead
      let smooth = 0;
      for (let i = 1; i < dense.length; i++) if (Math.abs(Math.log2(dense[i].f / dense[i - 1].f)) < 0.2) smooth++;
      const third = Math.max(1, Math.floor(dense.length / 3));
      const from = median(dense.slice(0, third).map((r) => r.f)), to = median(dense.slice(-third).map((r) => r.f));
      let jump = 0;
      for (let i = 1; i < dense.length; i++) jump = Math.max(jump, Math.abs(Math.log2(dense[i].f / dense[i - 1].f)));
      const total = Math.abs(Math.log2(from / to));
      if (dense.length >= 8 && smooth / (dense.length - 1) > 0.85 && total > 0.16 && jump < total * 0.4) {
        f0 = median(dense.slice(Math.floor(dense.length * 0.6)).map((r) => r.f));
        sweep = dense;
        sweepF = f0;
      }
    }
  }
  if (opts.pitch != null) {
    f0 = midiToFreq(opts.pitch);
    heard = true;
  }

  // 2. spectrum, and whether the overtones sit on multiples of the note
  let fftN = 8192;
  while (fftN < sr * 0.17) fftN <<= 1;
  if (heard && f0 < 70) fftN <<= 1;
  if (heard && f0 < 36) fftN <<= 1;
  const sp = maxSpectrum(x, sr, fftN);
  const peaks = findPeaks(sp).filter((p) => p.clear > 3.5 && p.f > 20 && p.f < sr * 0.45);
  let onMultiples = false;
  let inTuneShare = -1;
  if (heard) {
    let inTune = 0, all = 0;
    for (const p of peaks.slice(0, 24)) {
      const r = p.f / f0;
      if (r > 8.5) continue;
      const hN = Math.round(r);
      const w = p.amp * p.amp;
      all += w;
      if (hN >= 1 && Math.abs(r / hN - 1) < 0.02 + 0.0005 * hN * hN) inTune += w;
    }
    inTuneShare = all > 0 ? inTune / all : 0;
    onMultiples = all > 0 && inTune / all >= 0.9;
    if (sweep) onMultiples = true;
  }
  if (opts.tuning === 'multiples' && heard) onMultiples = true;
  if (opts.tuning === 'free') onMultiples = false;
  if (!onMultiples) sweep = null;

  if (!heard) {
    // no clear pitch: call the lowest strong component the note
    const strong = peaks.filter((p) => p.amp >= (peaks[0] ? peaks[0].amp * 0.25 : 0)).sort((a, b) => a.f - b.f);
    f0 = strong.length ? strong[0].f : 220;
  } else if (!onMultiples && opts.pitch == null) {
    // a bell's note: snap to the nearest real component if one is close
    const near = peaks.filter((p) => Math.abs(p.f / f0 - 1) < 0.03).sort((a, b) => b.amp - a.amp)[0];
    const strong = peaks.filter((p) => p.amp >= (peaks[0] ? peaks[0].amp * 0.25 : 0)).sort((a, b) => a.f - b.f);
    if (near) f0 = near.f;
    else if (strong.length) f0 = strong[0].f; // the pitch reading matched nothing real: use the lowest strong component
  }

  // ---- 3. follow each overtone ------------------------------------------------
  // phase of the note itself at every sample (bent when the pitch slides or wobbles)
  let ref = null;
  let fRef = f0;
  const makeRef = (ratioAt) => {
    ref = new Float64Array(N);
    fRef = f0;
    let ph = 0;
    const w0 = (TAU * f0) / sr;
    for (let n = 0; n < N; n++) {
      ref[n] = ph;
      ph += w0 * ratioAt(n);
    }
  };
  let glide = null; // [{t, semis}] for the pitch curve
  if (sweep) {
    const pts = sweep.map((r) => ({ t: r.t, r: r.f / sweepF }));
    for (let i = 1; i < pts.length - 1; i++) pts[i].m = median([pts[i - 1].r, pts[i].r, pts[i + 1].r]);
    for (const p of pts) if (p.m) p.r = p.m;
    const rAt = (t) => {
      if (t <= pts[0].t) return pts[0].r;
      const last = pts[pts.length - 1];
      if (t >= last.t) return last.r;
      let i = 0;
      while (pts[i + 1].t < t) i++;
      const u = (t - pts[i].t) / (pts[i + 1].t - pts[i].t || 1);
      return pts[i].r + (pts[i + 1].r - pts[i].r) * u;
    };
    makeRef((n) => rAt(n / sr));
    glide = pts.map((p) => ({ t: p.t, semis: 12 * Math.log2(p.r) }));
  }

  const lenFor = (gapHz) => {
    const period = sr / gapHz;
    return Math.max(2, Math.round(period * Math.max(1, Math.ceil((0.004 * sr) / period))));
  };
  // working space for the averaging filter (the longest it can need)
  // averaging passes: two reject exact multiples completely; overtones that
  // sit anywhere need four to keep each other out
  const K = onMultiples ? 2 : 4;
  const Lcap = onMultiples ? lenFor(f0) + 64 : lenFor(15);
  const Ar = new Float64Array(N + K * Lcap + 2), Ai = new Float64Array(N + K * Lcap + 2);
  const Pr = new Float64Array(N + K * Lcap + 3), Pi = new Float64Array(N + K * Lcap + 3);
  const YR = new Float64Array(N), YI = new Float64Array(N);

  // Leaves the overtone at frequency f in YR/YI as a slowly turning arrow whose
  // length is half the overtone's loudness.
  const demod = (f, L) => {
    const w = (TAU * f) / sr;
    const k = f / fRef;
    const off = (K * (L - 1)) >> 1;
    let len = N + K * L;
    Ar.fill(0, 0, len);
    Ai.fill(0, 0, len);
    let c = 1, s = 0;
    for (let n = 0; n < N; n++) {
      if (ref) {
        const th = k * ref[n];
        c = Math.cos(th);
        s = Math.sin(th);
      } else if ((n & 255) === 0) {
        c = Math.cos(w * n);
        s = Math.sin(w * n);
      }
      Ar[off + n] = x[n] * c;
      Ai[off + n] = -x[n] * s;
      if (!ref) {
        const nc = c * cw - s * sw;
        s = s * cw + c * sw;
        c = nc;
      }
    }
    for (let pass = 0; pass < K; pass++) {
      let ar = 0, ai = 0;
      Pr[0] = 0;
      Pi[0] = 0;
      for (let q = 0; q < len; q++) {
        ar += Ar[q];
        ai += Ai[q];
        Pr[q + 1] = ar;
        Pi[q + 1] = ai;
      }
      len -= L;
      for (let q = 0; q <= len; q++) {
        Ar[q] = (Pr[q + L] - Pr[q]) / L;
        Ai[q] = (Pi[q + L] - Pi[q]) / L;
      }
    }
    for (let n = 0; n < N; n++) {
      YR[n] = Ar[n];
      YI[n] = Ai[n];
    }
  };
  // A fast attack is over before the two-period average can follow it, and
  // while the average is still filling up it cannot tell neighbouring overtones
  // apart. So through a fast attack each overtone is taken to keep the strength
  // it has just afterwards, shaped by the loudness of the whole recording
  // (measured over one period, which is as fine as a pitched sound allows).
  const lowest = Math.max(30, Math.min(f0, ...peaks.slice(0, 8).map((p) => p.f)));
  const gWin = Math.max(8, Math.round(onMultiples ? sr / f0 : Math.max(sr / lowest, sr * 0.004)));
  const G = new Float32Array(N);
  let gMax = 0;
  {
    const pre = new Float64Array(N + 1);
    for (let i = 0; i < N; i++) pre[i + 1] = pre[i] + x[i] * x[i];
    const hw = gWin >> 1;
    for (let n = 0; n < N; n++) {
      const a = Math.max(0, n - hw), b = Math.min(N, n - hw + gWin);
      G[n] = Math.sqrt((pre[b] - pre[a]) / gWin);
      if (G[n] > gMax) gMax = G[n];
    }
  }
  let nOn = 0;
  while (nOn < N - 1 && G[nOn] < gMax * 0.1) nOn++;
  const settleAt = (L) => {
    const n1 = nOn + K * L + gWin;
    if (n1 > N * 0.5) return 0;
    let top = 0;
    for (let n = nOn; n < Math.min(N, nOn + 3 * K * L); n++) if (G[n] > top) top = G[n];
    return G[Math.min(N - 1, nOn + (K * L) / 2)] > top * 0.6 ? n1 : 0;
  };
  const throughAttack = (L) => {
    const n1 = settleAt(L);
    if (!n1 || !(G[n1] > 0)) return;
    const yr = YR[n1], yi = YI[n1], g1 = G[n1];
    for (let n = 0; n < n1; n++) {
      const g = Math.min(3, G[n] / g1);
      YR[n] = yr * g;
      YI[n] = yi * g;
    }
  };

  let eRef = 0; // what one sine carrying the whole recording would measure
  for (let n = 0; n < N; n += H) eRef += G[n] * G[n];
  eRef *= 0.5;

  let cw = 1, sw = 0;
  const follow = (f, L) => {
    const w = (TAU * f) / sr;
    cw = Math.cos(w);
    sw = Math.sin(w);
    demod(f, L);
    // how fast the arrow turns = how far f is from the true frequency
    const n0 = settleAt(L);
    let xr = 0, xi = 0, e = 0;
    for (let n = n0; n + H < N; n += H) {
      xr += YR[n + H] * YR[n] + YI[n + H] * YI[n];
      xi += YI[n + H] * YR[n] - YR[n + H] * YI[n];
      e += YR[n] * YR[n] + YI[n] * YI[n];
    }
    const df = (Math.atan2(xi, xr) / H) * (sr / TAU);
    // a steady tone keeps its phase from one stretch to the next; noise does not
    let cr = 0, ci = 0, ea = 0, eb = 0;
    for (let n = n0; n + K * L < N; n += H) {
      const m = n + K * L;
      cr += YR[m] * YR[n] + YI[m] * YI[n];
      ci += YI[m] * YR[n] - YR[m] * YI[n];
      ea += YR[n] * YR[n] + YI[n] * YI[n];
      eb += YR[m] * YR[m] + YI[m] * YI[m];
    }
    const steadiness = N - n0 > (K + 3) * L && ea > 0 && eb > 0 ? Math.hypot(cr, ci) / Math.sqrt(ea * eb) : 1;
    return { df, steadiness, energy: e };
  };
  const ampTrack = () => {
    const a = new Float32Array(M);
    for (let m = 0; m < M; m++) {
      const n = Math.min(N - 1, m * H);
      a[m] = 2 * Math.hypot(YR[n], YI[n]);
    }
    return a;
  };


  // tune the note itself before looking for its overtones: lock on to the
  // first of the low multiples that is really there
  if (onMultiples && !sweep) {
    const L = lenFor(f0);
    for (let hN = 1; hN <= 4; hN++) {
      let f = hN * f0;
      let r = follow(f, L);
      if (r.steadiness < 0.5 || Math.abs(r.df) > f0 * 0.4 || r.energy < eRef * 5e-4) continue;
      for (let pass = 0; pass < 3 && Math.abs(r.df) < f0 * 0.4; pass++) {
        f += r.df;
        r = follow(f, L);
      }
      f0 = f / hN;
      fRef = f0;
      break;
    }
  }
  const cand = [];
  if (onMultiples) {
    const L = lenFor(f0);
    for (let hN = 1; hN <= want && hN * f0 < sr * 0.45; hN++) cand.push({ h: hN, f: hN * f0, L });
  } else {
    const top = peaks[0] ? peaks[0].amp : 0;
    const picked = [];
    for (const p of peaks) {
      if (picked.length >= want || p.amp < top * 0.002) break;
      if (picked.some((q) => Math.abs(q.f - p.f) < 12)) continue;
      picked.push(p);
    }
    picked.sort((a, b) => a.f - b.f);
    picked.forEach((p, i) => {
      const gap = Math.min(i > 0 ? p.f - picked[i - 1].f : Infinity, i < picked.length - 1 ? picked[i + 1].f - p.f : Infinity, 400);
      const L = lenFor(clamp(gap, 15, 400));
      cand.push({ h: 0, f: p.f, L });
    });
  }

  // a singer's or violinist's wobble: follow it, or the high overtones smear
  let wobble = null;
  if (onMultiples && !sweep && dur > 0.4) {
    let best = null;
    for (const c of cand.slice(0, 6)) {
      const r = follow(c.f, c.L);
      if (!best || r.energy > best.energy) best = { ...r, c };
    }
    if (best && best.energy > 0) {
      const c = best.c;
      follow(c.f + (Math.abs(best.df) < f0 * 0.3 ? best.df : 0), c.L);
      const a = ampTrack();
      let top = 0;
      for (let m = 0; m < M; m++) if (a[m] > top) top = a[m];
      const dev = new Float64Array(M); // relative frequency offset per hop
      const ok = new Uint8Array(M);
      for (let m = 0; m + 1 < M; m++) {
        const n = m * H, n1 = Math.min(N - 1, n + H);
        const re = YR[n1] * YR[n] + YI[n1] * YI[n], im = YI[n1] * YR[n] - YR[n1] * YI[n];
        dev[m] = ((Math.atan2(im, re) / H) * (sr / TAU)) / c.f;
        ok[m] = a[m] > top * 0.1 ? 1 : 0;
      }
      // smooth over 20 ms, hold across gaps
      const sm = new Float64Array(M);
      let last = 0, any = false;
      for (let m = 0; m < M; m++) {
        let s = 0, k = 0;
        for (let j = Math.max(0, m - 5); j <= Math.min(M - 1, m + 5); j++) if (ok[j]) {
          s += dev[j];
          k++;
        }
        if (k) {
          last = s / k;
          any = true;
        }
        sm[m] = last;
      }
      if (any) {
        let lo = Infinity, hi = -Infinity;
        for (let m = 0; m < M; m++) if (ok[m]) {
          lo = Math.min(lo, sm[m]);
          hi = Math.max(hi, sm[m]);
        }
        const cents = 1200 * Math.log2((1 + hi) / (1 + lo));
        if (cents > 8) {
          // back-fill the start with the first measured value
          let first = 0;
          while (first < M && !ok[first]) first++;
          for (let m = 0; m < first; m++) sm[m] = sm[first] || 0;
          wobble = { dev: sm, ok, cents };
          makeRef((n) => {
            const u = n / H, m = Math.min(M - 2, Math.floor(u));
            return 1 + sm[m] + (sm[m + 1] - sm[m]) * (u - m);
          });
        }
      }
    }
  }

  const resid = Float32Array.from(x);
  const subtract = (f) => {
    const w = (TAU * f) / sr, k = f / fRef;
    for (let n = 0; n < N; n++) {
      const th = ref ? k * ref[n] : w * n;
      resid[n] -= 2 * (YR[n] * Math.cos(th) - YI[n] * Math.sin(th));
    }
  };

  const found = []; // { h, f, amp: Float32Array }
  let B = 0; // stiffness: overtone n sits at n * f0 * sqrt(1 + B n^2)
  let topEnergy = 0;
  let bw = 0, bv = 0;
  for (const c of cand) {
    let f = c.h ? c.h * f0 * Math.sqrt(1 + B * c.h * c.h) : c.f;
    if (f > sr * 0.45) break;
    let r = follow(f, c.L);
    let fUsed = f; // the frequency the arrow in YR/YI was measured against
    const band = onMultiples ? Math.min(f0 * 0.4, f * 0.03 + 3) : (sr / c.L) * 0.4;
    const real = r.energy > topEnergy * 1e-5 && r.steadiness > 0.5;
    if (real && Math.abs(r.df) < band) {
      for (let pass = 0; pass < 2 && Math.abs(r.df) > Math.max(0.15, f * 0.0002); pass++) {
        f += r.df;
        r = follow(f, c.L);
        fUsed = f;
        if (Math.abs(r.df) >= band) break;
      }
      if (Math.abs(r.df) < band) f += r.df * 0.999;
    }
    if (r.energy > topEnergy) topEnergy = r.energy;
    const keep = r.energy > topEnergy * 1e-6 && r.steadiness > 0.5;
    if (keep) {
      throughAttack(c.L);
      found.push({ h: c.h, f, amp: ampTrack(), energy: r.energy, n1: settleAt(c.L) });
      subtract(fUsed);
      if (c.h >= 2 && r.energy > topEnergy * 1e-3) {
        const y = Math.pow(f / (c.h * f0), 2) - 1;
        const wgt = Math.sqrt(r.energy) * Math.pow(c.h, 4);
        bw += wgt;
        bv += (wgt * y) / (c.h * c.h);
        if (c.h >= 3) B = clamp(bv / bw, 0, 0.01);
      }
    } else if (c.h) found.push({ h: c.h, f, amp: null, energy: 0 });
  }
  const live = found.filter((p) => p.amp);
  if (onMultiples && !sweep && opts.tuning !== 'multiples' && peaks.length >= 2) {
    let hit = 0, all = 0;
    for (const p of peaks.slice(0, 12)) {
      if (p.amp < peaks[0].amp * 0.03) break;
      all += p.amp * p.amp;
      if (live.some((q) => Math.abs(q.f / p.f - 1) < (wobble ? 0.045 : 0.012))) hit += p.amp * p.amp;
    }
    if (all > 0 && hit / all < 0.9) return analyze(input, sr, { ...opts, tuning: 'free' });
  }

  // the note is the first overtone if it is really there
  if (onMultiples && live.length) {
    const one = live.find((p) => p.h === 1);
    const strongest = Math.max(...live.map((p) => p.energy));
    if (one && one.energy > strongest * 1e-3) f0 = one.f;
    else if (opts.pitch == null) {
      let s = 0, k = 0;
      for (const p of live) if (p.h <= 6) {
        const wgt = Math.sqrt(p.energy);
        s += (wgt * p.f) / (p.h * Math.sqrt(1 + B * p.h * p.h));
        k += wgt;
      }
      if (k) f0 = s / k;
    }
  }

  // ---- 4/5. loudness curves ---------------------------------------------------
  const E = new Float32Array(M); // all the overtones together
  for (const p of live) for (let m = 0; m < M; m++) E[m] += p.amp[m] * p.amp[m];
  for (let m = 0; m < M; m++) E[m] = Math.sqrt(E[m]);
  // what is left after taking the overtones away (10 ms windows)
  const NZ = new Float32Array(M);
  {
    const pre = new Float64Array(N + 1);
    for (let i = 0; i < N; i++) pre[i + 1] = pre[i] + resid[i] * resid[i];
    const W = Math.round(sr * 0.008);
    for (let m = 0; m < M; m++) {
      const c = Math.min(N, m * H);
      const a = Math.max(0, c - W), b = Math.min(N, c + W);
      NZ[m] = b > a ? Math.sqrt((2 * (pre[b] - pre[a])) / (b - a)) : 0; // x sqrt2: comparable to a sine's peak
    }
  }
  let eSines = 0, eNoise = 0;
  for (let m = 0; m < M; m++) {
    eSines += E[m] * E[m];
    eNoise += NZ[m] * NZ[m];
  }
  const noisy = eNoise > eSines * 0.0025; // residue louder than -26 dB
  const noiseOnly = !live.length || eSines < eNoise * 0.02;
  // the overall curve: everything together
  const T = new Float32Array(M);
  for (let m = 0; m < M; m++) T[m] = noiseOnly ? NZ[m] : noisy ? Math.hypot(E[m], NZ[m]) : E[m];
  let Tmax = 0;
  for (let m = 0; m < M; m++) if (T[m] > Tmax) Tmax = T[m];
  if (!(Tmax > 0)) throw new Error('Could not find anything to measure in that recording.');

  let mEnd = M - 1;
  while (mEnd > 2 && T[mEnd] < Tmax * 0.003) mEnd--;
  mEnd = Math.min(M - 1, mEnd + 1);
  // samples used for fitting: every hop through the attack, then every 8 ms
  const pick = (upTo) => {
    const idx = [];
    for (let m = 0; m <= upTo; m += tOf(m) < 0.3 ? 1 : 4) idx.push(m);
    if (idx[idx.length - 1] !== upTo) idx.push(upTo);
    return idx;
  };
  const meanOver = (arr, a, b) => {
    let s = 0;
    for (let m = a; m <= b; m++) s += arr[m];
    return s / Math.max(1, b - a + 1);
  };

  let idx, mHold = 0, mA = 0, mB = 0, release;
  const ampDef = { points: [], sustain: -1, release: 0.2 };
  if (hold) {
    const mid = median(T.slice(Math.round(mEnd * 0.3), Math.round(mEnd * 0.7) + 1));
    let mRel = mEnd;
    while (mRel > 4 && T[mRel] < mid * 0.7) mRel--;
    mA = Math.max(2, Math.round(mRel * 0.35));
    mB = Math.max(mA + 1, Math.round(mRel * 0.8));
    mHold = mA;
    idx = pick(mHold);
    const level = meanOver(T, mA, mB) / Tmax;
    const vs = idx.map((m) => T[m] / Tmax);
    vs[vs.length - 1] = level;
    ampDef.points = fitCurve(idx.map(tOf), vs, { maxPts: 10, tol: 0.02 });
    ampDef.sustain = ampDef.points.length - 1;
    let m10 = mRel;
    while (m10 < M - 1 && T[m10] > mid * 0.1) m10++;
    release = clamp((tOf(m10) - tOf(mRel)) / 0.424, 0.03, 4);
  } else {
    idx = pick(mEnd);
    const vs = idx.map((m) => T[m] / Tmax);
    vs[vs.length - 1] = 0;
    ampDef.points = fitCurve(idx.map(tOf), vs, { maxPts: 12, tol: 0.02 });
    release = clamp(tOf(mEnd) * 0.4, 0.12, 1.5);
  }
  if (ampDef.points[0].v < 0.08) ampDef.points[0].v = 0;
  ampDef.points[0].t = 0;
  ampDef.release = release;
  const ampEnv = new Env(ampDef);
  const fitT = idx.map(tOf);
  const shapeOf = idx.map((m) => ampEnv.raw(tOf(m)) * Tmax);

  // one layer's loudness relative to the overall curve
  const relative = (track, maxPts, n1 = 0) => {
    const tSettle = n1 / sr;
    const vs = new Float64Array(idx.length);
    let firstOk = -1, lastOk = -1;
    for (let i = 0; i < idx.length; i++) {
      if (shapeOf[i] > Tmax * 0.03 && fitT[i] >= tSettle) {
        vs[i] = track[idx[i]] / shapeOf[i];
        if (firstOk < 0) firstOk = i;
        lastOk = i;
      }
    }
    if (firstOk < 0) return { level: 0, env: null };
    // too quiet to trust: keep the nearest value that can be
    let last = vs[firstOk];
    for (let i = 0; i < idx.length; i++) {
      if (shapeOf[i] > Tmax * 0.03 && fitT[i] >= tSettle) last = vs[i];
      else vs[i] = i < firstOk ? vs[firstOk] : last;
    }
    if (hold) vs[idx.length - 1] = meanOver(track, mA, mB) / (meanOver(T, mA, mB) || 1);
    let top = 0, low = Infinity;
    for (let i = firstOk; i <= lastOk; i++) {
      top = Math.max(top, vs[i]);
      low = Math.min(low, vs[i]);
    }
    if (!(top > 0)) return { level: 0, env: null };
    if (top - low < top * 0.12) return { level: (top + low) / 2, env: null };
    const points = fitCurve(fitT, Array.from(vs, (v) => Math.min(1, v / top)), { maxPts, tol: 0.03 });
    points[0].t = 0;
    return { level: top, env: { points, sustain: hold ? points.length - 1 : -1, release: clamp(release * 4, 0.2, 30) } };
  };

  const patch = defaultPatch();
  patch.name = opts.name || 'From recording';
  let parts = [];
  if (!noiseOnly) {
    for (const p of found) {
      const ratio = p.f / f0;
      const r = p.amp ? relative(p.amp, 10, p.n1) : { level: 0, env: null };
      const snapped = p.h && Math.abs(1200 * Math.log2(ratio / p.h)) < 0.5 ? p.h : ratio;
      parts.push({ ratio: snapped, level: r.level, phase: 0, pan: 0, env: r.env });
    }
    const top = Math.max(...parts.map((p) => p.level), 1e-9);
    for (const p of parts) {
      p.level /= top;
      if (p.level < 0.004) {
        p.level = 0;
        p.env = null;
      }
    }
    if (onMultiples) while (parts.length > 1 && parts[parts.length - 1].level === 0) parts.pop();
    else parts = parts.filter((p) => p.level > 0);
  }
  if (!parts.length) parts = [{ ratio: 1, level: 0, phase: 0, pan: 0, env: null }];
  patch.partials = parts;
  patch.amp = ampDef;
  patch.velocity = { amp: 0.7, bright: 0.3 };

  // pitch movement
  let vib = 0;
  if (glide && !hold) {
    const ts = [0, ...glide.map((g) => g.t)];
    const vs = [glide[0].semis, ...glide.map((g) => g.semis)];
    const pts = fitCurve(ts, vs, { maxPts: 6, tol: 0.35, warp: false });
    pts[pts.length - 1].v = 0;
    if (Math.max(...pts.map((p) => Math.abs(p.v))) > 0.5) patch.pitch.env = { points: pts, sustain: -1, release: 0.1 };
  }
  if (wobble && hold) {
    // rate: the lag at which the wobble best repeats, 3 to 9 times a second
    const a = mA, b = mB;
    const c = [];
    let mean = 0;
    for (let m = a; m <= b; m++) mean += wobble.dev[m];
    mean /= b - a + 1;
    for (let m = a; m <= b; m++) c.push(1200 * Math.log2((1 + wobble.dev[m]) / (1 + mean)));
    let e0 = 0;
    for (const v of c) e0 += v * v;
    let bestLag = 0, bestR = 0;
    const rs = [];
    for (let lag = Math.round(1 / (9 * HOP_SEC)); lag <= Math.round(1 / (3 * HOP_SEC)) && lag < c.length / 2; lag++) {
      let s = 0, ea = 0, eb = 0;
      for (let i = 0; i + lag < c.length; i++) {
        s += c[i] * c[i + lag];
        ea += c[i] * c[i];
        eb += c[i + lag] * c[i + lag];
      }
      const r = ea > 0 && eb > 0 ? s / Math.sqrt(ea * eb) : 0;
      rs.push([lag, r]);
      if (r > bestR) bestR = r;
    }
    // the shortest repeat that is nearly as good as the best (not twice the period)
    for (let i = 1; i + 1 < rs.length; i++) if (rs[i][1] > bestR * 0.85 && rs[i][1] >= rs[i - 1][1] && rs[i][1] >= rs[i + 1][1]) {
      bestLag = rs[i][0];
      break;
    }
    if (!bestLag && rs.length) bestLag = rs.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    const depth = Math.sqrt((2 * e0) / c.length);
    if (bestLag && bestR > 0.5 && depth > 4) {
      vib = depth;
      // when does it set in?
      let on = 0;
      for (let m = 0; m < a; m++) if (Math.abs(1200 * Math.log2((1 + wobble.dev[m]) / (1 + mean))) > depth * 0.6) {
        on = m;
        break;
      }
      patch.vibrato = { rate: 1 / (bestLag * HOP_SEC), depth: Math.round(depth), delay: clamp(tOf(on) - 0.05, 0, 2), fade: 0.25 };
    }
  }

  // noise layer: where the residue sits in frequency, and how it moves
  let noiseLevel = 0;
  let dbgBands = null;
  if (noisy || noiseOnly) {
    // Choose the filter by trial: for each candidate, work out what white noise
    // through it would measure in third-octave bands and keep the closest
    // match. Judged by the typical band, so a few bands holding leftover tone
    // cannot pull the answer towards themselves.
    const rs = maxSpectrum(resid, sr, 2048);
    const edges = [];
    for (let f = 80; f < 17000; f *= Math.pow(2, 1 / 3)) edges.push(f);
    const bandsOf = (powerAt) => {
      const out = [];
      for (let b = 0; b + 1 < edges.length; b++) {
        let e = 0;
        for (let k = Math.max(1, Math.ceil(edges[b] / rs.binHz)); k < Math.min(rs.avg.length, Math.ceil(edges[b + 1] / rs.binHz)); k++) e += powerAt(k);
        out.push(10 * Math.log10(e + 1e-30));
      }
      return out;
    };
    const heardBands = bandsOf((k) => rs.avg[k] * rs.avg[k]);
    const topBand = Math.max(...heardBands);
    dbgBands = heardBands.map((v) => Math.round(v));
    let pickF = null, pickErr = Infinity;
    for (const type of ['lowpass', 'bandpass', 'highpass']) {
      for (let fc = 100; fc <= 13000; fc *= 1.35) {
        for (const q of [0.5, 0.8, 1.5, 3]) {
          const model = bandsOf((k) => {
            const u = (k * rs.binHz) / fc;
            const den = (1 - u * u) * (1 - u * u) + (u * u) / (q * q);
            return (type === 'lowpass' ? 1 : type === 'highpass' ? u * u * u * u : (u * u) / (q * q)) / den;
          });
          const diff = [];
          for (let b = 0; b < model.length; b++) if (heardBands[b] > topBand - 45) diff.push(heardBands[b] - model[b]);
          const mid = median(diff);
          // typical miss (median) plus a little of the average, to break ties
          let sum = 0;
          for (const d of diff) sum += Math.min(25, Math.abs(d - mid));
          const err = median(diff.map((d) => Math.abs(d - mid))) + (0.15 * sum) / (diff.length || 1);
          if (err < pickErr) {
            pickErr = err;
            pickF = { type, cutoff: fc, q };
          }
        }
      }
    }
    patch.noise.color = 'white';
    patch.noise.filter = pickF || { type: 'bandpass', cutoff: 2000, q: 0.7 };
    const r = noiseOnly ? { level: 1, env: null } : relative(NZ, 8);
    patch.noise.env = r.env || { points: [{ t: 0, v: 1, c: 0 }], sustain: -1, release: clamp(release * 4, 0.2, 30) };
    noiseLevel = 1;
  }

  // set the levels by playing the result back and measuring it
  const midi = clamp(Math.round(freqToMidi(f0)), 0, 127);
  const span = clamp(hold ? tOf(mHold) + 0.4 : tOf(mEnd), 0.05, 2);
  const play = (p) => {
    const r = renderNote(normalizePatch(p), { pitch: midi, vel: 1, dur: span, tail: 0, sr: 48000, master: 1 });
    let s = 0, pk = 0;
    for (let i = 0; i < r.L.length; i++) {
      s += r.L[i] * r.L[i];
      if (Math.abs(r.L[i]) > pk) pk = Math.abs(r.L[i]);
    }
    return { rms: Math.sqrt(s / r.L.length), peak: pk };
  };
  patch.gain = 0.05;
  patch.noise.level = 0;
  const sines = noiseOnly ? { rms: 0, peak: 0 } : play(patch);
  let noisePeak = 0;
  let noiseRaw = 0;
  if (noiseLevel) {
    const only = structuredClone(patch);
    only.noise.level = 1;
    only.partials = [{ ratio: 1, level: 0, phase: 0, pan: 0, env: null }];
    const nz = play(only);
    if (noiseOnly) patch.noise.level = 1;
    else {
      const mLast = Math.min(M - 1, Math.round((span * sr) / H));
      let a = 0, b = 0;
      for (let m = 0; m <= mLast; m++) {
        a += E[m] * E[m];
        b += NZ[m] * NZ[m];
      }
      const wantRatio = Math.sqrt(b / Math.max(a, 1e-30));
      noiseRaw = nz.rms > 0 ? 0.85 * wantRatio * (sines.rms / nz.rms) : 0;
      patch.noise.level = clamp(noiseRaw, 0, 1);
      if (patch.noise.level < 0.004) patch.noise.level = 0;
    }
    noisePeak = nz.peak * patch.noise.level;
  }
  // The noise layer at full is still quieter than a full-height overtone. When
  // the recording needs more noise than that, lower all the overtones together
  // instead (the Volume below makes up the difference).
  let shrink = 1;
  if (noiseRaw > 1) {
    shrink = Math.min(noiseRaw, 4);
    for (const q of patch.partials) q.level /= shrink;
  }
  const peak = Math.hypot(sines.peak / shrink, noisePeak) || 1e-6;
  patch.gain = clamp((0.05 * 0.3) / peak, 0.005, 1);

  const out = normalizePatch(patch);
  return {
    patch: out,
    info: {
      f0,
      midi,
      cents: 100 * (freqToMidi(f0) - midi),
      heard,
      onMultiples,
      hold,
      seconds: dur,
      overtones: out.partials.filter((p) => p.level > 0).length,
      stiffness: B,
      noise: out.noise.level,
      noiseWanted: noiseRaw,
      explained: eSines / Math.max(eSines + eNoise, 1e-30),
      vibrato: vib,
      slides: !!out.pitch.env,
      cut: tr.cut,
      debug: opts.debug ? { inTuneShare, eSines, eNoise, noiseOnly, bands: dbgBands, nzT: Array.from({ length: 12 }, (_, i) => [+(tOf(Math.round((i * (M - 1)) / 11))).toFixed(2), +E[Math.round((i * (M - 1)) / 11)].toFixed(4), +NZ[Math.round((i * (M - 1)) / 11)].toFixed(4)]), sweep: sweep && sweep.map((r) => [+r.t.toFixed(3), Math.round(r.f)]), coarse: coarse.map((r) => [+r.t.toFixed(2), Math.round(r.f)]), peaks: peaks.slice(0, 14).map((p) => [Math.round(p.f), +p.amp.toFixed(4), Math.round(p.clear)]), found: found.map((p) => [p.h, +(p.f / f0).toFixed(4), +Math.sqrt(p.energy).toExponential(2)]), noiseFilter: out.noise.filter } : undefined,
    },
  };
}

// Mix any number of channels down to one.
export function toMono(channels) {
  if (channels.length === 1) return channels[0];
  const n = channels[0].length;
  const out = new Float32Array(n);
  for (const c of channels) for (let i = 0; i < n; i++) out[i] += c[i] / channels.length;
  return out;
}
