// Builds the orchestra: turns the recordings of the VSCO 2 Community Edition
// sample library (public domain, CC0, github.com/sgossner/VSCO-2-CE) into
// OVERTONE sounds. Each sound plays many recordings: one every few notes up the
// instrument, soft and loud ones where the library has both.
//
//   node tools/orchestra/build.mjs <folder with the library> <output folder> [name filter]
//
// For every recording: cut the silence off the front, measure its true pitch
// (the library's octave names differ from folder to folder, and players are
// never exactly in tune), find a stretch that can go round while a key is held,
// and set its loudness so the instrument is even from bottom to top.

import { execFileSync } from 'node:child_process';
import { readdirSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { encodeSample, putSample } from '../../js/dsp/samples.js';
import { normalizePatch, defaultPatch } from '../../js/model/sound.js';
import { analyze } from '../../js/dsp/analyze.js';
import { spectrum } from '../fft.mjs';

const [SRC, OUT, ONLY] = process.argv.slice(2);
if (!SRC || !OUT) {
  console.error('usage: node tools/orchestra/build.mjs <library folder> <output folder> [name filter]');
  process.exit(1);
}
const SR = 44100;
const names = (m) => ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);

const ABOUT = 'Recordings: VSCO 2 Community Edition by Versilian Studios (public domain).';

// ---- the instruments ----------------------------------------------------------
// parts: which folders, and which notes (MIDI numbers) to take from each.
// kind: 'sus' is held (looped), 'hit' plays once. once: a struck note rings to
// its end whatever the key does. rr: keep every take of a note and play them in turn.
const sus = (o) => ({ kind: 'sus', release: 0.3, reverb: 0.25, max: 5.5, ...o });
const hit = (o) => ({ kind: 'hit', release: 0.6, reverb: 0.25, max: 5, ...o });
const VLN = 'Strings/Violin Section', VLA = 'Strings/Viola Section', VC = 'Strings/Cello Section', CB = 'Strings/Solo Contrabass', SOLO = 'Strings/Solo Violin';
const TIMP = 'Percussion/Timpani';
const INSTRUMENTS = [
  sus({ name: 'Orch Violins', attack: 0.09, parts: [{ dir: `${VLN}/susVib` }] }),
  sus({ name: 'Orch Violas', attack: 0.09, parts: [{ dir: `${VLA}/susvib` }] }),
  sus({ name: 'Orch Cellos', attack: 0.09, parts: [{ dir: `${VC}/susvib` }] }),
  sus({ name: 'Orch Double bass', attack: 0.09, parts: [{ dir: `${CB}/SusVib` }], release: 0.35 }),
  sus({ name: 'Orch Solo violin', attack: 0.07, parts: [{ dir: `${SOLO}/Arco Vib` }], release: 0.22 }),
  sus({ name: 'Orch Full strings', attack: 0.09, parts: [{ dir: `${CB}/SusVib`, to: 39 }, { dir: `${VC}/susvib`, from: 40, to: 57 }, { dir: `${VLA}/susvib`, from: 58, to: 66 }, { dir: `${VLN}/susVib`, from: 67 }], reverb: 0.3 }),
  sus({ name: 'Orch Strings tremolo', attack: 0.06, parts: [{ dir: `${CB}/Trem`, to: 39 }, { dir: `${VC}/trem`, from: 40, to: 57 }, { dir: `${VLA}/trem`, from: 58, to: 66 }, { dir: `${VLN}/Trem`, from: 67 }], reverb: 0.3 }),
  hit({ name: 'Orch Strings pizzicato', parts: [{ dir: `${CB}/Pizz`, to: 39 }, { dir: `${VC}/pizzT`, from: 40, to: 57 }, { dir: `${VLA}/pizz`, from: 58, to: 66 }, { dir: `${VLN}/Pizz`, from: 67 }], release: 0.8, max: 3 }),
  hit({ name: 'Orch Strings spiccato', parts: [{ dir: `${CB}/Spic`, to: 39 }, { dir: `${VC}/spic`, from: 40, to: 57 }, { dir: `${VLA}/spic`, from: 58, to: 66 }, { dir: `${VLN}/Spic`, from: 67 }], release: 0.5, max: 2 }),
  hit({ name: 'Orch Harp', parts: [{ dir: 'Strings/Harp' }], release: 1.6, max: 6 }),
  sus({ name: 'Orch Flute', parts: [{ dir: 'Woodwinds/Flute/susvib' }], release: 0.18 }),
  sus({ name: 'Orch Piccolo', parts: [{ dir: 'Woodwinds/Piccolo/Sus' }], release: 0.18 }),
  sus({ name: 'Orch Oboe', parts: [{ dir: 'Woodwinds/Oboe/Vib' }], release: 0.16 }),
  sus({ name: 'Orch Clarinet', parts: [{ dir: 'Woodwinds/Clarinet/susLong' }], release: 0.16 }),
  sus({ name: 'Orch Bassoon', parts: [{ dir: 'Woodwinds/Bassoon/vib' }], release: 0.18 }),
  sus({ name: 'Orch French horn', parts: [{ dir: 'Brass/F Horn/sus' }], release: 0.22, reverb: 0.3 }),
  sus({ name: 'Orch Trumpet', parts: [{ dir: 'Brass/Trumpet/sus' }], release: 0.16 }),
  sus({ name: 'Orch Trumpet vibrato', parts: [{ dir: 'Brass/Trumpet/susvib' }], release: 0.16 }),
  sus({ name: 'Orch Trombone', parts: [{ dir: 'Brass/Tenor Trombone/sus' }], release: 0.2 }),
  sus({ name: 'Orch Tuba', parts: [{ dir: 'Brass/Tuba/sus' }], release: 0.22 }),
  hit({ name: 'Orch Timpani', parts: [{ dir: TIMP, timp: true }], release: 0.5, max: 7, reverb: 0.3, once: true, rr: true, hush: true }),
  sus({ name: 'Orch Timpani roll', parts: [{ dir: `${TIMP}/Rolls`, timp: true }], release: 0.9, max: 6, reverb: 0.3 }),
  hit({ name: 'Orch Glockenspiel', parts: [{ dir: 'Percussion/Glock', bars: 1 }], release: 2, max: 6, once: true }),
  hit({ name: 'Orch Xylophone', parts: [{ dir: 'Percussion/Xylo', bars: 1 }], release: 0.6, max: 3, once: true }),
  hit({ name: 'Orch Marimba', parts: [{ dir: 'Percussion/Marimba', bars: 1 }], release: 1, max: 4, once: true }),
  hit({ name: 'Orch Tubular bells', parts: [{ dir: 'Percussion', only: /^TB_hit_/, bells: true }], release: 3, max: 9, once: true, reverb: 0.3 }),
];

// ---- the drum kit --------------------------------------------------------------
// One instrument per key, each with its name. Keys follow the usual drum-machine
// layout where it has a place for the instrument (36 bass drum, 38 snare, 49
// crash …). re picks its files; roll: it is a roll, held and looped; vol: how
// loud it sits beside the others.
const K = (key, name, re, o = {}) => ({ key, name, re, max: 3, vol: 1, ...o });
const KIT = {
  name: 'Orch Percussion', dir: 'Percussion', reverb: 0.28,
  drums: [
    K(36, 'Bass drum', /^BDrumNewhit_v\d/, { max: 5, vol: 1.25, hush: true }),
    K(37, 'Snare, snares off', /^Snare2-HitNS_/, { max: 1.5 }),
    K(38, 'Snare drum', /^Snare2-HitSN_/, { max: 2 }),
    K(39, 'Snare tap', /^Snare2-taps_/, { max: 1.5, vol: 0.6 }),
    K(40, 'Snare roll', /^Snare2-rollSN_/, { roll: true, max: 6 }),
    K(41, 'Snare roll, snares off', /^Snare2-rollNS_/, { roll: true, max: 6 }),
    K(42, 'Field drum', /^timp-?snare_/, { max: 2 }),
    K(43, 'Tenor drum', /^timpsnaretenor_/, { max: 1.5 }),
    K(45, 'Tam-tam (gong)', /^gongHit_/, { max: 12, vol: 1.1 }),
    K(46, 'Anvil', /^Anvil_Hit1_/, { max: 2.3, vol: 0.8 }),
    K(47, 'Brake drum', /^BrakeDrum1_/, { max: 1.7, vol: 0.8 }),
    K(48, 'Ratchet', /^Ratchet1-Crank_/, { max: 1.6, vol: 0.6 }),
    K(49, 'Crash cymbals', /^cymbal-crash1_/, { max: 8 }),
    K(50, 'Crash cymbals, stopped', /^cymbal-crashshort_/, { max: 2 }),
    K(51, 'Suspended cymbal', /^susCymb1-hit_/, { max: 9 }),
    K(52, 'Suspended cymbal, stick', /^susCymb1-hitstick_/, { max: 7, vol: 0.8 }),
    K(53, 'Suspended cymbal, bell', /^susCymb1-hit-bell_/, { max: 5, vol: 0.7 }),
    K(54, 'Tambourine', /^Tamb1-Hit_/, { max: 1.9, vol: 0.7 }),
    K(55, 'Tambourine shake', /^Tamb1-Shake_/, { max: 1.5, vol: 0.6 }),
    K(56, 'Cowbell', /^Cowbell1_/, { max: 1.2, vol: 0.7 }),
    K(57, 'Tambourine roll', /^Tamb1-Roll_/, { roll: true, max: 6, vol: 0.6 }),
    K(58, 'Cymbal swell, short', /^susCymb1-cresc-Short_/, { max: 11 }),
    K(59, 'Cymbal swell, long', /^susCymb1-cresc-Long_/, { max: 16 }),
    K(62, 'High conga', /^Quinto-HitN_/, { max: 1.2, vol: 0.8 }),
    K(63, 'Conga', /^Conga-HitN_/, { max: 1.3, vol: 0.8 }),
    K(64, 'Low conga', /^Tumba-HitN_/, { max: 0.8, vol: 0.8 }),
    K(73, 'Guiro, short', /^Guiro-Hit_/, { max: 1.3, vol: 0.5 }),
    K(74, 'Guiro, long', /^Guiro-Slow_/, { max: 2.6, vol: 0.5 }),
    K(75, 'Claves', /^Claves1_/, { max: 1.2, vol: 0.7 }),
    K(76, 'Log drum, high', /^LogDrumHi_/, { max: 1.5, vol: 0.8 }),
    K(77, 'Log drum, low', /^LogDrumLo_/, { max: 1.4, vol: 0.8 }),
    K(80, 'Triangle, muted', /^Triangle6-HitM_/, { max: 1.3, vol: 0.5 }),
    K(81, 'Triangle', /^Triangle3-Hit_/, { max: 7, vol: 0.5 }),
    K(82, 'Triangle roll', /^Triangle3-Roll_/, { roll: true, max: 6, vol: 0.45 }),
    K(83, 'Sleigh bells', /^Sleighbells_/, { max: 2.5, vol: 0.55 }),
    K(84, 'Bell tree', /^BellTree_Stroke3_/, { max: 5.9, vol: 0.5 }),
    K(85, 'Bell tree, second stroke', /^BellTree_Stroke2_/, { max: 5.1, vol: 0.5 }),
  ],
};

// ---- reading a file ------------------------------------------------------------

// Both channels. The library was recorded with two microphones well apart, and
// what they hear differs enough that adding them into one channel cancels part
// of the sound, so the two are kept.
function decode(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '2', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'] });
  const a = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const n = a.length >> 1, l = new Float32Array(n), r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    l[i] = a[2 * i];
    r[i] = a[2 * i + 1];
  }
  return { l, r };
}

// A file cut to where its sound starts. x is the louder channel, for measuring.
function loadTake(file) {
  const { l, r } = decode(file);
  let el = 0, er = 0, peak = 0;
  for (let i = 0; i < l.length; i++) {
    el += l[i] * l[i];
    er += r[i] * r[i];
    const m = Math.max(Math.abs(l[i]), Math.abs(r[i]));
    if (m > peak) peak = m;
  }
  const x = el >= er ? l : r, y = el >= er ? r : l;
  let from = onset(x);
  if (Math.min(el, er) > 0.1 * Math.max(el, er)) from = Math.min(from, onset(y));
  // how far its loudest moment stands above the background of its own file
  // (files that were cut to digital silence have no background to read)
  const fr = Array.from(rmsFrames2(l, r, Math.round(SR * 0.05))).sort((p, q) => p - q);
  const top = fr[fr.length - 1] || 0, floor = fr[Math.min(3, fr.length - 1)] || 0;
  const quiet = top < 0.008 || (floor > 1e-6 && top / floor < 35);
  return { l: l.subarray(from), r: r.subarray(from), x: x.subarray(from), peak, quiet };
}

const PCS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const DYN = { ppp: 0.5, pp: 1, p: 1.5, mp: 2, mf: 3, f: 4, ff: 5, fff: 6 };
// The note letter in a file name (the octave number is not trusted), how hard it
// was played (a number that only matters for ordering, or null), and which take it is.
function parseName(f) {
  const m = f.match(/(?:^|_)([A-G])(#?)(-?\d)(?=[_.])/);
  let dyn = null;
  const v = f.match(/_v(\d)(?=[_.])/), d = f.match(/_(ppp|pp|p|mp|mf|fff|ff|f)(?=[_.])/);
  if (v) dyn = +v[1];
  else if (d) dyn = DYN[d[1]];
  const rr = f.match(/_rr(\d)/) || f.match(/_v\d_(\d)(?=[_.])/) || f.match(/_(\d\d)(?=[_.])/);
  return { pc: m ? PCS[m[1]] + (m[2] ? 1 : 0) : null, nameOct: m ? +m[3] : null, dyn, take: rr ? +rr[1] : 1 };
}

// ---- measuring -----------------------------------------------------------------

function rmsFrames(x, hop) {
  const n = Math.floor(x.length / hop), out = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    let s = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) s += x[i] * x[i];
    out[f] = Math.sqrt(s / hop);
  }
  return out;
}

// Loudness of both channels together, frame by frame.
function rmsFrames2(l, r, hop) {
  const n = Math.floor(l.length / hop), out = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    let s = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) s += l[i] * l[i] + r[i] * r[i];
    out[f] = Math.sqrt(s / (2 * hop));
  }
  return out;
}

// Where the sound starts: the first moment it reaches a twentieth of its loudest.
function onset(x) {
  const hop = Math.round(SR * 0.002), r = rmsFrames(x, hop);
  let top = 0;
  for (const v of r) if (v > top) top = v;
  let a = 0;
  while (a < r.length && r[a] < top * 0.05) a++;
  return Math.max(0, a * hop - Math.round(SR * 0.004));
}

// How alike the wave is to itself a lag later (1 = identical), over a window.
function selfAlike(x, at, lag, W) {
  let dot = 0, ea = 0, eb = 0;
  const i0 = Math.floor(lag), fr = lag - i0;
  for (let i = 0; i < W; i++) {
    const a = x[at + i], b = x[at + i + i0] * (1 - fr) + x[at + i + i0 + 1] * fr;
    dot += a * b;
    ea += a * a;
    eb += b * b;
  }
  return dot / Math.sqrt(ea * eb + 1e-20);
}

// The true pitch of a recording as a MIDI number with decimals. pc: the note
// letter from the file name (0..11) or null; range: MIDI numbers to look in.
function measurePitch(x, pc, range = [21, 108]) {
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  // look only where the note is actually sounding
  const hop = Math.round(SR * 0.005), r = rmsFrames(x, hop);
  let top = 0;
  for (const v of r) if (v > top) top = v;
  let a = 0;
  while (a < r.length && r[a] < top * 0.3) a++;
  let b = r.length - 1;
  while (b > a && r[b] < top * 0.2) b--;
  const A = a * hop + Math.round(SR * 0.012), B = Math.max(A + Math.round(SR * 0.05), (b + 1) * hop);
  const maxLag = Math.ceil(SR / hz(range[0] - 3)) + 4;
  const W = Math.max(256, Math.min(Math.round(SR * 0.1), Math.floor((Math.min(B, x.length) - A) / 2)));
  const spots = [0.08, 0.3, 0.55, 0.8].map((f) => Math.floor(A + (B - A - W) * f)).filter((s) => s >= 0);
  const score = (lag) => {
    let s = 0, n = 0;
    for (const at of spots) if (at + W + lag + 2 < x.length) {
      s += selfAlike(x, at, lag, W);
      n++;
    }
    return n ? s / n : -1;
  };
  const cands = [];
  // the note letter in the name, and the notes either side of it: a few files
  // are named a semitone away from what was played
  const off = (m) => (pc == null ? 0 : Math.min((((m - pc) % 12) + 12) % 12, (((pc - m) % 12) + 12) % 12));
  for (let m = range[0]; m <= range[1]; m++) if (off(m) === 0) cands.push(m);
  const res = cands.map((m) => {
    const span = pc == null ? 0.5 : 1.5; // a file can be named a semitone away from what was played
    let best = -2, bestLag = SR / hz(m);
    for (let d = -span; d <= span + 1e-9; d += 0.05) {
      const lag = SR / hz(m + d), c = score(lag);
      if (c > best) {
        best = c;
        bestLag = lag;
      }
    }
    // a real period stands out from the lags around it. Any smooth wave is like
    // itself a few samples later, which is not a period: there the likeness only
    // falls as the lag grows.
    const peak = best - Math.max(score(bestLag * 0.75), score(bestLag * 1.25), score(bestLag * 0.5));
    return { m, c: best, lag: bestLag, peak };
  }).filter((q) => q.lag < maxLag);
  if (!res.length || !res.some((q) => q.c > -2 && q.c === q.c)) return { midi: (range[0] + range[1]) / 2, sure: 0 };
  const real = res.filter((q) => q.peak > 0.08);
  const pool = real.length ? real : res;
  const best0 = Math.max(...pool.map((q) => q.c));
  // a wave is just as like itself two or three periods later, so of the notes
  // that fit nearly as well as the best, the highest is the real one
  const first = pool.find((q) => q.c === best0) || pool[0];
  const pick = pool.filter((q) => q.m >= first.m + 7 && q.c >= best0 - 0.05).reduce((p0, q) => (q.m > p0.m ? q : p0), first);
  // fine tuning: slide over several periods at once, which reads the period finely
  const k = Math.max(1, Math.min(12, Math.floor((W * 0.5) / pick.lag)));
  let best = -2, bestLag = pick.lag;
  for (let d = -0.012; d <= 0.012; d += 0.0004) {
    const lag = pick.lag * (1 + d), c = score(lag * k);
    if (c > best) {
      best = c;
      bestLag = lag;
    }
  }
  return { midi: 69 + 12 * Math.log2(SR / bestLag / 440), sure: real.length ? pick.c : 0 };
}

// The note of a kettledrum. A drum's overtones are not multiples of its note, so
// the sliding method misreads it. On a kettledrum the note that is heard has
// overtones at about 1.5, 2 and 2.5 times its frequency (the note itself is
// often weaker than the one a fifth above), so the note is the frequency whose
// family of four is strongest.
function drumPitch(x) {
  const N = 32768, pad = new Float32Array(N + 8);
  pad.set(x.subarray(Math.min(2000, x.length >> 3), Math.min(x.length, 2000 + N)));
  const sp = spectrum(pad, 0, N, SR);
  const pk = [];
  for (let k = Math.ceil(55 / sp.binHz); k < Math.floor(900 / sp.binHz); k++) {
    if (sp.pow[k] > sp.pow[k - 1] && sp.pow[k] >= sp.pow[k + 1]) {
      const a = Math.log(sp.pow[k - 1] + 1e-30), c = Math.log(sp.pow[k] + 1e-30), d = Math.log(sp.pow[k + 1] + 1e-30);
      pk.push({ hz: (k + (0.5 * (a - d)) / (a - 2 * c + d)) * sp.binHz, p: sp.pow[k] });
    }
  }
  const top = Math.max(...pk.map((q) => q.p));
  const amp = (f) => Math.sqrt(Math.max(0, ...pk.filter((q) => Math.abs(q.hz / f - 1) < 0.05).map((q) => q.p)) / top);
  let best = null;
  for (const q of pk) {
    if (q.hz > 280 || q.p < top * 0.02) continue;
    const sc = Math.sqrt(q.p / top) + amp(q.hz * 1.5) + 0.7 * amp(q.hz * 2) + 0.5 * amp(q.hz * 2.5);
    if (!best || sc > best.sc + 1e-9) best = { sc, hz: q.hz };
  }
  return 69 + 12 * Math.log2(best.hz / 440);
}
let timpRoots = null;
// The five drums of the library, each read from its loudest strike.
function timpaniRoots() {
  if (timpRoots) return timpRoots;
  timpRoots = {};
  const dir = join(SRC, TIMP);
  for (const f of readdirSync(dir).filter((n) => /^Timpani\d_Hit_v\d_rr1/.test(n)).sort()) {
    const n = +f.match(/^Timpani(\d)/)[1], v = +f.match(/_v(\d)/)[1];
    if (!timpRoots[n] || v > timpRoots[n].v) timpRoots[n] = { v, f };
  }
  for (const n of Object.keys(timpRoots)) {
    timpRoots[n] = drumPitch(loadTake(join(dir, timpRoots[n].f)).x);
    console.log(`  kettledrum ${n}: ${names(Math.round(timpRoots[n]))} ${((timpRoots[n] - Math.round(timpRoots[n])) * 100).toFixed(0)} cents`);
  }
  return timpRoots;
}

// The note of a struck bar (glockenspiel, xylophone, marimba). Bars too have
// overtones off the multiples, so the note is read as the strongest frequency
// within a semitone of where the file name says it is.
function barPitch(x, want) {
  const N = 16384, pad = new Float32Array(N + 8);
  pad.set(x.subarray(0, Math.min(x.length, N)));
  const sp = spectrum(pad, 0, N, SR);
  const f = 440 * Math.pow(2, (want - 69) / 12);
  let bk = 0, bp = -1;
  for (let k = Math.floor((f / 1.06) / sp.binHz); k <= Math.ceil((f * 1.06) / sp.binHz); k++) if (sp.pow[k] > bp) {
    bp = sp.pow[k];
    bk = k;
  }
  const a = Math.log(sp.pow[bk - 1] + 1e-30), c = Math.log(sp.pow[bk] + 1e-30), d = Math.log(sp.pow[bk + 1] + 1e-30);
  const hz = (bk + (0.5 * (a - d)) / (a - 2 * c + d || 1)) * sp.binHz;
  return 69 + 12 * Math.log2(hz / 440);
}

// A tubular bell. The note that is heard is not one of its overtones: it is
// an octave below the strong overtone that lies near twice the note. So the
// note in the file name is trusted, and tuned finely from that overtone.
function bellPitch(x, want) {
  const N = 32768, pad = new Float32Array(N + 8);
  pad.set(x.subarray(2000, Math.min(x.length, 2000 + N)));
  const sp = spectrum(pad, 0, N, SR);
  const f = 880 * Math.pow(2, (want - 69) / 12);
  let bk = 0, bp = -1;
  for (let k = Math.floor((f / 1.035) / sp.binHz); k <= Math.ceil((f * 1.035) / sp.binHz); k++) if (sp.pow[k] > bp) {
    bp = sp.pow[k];
    bk = k;
  }
  const a = Math.log(sp.pow[bk - 1] + 1e-30), c = Math.log(sp.pow[bk] + 1e-30), d = Math.log(sp.pow[bk + 1] + 1e-30);
  const hz = (bk + (0.5 * (a - d)) / (a - 2 * c + d || 1)) * sp.binHz;
  return 69 + 12 * Math.log2(hz / 880);
}

// A stretch that can go round while the key is held. Looks through the steady
// part for an end where the wave lines up with the start (in both channels), as
// long as it can find.
function findLoop(l, r, f0) {
  const hop = Math.round(SR * 0.01), rm = rmsFrames2(l, r, hop);
  let top = 0;
  for (const v of rm) if (v > top) top = v;
  let a = 0;
  while (a < rm.length && rm[a] < top * 0.6) a++;
  let b = rm.length - 1;
  while (b > a && rm[b] < top * 0.45) b--;
  const A = Math.max(a * hop + Math.round(SR * 0.25), Math.round(SR * 0.3));
  const B = Math.min((b + 1) * hop - Math.round(SR * 0.08), l.length - Math.round(SR * 0.1));
  if (B - A < SR * 0.5) return null;
  const period = SR / f0;
  const W = Math.min(4096, Math.max(1024, Math.round(period * 6)));
  const minLen = Math.min(Math.round((B - A) * 0.55), Math.round(SR * 1.2));
  let best = null;
  for (const sf of [0, 0.12, 0.25]) {
    const s = Math.round(A + (B - A - minLen) * sf);
    let ea = 0;
    for (let i = 0; i < W; i += 2) ea += l[s + i] * l[s + i] + r[s + i] * r[s + i];
    for (let e = s + minLen; e + W < Math.min(l.length, B + W); e++) {
      let dot = 0, eb = 0;
      for (let i = 0; i < W; i += 2) {
        const p = l[e + i], q = r[e + i];
        dot += l[s + i] * p + r[s + i] * q;
        eb += p * p + q * q;
      }
      const c = dot / Math.sqrt(ea * eb + 1e-20);
      const lv = Math.min(ea, eb) / Math.max(ea, eb, 1e-20);
      // alike in wave and in loudness, with a small bonus for a longer loop
      const q = c * Math.sqrt(lv) + 0.04 * ((e - s) / (B - A));
      if (!best || q > best.q) best = { q, c, s, e };
    }
  }
  if (!best) return null;
  const len = best.e - best.s;
  const tight = best.c > 0.92;
  // a join that lines up wave for wave needs only a short blend; an ensemble
  // never lines up, so it gets a long one at equal power
  const fade = tight ? Math.min(Math.round(SR * 0.05), len >> 2, best.s) : Math.min(Math.round(SR * 0.45), Math.round(len * 0.4), best.s);
  return { start: best.s / SR, end: best.e / SR, fade: fade / SR, eq: !tight, alike: best.c };
}

// Players swell and sag over a long note (the violin section here takes four
// seconds to reach full strength), which makes a held key creep louder and a
// short note come out weak. This levels a held recording: after its first
// quarter second it is kept at one loudness. Fast movement (vibrato, the grain
// of the bow, the strokes of a roll) is left alone, because only changes slower
// than a quarter second are evened out. Both channels get the same correction.
function level(l, r) {
  const hop = Math.round(SR * 0.02), rm = rmsFrames2(l, r, hop), n = rm.length;
  if (n < 30) return [l, r];
  const env = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0, c = 0;
    for (let j = Math.max(0, i - 6); j <= Math.min(n - 1, i + 6); j++) {
      s += rm[j] * rm[j];
      c++;
    }
    env[i] = Math.sqrt(s / c);
  }
  let top = 0;
  for (const v of env) if (v > top) top = v;
  const loud = Array.from(env).filter((v) => v > top * 0.3).sort((p, q) => p - q);
  const ref = loud[Math.floor(loud.length * 0.7)];
  const g = new Float32Array(n);
  const first = Math.min(n - 1, Math.round(0.25 / 0.02));
  // once the note has died to a tenth, stop following it (that is its ending, or room noise)
  let last = n - 1;
  while (last > first && env[last] < top * 0.1) last--;
  for (let i = 0; i < n; i++) {
    const k = Math.min(last, Math.max(first, i));
    g[i] = Math.max(0.25, Math.min(4, ref / Math.max(env[k], 1e-6)));
  }
  const ol = new Float32Array(l.length), or = new Float32Array(l.length);
  for (let i = 0; i < l.length; i++) {
    const p = i / hop - 0.5, k = Math.max(0, Math.min(n - 2, Math.floor(p))), f = Math.max(0, Math.min(1, p - k));
    const gg = g[k] * (1 - f) + g[k + 1] * f;
    ol[i] = l[i] * gg;
    or[i] = r[i] * gg;
  }
  return [ol, or];
}

// Where a struck note has died away into the hiss of the room. Bringing a quiet
// recording up to full strength brings its hiss up too, so the note is ended
// (faded) where it sinks to the hiss instead of running on as noise.
function ringEnd(l, r) {
  const hop = Math.round(SR * 0.02), rm = rmsFrames2(l, r, hop), n = rm.length;
  if (n < 20) return l.length;
  const tail = Array.from(rm.subarray(Math.floor(n * 0.75))).sort((p, q) => p - q);
  const floor = tail[Math.min(tail.length - 1, 3)];
  let top = 0;
  for (const v of rm) if (v > top) top = v;
  if (floor < top * 1e-4) return l.length; // it ends in true silence
  let last = n - 1;
  while (last > 5 && rm[last] < floor * 2.5) last--;
  return Math.min(l.length, (last + 3) * hop);
}

// A quiet recording brought up to full strength has its hiss brought up with
// it, and a low drum rings for seconds over that hiss. As the ring dies its high
// frequencies are long gone, so the top is closed down as the level falls:
// nothing of the drum is lost, and the hiss goes with it.
function hush(l, r) {
  const hop = Math.round(SR * 0.02), rm = rmsFrames2(l, r, hop), n = rm.length;
  if (n < 10) return;
  let top = 0;
  for (const v of rm) if (v > top) top = v;
  const cut = new Float32Array(n);
  let held = 0;
  for (let i = 0; i < n; i++) {
    held = Math.max(rm[i], held * 0.9); // falls no faster than the ring does
    const db = 20 * Math.log10(held / top + 1e-9);
    const u = Math.max(0, Math.min(1, (-18 - db) / 30));
    cut[i] = 20000 * Math.pow(1200 / 20000, u);
  }
  for (const x of [l, r]) {
    let a = 0, b = 0;
    for (let i = 0; i < x.length; i++) {
      const p = i / hop - 0.5, k = Math.max(0, Math.min(n - 2, Math.floor(p))), f = Math.max(0, Math.min(1, p - k));
      const g = 1 - Math.exp((-2 * Math.PI * (cut[k] * (1 - f) + cut[k + 1] * f)) / SR);
      a += g * (x[i] - a);
      b += g * (a - b);
      x[i] = b;
    }
  }
}

// ---- one recording made ready -----------------------------------------------------

// Turns a take into the stored audio and the facts about it.
//   mode 'sus': levelled and looped; 'hit': rings out, ended where it dies away
function prepare(t, mode, maxSec, f0, quieten = false) {
  const cap = Math.round(maxSec * SR);
  let l = t.l, r = t.r, loop = null, n;
  if (mode === 'sus') {
    const keepN = Math.min(l.length, cap + SR);
    [l, r] = level(l.subarray(0, keepN), r.subarray(0, keepN));
    const pl = l.length > cap ? l.subarray(0, cap) : l, pr = l.length > cap ? r.subarray(0, cap) : r;
    loop = findLoop(pl, pr, f0);
    // too short or too uneven to find a matching join: go round its middle with a long blend
    if (!loop && pl.length > SR * 0.6) {
      const secs = pl.length / SR;
      loop = { start: secs * 0.35, end: secs * 0.85, fade: Math.min(0.4, secs * 0.2), eq: true, alike: 0 };
    }
    n = Math.min(l.length, loop ? Math.round(loop.end * SR) + Math.round(SR * 0.05) : cap);
  } else {
    n = Math.min(l.length, cap, ringEnd(l, r));
  }
  const L = Float32Array.from(l.subarray(0, n)), R = Float32Array.from(r.subarray(0, n));
  if (quieten) hush(L, R);
  if (!loop) {
    const fade = Math.min(Math.round(SR * (n < t.l.length ? 0.3 : 0.01)), n >> 1);
    for (let j = 0; j < fade; j++) {
      const g = 0.5 - 0.5 * Math.cos((Math.PI * j) / fade);
      L[n - 1 - j] *= g;
      R[n - 1 - j] *= g;
    }
  }
  let peak = 0, ll = 0, rr = 0, lr = 0;
  for (let j = 0; j < n; j++) {
    const m = Math.max(Math.abs(L[j]), Math.abs(R[j]));
    if (m > peak) peak = m;
    ll += L[j] * L[j];
    rr += R[j] * R[j];
    lr += L[j] * R[j];
  }
  const up = peak > 0 ? 0.92 / peak : 1;
  // two channels that are the same in all but name are stored as one
  const same = lr / Math.sqrt(ll * rr + 1e-30) > 0.97 && Math.min(ll, rr) > 0.6 * Math.max(ll, rr);
  let data;
  if (same) {
    data = new Float32Array(n);
    let pk = 0;
    for (let j = 0; j < n; j++) {
      data[j] = (L[j] + R[j]) * 0.5;
      if (Math.abs(data[j]) > pk) pk = Math.abs(data[j]);
    }
    const u2 = pk > 0 ? 0.92 / pk : 1;
    for (let j = 0; j < n; j++) data[j] *= u2;
  } else {
    data = new Float32Array(n * 2);
    for (let j = 0; j < n; j++) {
      data[2 * j] = L[j] * up;
      data[2 * j + 1] = R[j] * up;
    }
  }
  const ch = same ? 1 : 2;
  // how loud it is: a struck note by its loudest 50 ms, a held one by its level once going
  let loud;
  if (mode === 'sus') {
    const f = Array.from(rmsFrames(data, Math.round(SR * 0.1) * ch)).sort((p, q) => q - p);
    loud = f[Math.floor(f.length * 0.25)] || f[0];
  } else {
    loud = 0;
    for (const v of rmsFrames(data, Math.round(SR * 0.05) * ch)) if (v > loud) loud = v;
    if (!loud) loud = 0.3;
  }
  return { data, ch, n, loop, loud };
}

function zoneOf(id, pr, extra) {
  const { loop, n } = pr;
  return { id, start: 0, loop: !!loop, loopStart: loop ? loop.start : 0, loopEnd: loop ? loop.end : n / SR, fade: loop ? loop.fade : 0.02, eq: loop ? loop.eq : false, seconds: n / SR, ...extra };
}

// Of the takes of one note at different strengths, which to keep (soft to loud,
// at most `most`). A take so quiet in its file that it is mostly hiss is left
// out when there is a louder one.
function pickLayers(dyns, most) {
  let list = [...dyns].sort((a, b) => (a[0].dyn ?? 0) - (b[0].dyn ?? 0));
  while (list.length > 1 && list[0][0].quiet) list.shift();
  if (list.length <= most) return list;
  return most === 2 ? [list[0], list[list.length - 1]] : [list[0], list[list.length >> 1], list[list.length - 1]];
}
const SPLITS = { 1: [[0, 1]], 2: [[0, 0.6], [0.6, 1]], 3: [[0, 0.4], [0.4, 0.72], [0.72, 1]] };
const SOFTER = { 1: [1], 2: [0.8, 1], 3: [0.62, 0.82, 1] };
const LAYER = { 1: ['one'], 2: ['soft', 'loud'], 3: ['soft', 'mid', 'loud'] };

function basePatch(name, reverb, sample, base = defaultPatch()) {
  const d = defaultPatch();
  return normalizePatch({
    ...base,
    name,
    tone: 0,
    gain: 0.5,
    noise: { ...base.noise, level: 0 },
    // the recordings already hold the player's vibrato and shape: nothing is added
    vibrato: { ...d.vibrato, depth: 0 },
    tremolo: { ...d.tremolo, depth: 0 },
    pitch: { env: null, glide: 0 },
    unison: { ...d.unison, voices: 1 },
    velocity: { amp: 0.6, bright: 0.4 },
    filter: { on: true, type: 'lowpass', cutoff: 19000, q: 0.5, keyTrack: 0, envAmount: 0, env: null },
    fx: { reverb, delay: 0, delayTime: 0.3, delayFeedback: 0.35 },
    sample,
  });
}

// ---- building one instrument -----------------------------------------------------

function build(inst) {
  const slug = inst.name.replace(/^Orch /, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const takes = [];
  for (const part of inst.parts) {
    const dir = join(SRC, part.dir);
    if (!existsSync(dir)) {
      console.log(`  missing folder ${part.dir}`);
      continue;
    }
    const mine = [];
    const files = readdirSync(dir).filter((f) => /\.wav$/i.test(f) && (!part.only || part.only.test(f))).map((f) => ({ f, ...parseName(f) }));
    // the takes of each note and strength: all of them where they are played in turn, else the first
    const groups = new Map();
    for (const it of files) {
      it.drum = part.timp ? +it.f.match(/^Timpani(\d)/)[1] : null;
      const key = (part.timp ? `d${it.drum}` : `${it.pc}/${it.nameOct}`) + `/${it.dyn}` + (inst.rr ? `/${it.take}` : '');
      if (!groups.has(key) || it.take < groups.get(key).take) groups.set(key, it);
    }
    for (const it of groups.values()) {
      if (!part.timp && it.pc == null) continue;
      if (inst.rr && it.take > 2) continue;
      let t;
      try {
        t = loadTake(join(dir, it.f));
      } catch {
        console.log(`  unreadable ${it.f}`);
        continue;
      }
      if (t.x.length < SR * 0.08) continue;
      const named = it.pc != null ? it.pc + 12 * (it.nameOct + 1) : 0;
      const pitch = part.timp ? { midi: timpaniRoots()[it.drum], sure: 1 } : part.bars != null ? { midi: barPitch(t.x, named + 12 * part.bars), sure: 1 } : part.bells ? { midi: bellPitch(t.x, named), sure: 1 } : measurePitch(t.x, it.pc, [21, 108]);
      mine.push({ ...it, ...t, root: pitch.midi, sure: pitch.sure, dir: part.dir, part });
    }
    // the folder's octave numbering is the same for every file in it: find how far
    // it is from the true octave, and read again any file that disagrees
    const free = !part.timp && part.bars == null && !part.bells;
    if (free && mine.length) {
      const offs = mine.map((t) => Math.round((Math.round(t.root) - (t.pc + 12 * (t.nameOct + 1))) / 12));
      const count = new Map();
      offs.forEach((o, i) => count.set(o, (count.get(o) || 0) + (mine[i].sure > 0.6 ? 1 : 0.2)));
      const off = [...count.entries()].sort((p0, q) => q[1] - p0[1])[0][0];
      mine.forEach((t, i) => {
        if (offs[i] === off) return;
        const want = t.pc + 12 * (t.nameOct + 1 + off);
        const again = measurePitch(t.x, t.pc, [want, want]);
        console.log(`  ${t.f}: read as ${names(Math.round(t.root))}, the folder says ${names(want)}; using that`);
        t.root = again.midi;
        t.sure = again.sure;
      });
      console.log(`  ${part.dir}: its octave numbers are ${off >= 0 ? '+' : ''}${off} from the real ones`);
      // a recording with no clear pitch to read (a low tremolo, a thud) keeps the note in its name
      for (const t of mine) if (t.sure < 0.5) t.root = Math.round(t.root);
    }
    for (const t of mine) {
      if (part.from != null && Math.round(t.root) < part.from) continue;
      if (part.to != null && Math.round(t.root) > part.to) continue;
      takes.push(t);
    }
  }
  if (!takes.length) return null;

  // per note: its strengths, each with its takes
  const byNote = new Map();
  for (const t of takes) {
    const k = Math.round(t.root);
    if (!byNote.has(k)) byNote.set(k, new Map());
    const d = byNote.get(k);
    if (!d.has(t.dyn)) d.set(t.dyn, []);
    d.get(t.dyn).push(t);
  }
  const notes = [...byNote.keys()].sort((a, b) => a - b);
  const zones = [], audio = [], report = [];
  const target = inst.kind === 'hit' ? 0.3 : 0.2;
  notes.forEach((k, i) => {
    const lo = i === 0 ? 0 : Math.floor((notes[i - 1] + k) / 2) + 1;
    const hi = i === notes.length - 1 ? 127 : Math.floor((k + notes[i + 1]) / 2);
    const layers = pickLayers([...byNote.get(k).values()].map((l) => l.sort((a, b) => a.take - b.take)), inst.kind === 'hit' ? 3 : 2);
    const n = layers.length;
    layers.forEach((list, li) => {
      list.forEach((t, ti) => {
        const pr = prepare(t, inst.kind, inst.max, 440 * Math.pow(2, (t.root - 69) / 12), !!inst.hush);
        const id = `orch-${slug}-${k}-${LAYER[n][li]}${ti ? '-' + (ti + 1) : ''}`;
        zones.push(zoneOf(id, pr, { root: t.root, lo, hi, vlo: SPLITS[n][li][0], vhi: SPLITS[n][li][1], gain: Math.min(inst.kind === 'hit' ? 1.9 : 3, (target * SOFTER[n][li]) / Math.max(pr.loud, 1e-4)) }));
        audio.push({ id, sr: SR, data: pr.data, ch: pr.ch });
        report.push({ k, root: t.root, file: t.f, sure: t.sure, secs: pr.n / SR, loop: pr.loop, held: inst.kind === 'sus', ch: pr.ch });
      });
    });
  });

  // the sine-wave copy, measured from a loud take in the middle of the instrument
  const mid = takes.filter((t) => Math.round(t.root) === notes[notes.length >> 1]).sort((a, b) => (b.dyn ?? 0) - (a.dyn ?? 0))[0];
  let base = defaultPatch();
  try {
    base = analyze(mid.x.subarray(0, Math.min(mid.x.length, SR * 6)), SR, { pitch: Math.round(mid.root), kind: inst.kind === 'sus' ? 'hold' : 'ring' }).patch;
  } catch (e) {
    console.log(`  no sine copy: ${e.message}`);
  }
  const sample = { level: 1, tune: 0, release: inst.release, about: ABOUT, zones };
  if (inst.attack) sample.attack = inst.attack; // a short fade in, to take the bite off the bow
  if (inst.once) sample.once = true;
  return { patch: basePatch(inst.name, inst.reverb, sample, base), audio, report, notes };
}

// ---- the kit ------------------------------------------------------------------------

function buildKit(kit) {
  const dir = join(SRC, kit.dir);
  const all = readdirSync(dir).filter((f) => /\.wav$/i.test(f));
  const zones = [], audio = [], report = [];
  for (const d of kit.drums) {
    const files = all.filter((f) => d.re.test(f)).map((f) => ({ f, ...parseName(f) })).filter((it) => it.take <= (d.roll ? 1 : 2));
    if (!files.length) {
      console.log(`  ${d.name}: no files`);
      continue;
    }
    const byDyn = new Map();
    for (const it of files) {
      let t;
      try {
        t = loadTake(join(dir, it.f));
      } catch {
        continue;
      }
      if (t.x.length < SR * 0.05) continue;
      if (!byDyn.has(it.dyn)) byDyn.set(it.dyn, []);
      byDyn.get(it.dyn).push({ ...it, ...t });
    }
    const layers = pickLayers([...byDyn.values()].map((l) => l.sort((a, b) => a.take - b.take)), 3);
    const n = layers.length;
    const slug = d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');
    layers.forEach((list, li) => {
      list.forEach((t, ti) => {
        const pr = prepare(t, d.roll ? 'sus' : 'hit', d.max, 200, !!d.hush);
        const id = `orch-kit-${d.key}-${slug}-${LAYER[n][li]}${ti ? '-' + (ti + 1) : ''}`;
        const z = zoneOf(id, pr, { name: d.name, root: d.key, lo: d.key, hi: d.key, vlo: SPLITS[n][li][0], vhi: SPLITS[n][li][1], gain: Math.min(d.roll ? 3 : 1.9, ((d.roll ? 0.16 : 0.3) * d.vol * SOFTER[n][li]) / Math.max(pr.loud, 1e-4)) });
        if (!d.roll) z.once = true;
        zones.push(z);
        audio.push({ id, sr: SR, data: pr.data, ch: pr.ch });
        report.push({ k: d.key, root: d.key, file: t.f, sure: 1, secs: pr.n / SR, loop: pr.loop, held: !!d.roll, ch: pr.ch, peak: t.peak });
      });
    });
  }
  const keys = [...new Set(zones.map((z) => z.lo))].sort((a, b) => a - b);
  return { patch: basePatch(kit.name, kit.reverb, { level: 1, tune: 0, release: 0.25, about: ABOUT, kit: true, zones }), audio, report, notes: keys };
}

// ---- run ---------------------------------------------------------------------------

mkdirSync(join(OUT, 'sounds'), { recursive: true });
mkdirSync(join(OUT, 'samples'), { recursive: true });
let total = 0;
for (const inst of [...INSTRUMENTS, KIT]) {
  if (ONLY && !inst.name.toLowerCase().includes(ONLY.toLowerCase())) continue;
  const t0 = Date.now();
  const r = inst.drums ? buildKit(inst) : build(inst);
  if (!r) {
    console.log(`${inst.name}: nothing found`);
    continue;
  }
  let bytes = 0;
  for (const a of r.audio) {
    const text = encodeSample(a);
    bytes += text.length;
    writeFileSync(join(OUT, 'samples', a.id + '.sample.json'), text);
  }
  writeFileSync(join(OUT, 'sounds', inst.name + '.sound.json'), JSON.stringify(r.patch, null, 1));
  total += bytes;
  const unsure = r.report.filter((x) => x.sure < 0.6);
  const loops = r.report.filter((x) => x.held);
  const noLoop = loops.filter((x) => !x.loop);
  const tight = loops.filter((x) => x.loop && !x.loop.eq).length;
  console.log(
    `${inst.name}: ${r.audio.length} recordings (${r.report.filter((x) => x.ch === 2).length} in stereo), ${r.notes.length} ${inst.drums ? 'instruments' : `notes ${names(r.notes[0])}..${names(r.notes[r.notes.length - 1])}`}, ${(bytes / 1e6).toFixed(1)} MB` +
      (loops.length ? `, loops ${loops.length - noLoop.length}/${loops.length} (${tight} join wave for wave; median length ${median(loops.filter((x) => x.loop).map((x) => x.loop.end - x.loop.start)).toFixed(1)} s)` : '') +
      (unsure.length ? `, UNSURE pitch: ${unsure.map((x) => `${x.file}→${names(Math.round(x.root))}`).join(' ')}` : '') +
      (noLoop.length ? `, NO LOOP: ${noLoop.map((x) => x.file).join(' ')}` : '') +
      `  (${((Date.now() - t0) / 1000).toFixed(0)} s)`
  );
  if (process.env.VERBOSE) for (const x of r.report) console.log(`    ${String(x.k).padEnd(4)} ${x.root.toFixed(2)} ${x.secs.toFixed(1)}s ${x.ch === 2 ? 'stereo' : 'mono  '} ${x.loop ? `loop ${x.loop.start.toFixed(2)}-${x.loop.end.toFixed(2)} alike ${x.loop.alike.toFixed(2)}` : ''} ${x.file}`);
}
function median(a) {
  if (!a.length) return 0;
  const s = [...a].sort((p, q) => p - q);
  return s[s.length >> 1];
}
console.log(`total ${(total / 1e6).toFixed(0)} MB`);
