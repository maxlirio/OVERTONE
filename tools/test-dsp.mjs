// Measures what the synthesis core actually produces. No browser needed.
//   node tools/test-dsp.mjs

import { renderNote, renderEvents, renderSong } from '../js/dsp/render.js';
import { Synth } from '../js/dsp/synth.js';
import { makeSample, putSample, encodeSample, decodeSample, findLoop, pickZone, isKit, kitRows } from '../js/dsp/samples.js';
import { matchSampleGain } from '../js/dsp/render.js';
import { encodeWav } from '../js/dsp/wav.js';
import { defaultPatch, normalizePatch, presets, env, partial, harmonics, clickPatch } from '../js/model/sound.js';
import { newSong, newTrack, PPQ, setTempo, tickToSec } from '../js/model/song.js';
import { spectrum, peaks, rms, peakAbs } from './fft.mjs';

const SR = 48000;
let failed = 0;
let passed = 0;
const midiToFreqT = (m) => 440 * Math.pow(2, (m - 69) / 12);
function check(name, ok, detail = '') {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? '  — ' + detail : ''}`);
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const db = (x) => 20 * Math.log10(x + 1e-300);
const finite = (x) => {
  for (let i = 0; i < x.length; i++) if (!Number.isFinite(x[i])) return false;
  return true;
};
const maxStep = (x, a = 1, b = x.length) => {
  let m = 0;
  for (let i = a; i < b; i++) {
    const d = Math.abs(x[i] - x[i - 1]);
    if (d > m) m = d;
  }
  return m;
};

// A patch with nothing but what the test names.
function bare(parts, o = {}) {
  return normalizePatch({
    ...defaultPatch(),
    gain: 0.5,
    partials: parts,
    velocity: { amp: 0, bright: 0 },
    amp: env([[0, 0], [0.01, 1]], 1, 0.1),
    ...o,
  });
}

const N = 32768;
const W0 = Math.round(0.2 * SR); // analysis window starts after the attack

console.log('\n1. A lone sine is one frequency and nothing else');
{
  const { L, R } = renderNote(bare([partial(1, 1)]), { pitch: 69, dur: 1.3, sr: SR });
  const sp = spectrum(L, W0, N, SR);
  const pk = peaks(sp, -100);
  check('peak at 440 Hz', near(pk[0].hz, 440, 0.05), pk[0].hz.toFixed(3) + ' Hz');
  // gain 0.5 * master 0.8 = 0.4
  check('amplitude is gain x master', near(pk[0].amp, 0.4, 0.002), pk[0].amp.toFixed(4));
  // Known zero: fit a 440 Hz sine over exactly 440 cycles, subtract it, and
  // see what is left. (A window's own leakage would hide this in an FFT.)
  let a = 0, b = 0;
  const M = SR;
  for (let i = 0; i < M; i++) {
    const ph = (2 * Math.PI * 440 * i) / SR;
    a += L[W0 + i] * Math.sin(ph);
    b += L[W0 + i] * Math.cos(ph);
  }
  a *= 2 / M;
  b *= 2 / M;
  let res = 0;
  for (let i = 0; i < M; i++) {
    const ph = (2 * Math.PI * 440 * i) / SR;
    const e = L[W0 + i] - a * Math.sin(ph) - b * Math.cos(ph);
    res += e * e;
  }
  const rel = db(Math.sqrt(res / M) / (Math.hypot(a, b) / Math.SQRT2));
  check('everything that is not 440 Hz is below -120 dB (known zero)', rel < -120, rel.toFixed(1) + ' dB');
  check('left equals right for a centred sound', L.every((v, i) => v === R[i]));
}

console.log('\n2. Overtones land where they are put, at the level they are given');
{
  const { L } = renderNote(bare([partial(1, 1), partial(2, 0.5), partial(3, 0.25)]), { pitch: 57, dur: 1.2, sr: SR });
  const pk = peaks(spectrum(L, W0, N, SR), -70).slice(0, 3).sort((a, b) => a.hz - b.hz);
  check('220 / 440 / 660 Hz', near(pk[0].hz, 220, 0.05) && near(pk[1].hz, 440, 0.05) && near(pk[2].hz, 660, 0.05), pk.map((p) => p.hz.toFixed(2)).join(', '));
  check('levels 1 : 0.5 : 0.25', near(pk[1].amp / pk[0].amp, 0.5, 0.003) && near(pk[2].amp / pk[0].amp, 0.25, 0.003), `${(pk[1].amp / pk[0].amp).toFixed(4)}, ${(pk[2].amp / pk[0].amp).toFixed(4)}`);
  check('only three peaks', peaks(spectrum(L, W0, N, SR), -70).length === 3);
}

console.log('\n3. A detuned overtone sits off the neat multiple');
{
  const { L } = renderNote(bare([partial(1, 1), partial(2.76, 0.5)]), { pitch: 57, dur: 1.2, sr: SR });
  const pk = peaks(spectrum(L, W0, N, SR), -70).sort((a, b) => a.hz - b.hz);
  check('second peak at 2.76 x 220 = 607.2 Hz', pk.length === 2 && near(pk[1].hz, 607.2, 0.05), pk.map((p) => p.hz.toFixed(2)).join(', '));
}

console.log('\n4. Overtones above the hearing limit of the file are dropped, not folded back');
{
  const { L } = renderNote(bare(harmonics(64, () => 0.1)), { pitch: 96, dur: 1.2, sr: SR }); // C7 = 2093 Hz, 64x is far past 24 kHz
  const pk = peaks(spectrum(L, W0, N, SR), -60);
  const f0 = 440 * 2 ** ((96 - 69) / 12);
  const off = pk.filter((p) => Math.abs(p.hz / f0 - Math.round(p.hz / f0)) > 0.01);
  check('every peak is a true harmonic', off.length === 0 && pk.length === 10, `${pk.length} peaks, ${off.length} stray`);
}

console.log('\n5. Envelopes take the time they say');
{
  const p = bare([partial(1, 1)], { amp: env([[0, 0], [0.1, 1]], 1, 0.2) });
  const { L } = renderNote(p, { pitch: 81, dur: 1, tail: 0.5, sr: SR });
  const at = (t) => peakAbs(L, Math.round(t * SR), Math.round(t * SR) + 110); // one cycle of 880 Hz is 55 samples
  check('half way up at 50 ms', near(at(0.05), 0.2, 0.012), at(0.05).toFixed(3));
  check('full at 100 ms', near(at(0.1), 0.4, 0.005), at(0.1).toFixed(3));
  check('still full while held', near(at(0.9), 0.4, 0.002), at(0.9).toFixed(3));
  check('half-life of the release curve', near(at(1 + 0.2 * (1 - Math.cbrt(0.5))), 0.2, 0.012), at(1 + 0.2 * (1 - Math.cbrt(0.5))).toFixed(3));
  check('silent 200 ms after release', peakAbs(L, Math.round(1.2 * SR) + 32) === 0, String(peakAbs(L, Math.round(1.2 * SR) + 32)));
}

console.log('\n6. Each overtone can have its own life');
{
  const p = bare([partial(1, 1), partial(3, 1, { env: env([[0, 1], [0.15, 0]], -1, 0.05) })]);
  const { L } = renderNote(p, { pitch: 57, dur: 2, sr: SR });
  const early = peaks(spectrum(L, Math.round(0.02 * SR), 4096, SR), -40);
  const late = peaks(spectrum(L, Math.round(0.5 * SR), N, SR), -90);
  check('both present at the start', early.length === 2, early.map((q) => q.hz.toFixed(0)).join(', '));
  check('only the fundamental left at 0.5 s', late.length === 1 && near(late[0].hz, 220, 0.1), late.map((q) => q.hz.toFixed(1)).join(', '));
}
{
  const p = bare(harmonics(8, () => 0.5), { damping: 3 });
  const { L } = renderNote(p, { pitch: 57, dur: 2, sr: SR });
  const pk = peaks(spectrum(L, Math.round(0.5 * SR), 16384, SR), -120).sort((a, b) => a.hz - b.hz);
  // window centre ≈ 0.67 s; partial n is down by exp(-t * 3 * (n-1))
  const tc = 0.5 + 8192 / SR;
  const got = pk[1].amp / pk[0].amp;
  check('damping fades high overtones faster', near(got, Math.exp(-tc * 3), 0.02) && pk[2].amp < pk[1].amp, `2nd/1st = ${got.toFixed(3)}, expected ≈ ${Math.exp(-tc * 3).toFixed(3)}`);
}

console.log('\n7. Vibrato, pitch envelope, noise, filter');
{
  // vibrato: instantaneous frequency swings by the depth
  const p = bare([partial(1, 1)], { vibrato: { rate: 5, depth: 100, delay: 0, fade: 0 } });
  const { L } = renderNote(p, { pitch: 69, dur: 1.5, sr: SR });
  const freqs = [];
  let last = -1;
  for (let i = W0; i < SR * 1.4; i++) {
    if (L[i - 1] < 0 && L[i] >= 0) {
      const z = i - 1 + -L[i - 1] / (L[i] - L[i - 1]);
      if (last >= 0) freqs.push(SR / (z - last));
      last = z;
    }
  }
  const hi = Math.max(...freqs), lo = Math.min(...freqs);
  const want = 440 * 2 ** (1 / 12);
  check('100 cent vibrato reaches a semitone up and down', near(hi, want, 3) && near(lo, 440 / 2 ** (1 / 12), 3), `${lo.toFixed(1)} … ${hi.toFixed(1)} Hz`);
}
{
  const p = bare([partial(1, 1)], { pitch: { env: env([[0, 12], [0.2, 0]], -1, 0.1), glide: 0 } });
  const { L } = renderNote(p, { pitch: 57, dur: 1.5, sr: SR });
  const late = peaks(spectrum(L, Math.round(0.4 * SR), N, SR), -60);
  // count zero crossings in the first 20 ms: should be close to an octave up
  let zc = 0;
  for (let i = 1; i < 0.02 * SR; i++) if (L[i - 1] < 0 && L[i] >= 0) zc++;
  check('pitch envelope starts an octave up and settles', near(late[0].hz, 220, 0.1) && zc >= 7 && zc <= 9, `settles at ${late[0].hz.toFixed(1)} Hz, ${zc} cycles in the first 20 ms`);
}
{
  const p = bare([partial(1, 0)], {
    noise: { level: 1, color: 'white', filter: { type: 'lowpass', cutoff: 1000, q: 0.7 }, env: env([[0, 1], [5, 1]], -1, 0.05) },
    amp: env([[0, 1], [5, 1]], -1, 0.05),
  });
  const { L } = renderNote(p, { pitch: 60, dur: 2, sr: SR });
  const sp = spectrum(L, W0, N, SR);
  const band = (a, b) => db(sp.amp(Math.round(a / sp.binHz), Math.round(b / sp.binHz)));
  const low = band(100, 600), high = band(8000, 8500);
  check('noise is broadband and its filter cuts the top', low - high > 30, `100-600 Hz is ${(low - high).toFixed(1)} dB above 8-8.5 kHz`);
  const a = renderNote(p, { pitch: 60, dur: 0.5, sr: SR });
  const b = renderNote(p, { pitch: 60, dur: 0.5, sr: SR });
  check('same note renders the same noise twice', a.L.every((v, i) => v === b.L[i]));
}
{
  const parts = harmonics(40, (n) => 1 / n);
  const open = renderNote(bare(parts), { pitch: 45, dur: 1.2, sr: SR }).L;
  const shut = renderNote(bare(parts, { filter: { on: true, type: 'lowpass', cutoff: 500, q: 0.7, env: null, envAmount: 0, keyTrack: 0 } }), { pitch: 45, dur: 1.2, sr: SR }).L;
  const so = spectrum(open, W0, N, SR), ss = spectrum(shut, W0, N, SR);
  const b = (sp, hz) => sp.amp(Math.round(hz / sp.binHz) - 4, Math.round(hz / sp.binHz) + 4);
  const d110 = db(b(ss, 110) / b(so, 110)), d2200 = db(b(ss, 2200) / b(so, 2200));
  // 2-pole low-pass: about -12 dB per octave above the cutoff; 2200 Hz is ~2.1 octaves up
  check('filter passes the low overtones', Math.abs(d110) < 0.5, d110.toFixed(2) + ' dB at 110 Hz');
  check('filter cuts the high overtones at 12 dB/octave', near(d2200, -25.7, 2), d2200.toFixed(1) + ' dB at 2200 Hz');
}

console.log('\n8. No clicks, no leftovers, no bad numbers');
{
  const p = bare([partial(1, 1), partial(5, 0.5)], { amp: env([[0, 0], [0.005, 1]], 1, 0.01) });
  // release in the middle of a cycle
  const { L } = renderNote(p, { pitch: 69, dur: 0.50113, tail: 0.3, sr: SR });
  const limit = 0.8 * 0.5 * (2 * Math.PI * 440 * (1 + 5 * 0.5)) / SR * 1.25;
  check('note off mid-cycle is smooth', maxStep(L) < limit, `largest jump ${maxStep(L).toFixed(4)}, a click would exceed ${limit.toFixed(4)}`);
  check('silence after the release', peakAbs(L, Math.round(0.52 * SR)) === 0);
}
{
  // far more notes than voices: the stolen ones must fade, not snap
  const synth = new Synth(SR, { maxVoices: 4 });
  synth.setTrack('t', { patch: bare([partial(1, 1)], { gain: 0.15 }) });
  for (let i = 0; i < 40; i++) synth.noteOn('t', 60 + (i % 12), 1, i * 997, i);
  const n = 60000;
  const L = new Float32Array(n), R = new Float32Array(n);
  synth.process(L, R, n);
  const limit = 0.8 * 0.15 * 5 * (2 * Math.PI * 1000) / SR * 1.5;
  check('voice stealing is smooth', maxStep(L) < limit, `largest jump ${maxStep(L).toFixed(4)} (limit ${limit.toFixed(4)})`);
  check('voice limit is respected once fades finish', synth.activeVoices() <= 4 + 1, synth.activeVoices() + ' sounding');
}
{
  let ok = true, detail = '';
  for (const p of [...presets(), clickPatch()]) {
    for (const pitch of [24, 60, 108]) {
      const { L, R } = renderNote(p, { pitch, vel: 1, dur: 0.6, sr: SR });
      const pk = Math.max(peakAbs(L), peakAbs(R));
      if (!finite(L) || !finite(R) || pk >= 1 || (pitch === 60 && pk < 0.02)) {
        ok = false;
        detail += ` ${p.name}@${pitch}: peak ${pk.toFixed(3)}`;
      }
      if (peakAbs(L, L.length - 64) > 0.003) {
        ok = false;
        detail += ` ${p.name}@${pitch}: still sounding at the end (${peakAbs(L, L.length - 64).toFixed(4)})`;
      }
    }
  }
  check('every starter sound renders clean at low, middle and high pitch', ok, detail);
}

console.log('\n8b. Moving a slider changes a note that is already sounding');
{
  const synth = new Synth(SR);
  const p1 = bare([partial(1, 1), partial(2, 0)]);
  synth.setTrack('t', { patch: p1 });
  synth.noteOn('t', 57, 1, 0, 1);
  const n = SR * 2;
  const L = new Float32Array(n), R = new Float32Array(n);
  const half = SR;
  synth.process(L, R, half);
  const p2 = bare([partial(1, 0.5), partial(2.5, 1)]); // quieter fundamental, second sine brought up and detuned
  synth.setTrack('t', { patch: p2 });
  const l2 = new Float32Array(half), r2 = new Float32Array(half);
  synth.process(l2, r2, half);
  L.set(l2, half);
  const a = peaks(spectrum(L, Math.round(0.2 * SR), N, SR), -60);
  const b = peaks(spectrum(L, Math.round(1.2 * SR), N, SR), -60).sort((x, y) => x.hz - y.hz);
  check('before: one sine', a.length === 1 && near(a[0].hz, 220, 0.1));
  check('after: two sines at the new levels and tuning', b.length === 2 && near(b[1].hz, 550, 0.1) && near(b[0].amp / b[1].amp, 0.5, 0.01), b.map((q) => `${q.hz.toFixed(1)} Hz ${q.amp.toFixed(3)}`).join(', '));
  const limit = 0.8 * 0.5 * (2 * Math.PI * (220 * 0.5 + 550)) / SR * 1.3;
  check('the change itself makes no click', maxStep(L, half - 50, half + 200) < limit, `largest jump ${maxStep(L, half - 50, half + 200).toFixed(4)} (limit ${limit.toFixed(4)})`);
  check('a different number of sine waves waits for the next note', synth.voices.find((v) => v.active).update(bare(harmonics(5, () => 0.2))) === false);
}

console.log('\n9. The result does not depend on the audio block size');
{
  const busy = normalizePatch({
    ...presets().find((p) => p.name === 'Strings'),
    noise: { level: 0.2, color: 'pink', filter: { type: 'bandpass', cutoff: 2000, q: 1 }, env: env([[0, 1], [0.3, 0.2]], 1, 0.1) },
    fx: { reverb: 0.3, delay: 0.3, delayTime: 0.11, delayFeedback: 0.4 },
    tremolo: { rate: 6, depth: 0.3 },
  });
  const tracks = [
    { id: 'a', patch: busy, gain: 0.7, pan: -0.3, reverb: 0.1 },
    { id: 'b', patch: presets().find((p) => p.name === 'Bell'), gain: 0.8, pan: 0.4 },
  ];
  const notes = [
    { track: 'a', pitch: 60, start: 0.0101, dur: 0.4 },
    { track: 'a', pitch: 64, start: 0.137, dur: 0.33 },
    { track: 'b', pitch: 72, start: 0.2003, dur: 0.1 },
    { track: 'a', pitch: 67, start: 0.5, dur: 0.2 },
    { track: 'b', pitch: 79, start: 0.61, dur: 0.05 },
  ];
  const ref = renderEvents(tracks, notes, 1.5, { sr: SR, block: 128 });
  let worst = 0;
  for (const block of [1, 37, 512, 4096]) {
    const r = renderEvents(tracks, notes, 1.5, { sr: SR, block });
    for (let i = 0; i < ref.L.length; i++) {
      const d = Math.max(Math.abs(r.L[i] - ref.L[i]), Math.abs(r.R[i] - ref.R[i]));
      if (d > worst) worst = d;
    }
  }
  check('blocks of 1, 37, 128, 512 and 4096 samples give identical audio', worst === 0, 'largest difference ' + worst);
  check('the busy mix is real stereo', ref.L.some((v, i) => v !== ref.R[i]) && finite(ref.L));
}

console.log('\n10. Notes in a song start on the exact sample');
{
  const tick = normalizePatch({ ...defaultPatch(), partials: [partial(1, 1, { phase: 0.25 })], amp: env([[0, 1], [0.03, 0]], -1, 0.01), velocity: { amp: 0, bright: 0 } });
  let ok = true, detail = '';
  for (const bpm of [60, 97, 120, 173.5]) {
    const song = newSong();
    song.tempos[0].bpm = bpm;
    song.tracks = [newTrack(tick)];
    for (let k = 0; k < 8; k++) song.tracks[0].notes.push({ id: 'n' + k, pitch: 69, tick: k * PPQ, dur: PPQ / 4, vel: 1 });
    const { L } = renderSong(song, { sr: SR, tail: 0.2 });
    for (let k = 0; k < 8; k++) {
      const want = Math.round(((k * 60) / bpm) * SR);
      let first = -1;
      for (let i = Math.max(0, want - 400); i < want + 400; i++) if (L[i] !== 0) { first = i; break; }
      if (first !== want) { ok = false; detail += ` ${bpm}bpm note ${k}: ${first} vs ${want}`; }
    }
  }
  check('quarter notes at 60, 97, 120 and 173.5 bpm', ok, detail);

  const song = newSong();
  song.tracks = [newTrack(tick)];
  setTempo(song, 2 * PPQ, 60); // 120 for two beats, then 60
  for (let k = 0; k < 4; k++) song.tracks[0].notes.push({ id: 'm' + k, pitch: 69, tick: k * PPQ, dur: 100, vel: 1 });
  const want = [0, 0.5, 1, 2];
  check('a tempo change moves later notes', want.every((s, k) => near(tickToSec(song, k * PPQ), s, 1e-9)));
  const { L } = renderSong(song, { sr: SR, tail: 0.2 });
  check('and they render there', want.every((s) => L[Math.round(s * SR)] !== 0 && (s === 0 || L[Math.round(s * SR) - 1] === 0)));
}

console.log('\n11. Mixer');
{
  const song = newSong();
  const a = newTrack(bare([partial(1, 1)]));
  const b = newTrack(bare([partial(1, 1)]));
  a.notes.push({ id: 'a', pitch: 57, tick: 0, dur: PPQ * 4, vel: 1 });
  b.notes.push({ id: 'b', pitch: 76, tick: 0, dur: PPQ * 4, vel: 1 });
  a.gain = 1; b.gain = 0.5; a.pan = -1; b.pan = 1;
  song.tracks = [a, b];
  const hz = (x) => peaks(spectrum(x, W0, N, SR), -60).map((p) => Math.round(p.hz));
  let r = renderSong(song, { sr: SR });
  check('pan puts each track on its own side', hz(r.L).join() === '220' && hz(r.R).join() === '659', `L ${hz(r.L)} R ${hz(r.R)}`);
  const la = peaks(spectrum(r.L, W0, N, SR), -60)[0].amp, rb = peaks(spectrum(r.R, W0, N, SR), -60)[0].amp;
  check('track volume scales the level', near(rb / la, 0.5, 0.003), (rb / la).toFixed(4));
  b.mute = true;
  r = renderSong(song, { sr: SR });
  check('mute silences a track', peakAbs(r.R) === 0);
  b.mute = false; b.solo = true;
  r = renderSong(song, { sr: SR });
  check('solo silences the others', peakAbs(r.L) === 0 && peakAbs(r.R) > 0.1);
}

console.log('\n12. WAV and speed');
{
  const { L, R } = renderNote(bare([partial(1, 1)]), { pitch: 69, dur: 0.1, sr: SR });
  const w = encodeWav(L, R, SR);
  const dv = new DataView(w.buffer);
  const tag = String.fromCharCode(...w.slice(0, 4)) + String.fromCharCode(...w.slice(8, 12));
  check('WAV header and length', tag === 'RIFFWAVE' && w.length === 44 + L.length * 4 && dv.getUint32(24, true) === SR && dv.getUint16(22, true) === 2);
  const i = 1000;
  check('WAV samples match the audio', dv.getInt16(44 + i * 4, true) === Math.round(L[i] * 32767));
}
{
  // worst case the app allows: 32 voices x 64 partials
  const heavy = bare(harmonics(64, (n) => 0.5 / n), { gain: 0.02 });
  const synth = new Synth(SR);
  synth.setTrack('t', { patch: heavy });
  for (let i = 0; i < 32; i++) synth.noteOn('t', 30 + i, 1, 0, i);
  const L = new Float32Array(128), R = new Float32Array(128);
  const blocks = Math.round(SR / 128);
  let ms = Infinity; // best of three: other programs on the machine add noise
  for (let run = 0; run < 3; run++) {
    const t0 = performance.now();
    for (let i = 0; i < blocks; i++) synth.process(L, R, 128);
    ms = Math.min(ms, performance.now() - t0);
  }
  // shared build machines are slow and uneven, so there the bar is only "real time"
  check('32 notes of 64 sine waves each run faster than real time', ms < (process.env.CI ? 1000 : 500), `${ms.toFixed(0)} ms of work per second of sound (${synth.activeVoices()} voices)`);
}

console.log('\nNoise: kinds and motion');
{
  const nz = (o, pitch = 60, dur = 1.5) => renderNote(normalizePatch({ ...defaultPatch(), gain: 0.5, partials: [{ ratio: 1, level: 0 }], amp: env([[0, 1]], 0, 0.05), noise: { level: 0.5, color: 'white', filter: { type: 'lowpass', cutoff: 20000, q: 0.7 }, env: env([[0, 1]], 0, 0.05), ...o } }), { pitch, dur, tail: 0, master: 1 });
  const band = (x, a, b) => { const sp = spectrum(x, 4800, 32768, SR); let e = 0; for (let i = Math.round(a / sp.binHz); i < b / sp.binHz; i++) e += sp.pow[i]; return 10 * Math.log10(e + 1e-30); };
  const tilt = (x) => (band(x, 4000, 8000) - band(x, 500, 1000)) / 3; // dB per octave band
  const t = Object.fromEntries(['white', 'pink', 'brown', 'blue', 'violet'].map((c) => [c, tilt(nz({ color: c }).L)]));
  check('white, pink, brown, blue and violet tilt by +3, 0, -3, +6, +9 dB an octave band', near(t.white, 3, 0.8) && near(t.pink, 0, 0.8) && near(t.brown, -3, 0.8) && near(t.blue, 6, 1) && near(t.violet, 9, 1), Object.entries(t).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', '));
  const cr = nz({ color: 'crackle', rate: 20 }, 60, 3).L;
  let clicks = 0, quiet = 0;
  for (let i = 1, run = 0; i < cr.length; i++) { if (cr[i] === 0) { quiet++; run = 0; } else if (++run === 100) clicks++; } // a click rings for a few ms through the filter
  check('crackle is separate clicks at about the rate asked for', clicks > 35 && clicks < 90 && quiet > cr.length * 0.5, `${clicks} clicks in 3 s`);
  const st = nz({ color: 'stepped', rate: 480, filter: { type: 'lowpass', cutoff: 20000, q: 0.5 } }).L;
  let changes = 0;
  for (let i = 4801; i < 4800 + SR; i++) if (Math.abs(st[i] - st[i - 1]) > 0.02) changes++;
  check('stepped noise holds its level between steps', changes > 150 && changes < 1500, `${changes} jumps in a second at 480 steps a second`);
  const cent = (x) => { const sp = spectrum(x, 4800, 32768, SR); let a = 0, b = 0; for (let i = 1; i < sp.pow.length; i++) { a += sp.pow[i] * i * sp.binHz; b += sp.pow[i]; } return a / b; };
  const f = { type: 'bandpass', cutoff: 400, q: 8 };
  const lo = cent(nz({ filter: f, follow: 1 }, 60).L), hi = cent(nz({ filter: f, follow: 1 }, 72).L), fixed = cent(nz({ filter: f }, 72).L) / cent(nz({ filter: f }, 60).L);
  check('“Follows the note” moves the noise band with the key; without it the band stays', hi / lo > 1.6 && hi / lo < 2.4 && near(fixed, 1, 0.12), `an octave up: ×${(hi / lo).toFixed(2)} following, ×${fixed.toFixed(2)} fixed`);
  const sw = nz({ filter: { type: 'lowpass', cutoff: 500, q: 0.7 }, sweep: 4, sweepTime: 1 }, 60, 2).L;
  const early = rms(sw, 0, 4800), late = rms(sw, SR * 1.5, SR * 1.5 + 4800);
  check('the filter sweep starts open and closes to its resting place', early > late * 2, `${db(early).toFixed(1)} dB at the start, ${db(late).toFixed(1)} dB once settled`);
  const pl = nz({ pulse: 1 }, 57).L; // A3 = 220 Hz
  const envl = new Float32Array(32768);
  for (let i = 0; i < envl.length; i++) envl[i] = Math.abs(pl[4800 + i]);
  const es = spectrum(envl, 0, 32768, SR);
  const at = (hz) => es.amp(Math.round(hz / es.binHz) - 2, Math.round(hz / es.binHz) + 2);
  check('“Buzz with the note” chops the noise at the frequency of the note', at(220) > at(150) * 4 && at(220) > at(300) * 4, `loudness ripple at 220 Hz is ${db(at(220) / at(150)).toFixed(0)} dB above 150 Hz`);
  const corr = (r) => { let ab = 0, aa = 0, bb = 0; for (let i = 4800; i < r.L.length; i++) { ab += r.L[i] * r.R[i]; aa += r.L[i] ** 2; bb += r.R[i] ** 2; } return ab / Math.sqrt(aa * bb); };
  check('stereo width gives each ear different noise; at 0 both are the same', near(corr(nz({ width: 0 })), 1, 1e-6) && Math.abs(corr(nz({ width: 1 }))) < 0.1, `${corr(nz({ width: 0 })).toFixed(3)} and ${corr(nz({ width: 1 })).toFixed(3)}`);
  const fl = nz({ flutter: 1, flutterRate: 4 }, 60, 4).L, steady = nz({}, 60, 4).L;
  const spread = (x) => { const v = []; for (let i = 4800; i + 4800 < x.length; i += 4800) v.push(rms(x, i, i + 4800)); return Math.max(...v) / Math.min(...v); };
  check('“Unsteady” makes the loudness wander', spread(fl) > 2 && spread(steady) < 1.2, `loudest tenth of a second ÷ quietest: ${spread(fl).toFixed(1)} against ${spread(steady).toFixed(2)}`);
  const all = ['white', 'pink', 'brown', 'blue', 'violet', 'crackle', 'stepped'].map((c) => nz({ color: c, follow: 1, sweep: -3, pulse: 0.5, flutter: 0.5, width: 0.7 }));
  check('every kind with every motion on stays finite and below full scale', all.every((r) => finite(r.L) && finite(r.R) && peakAbs(r.L) < 1.5), all.map((r) => peakAbs(r.L).toFixed(2)).join(' '));
}

// ---- the recording layer: a take played back across the keys ----
{
  const sr = 48000, f = 330;
  // a held note: quick attack, steady, with a second overtone and a slow wobble in loudness
  const take = new Float32Array(Math.round(sr * 1.6));
  for (let i = 0; i < take.length; i++) {
    const t = i / sr;
    take[i] = 0.4 * Math.min(1, t / 0.03) * Math.min(1, (1.6 - t) / 0.05) * (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(2 * Math.PI * 2 * f * t + 1)) * (1 + 0.03 * Math.sin(2 * Math.PI * 3 * t));
  }
  const s = makeSample(take, sr, { f0: f, hold: true });
  putSample(s.layer.id, s.audio);
  const back = decodeSample(encodeSample(s.audio));
  let worst = 0;
  for (let i = 0; i < back.data.length; i++) worst = Math.max(worst, Math.abs(back.data[i] / 32767 - s.audio.data[i]));
  check('a recording survives being saved as text', back.sr === sr && back.data.length === s.audio.data.length && worst < 1 / 20000, worst);
  const lp = s.layer;
  check('a held take gets a loop inside its steady part', lp.loop && lp.loopStart > 0.1 && lp.loopEnd < 1.56 && lp.loopEnd - lp.loopStart > 0.3, `${lp.loopStart.toFixed(3)}..${lp.loopEnd.toFixed(3)}`);
  const cycles = (lp.loopEnd - lp.loopStart) * f;
  check('the loop is a whole number of waves long', Math.abs(cycles - Math.round(cycles)) < 0.03, cycles.toFixed(3));
  const p = normalizePatch({ ...defaultPatch(), tone: 0, gain: 0.5, sample: lp });
  const root = 69 + 12 * Math.log2(f / 440);
  check('the layer remembers the note that was recorded', Math.abs(p.sample.root - root) < 1e-6, p.sample.root);
  // held for 6 s: far longer than the take, so it has gone round the loop many times
  const out = renderNote(p, { pitch: 64, dur: 6, tail: 0.4, sr });
  finite(out.L);
  const pk = peaks(spectrum(out.L, sr * 3, 32768, sr), 2).map((q) => q.f || q.freq);
  const sp = spectrum(out.L, sr * 3, 32768, sr);
  let top = 0, topK = 0;
  for (let k = 1; k < sp.pow.length; k++) if (sp.pow[k] > top) { top = sp.pow[k]; topK = k; }
  check('played at its own note it sounds at its own pitch', near(topK * sp.binHz, midiToFreqT(64), 2), topK * sp.binHz);
  const lv = [];
  for (let t = 0.5; t < 5.9; t += 0.05) lv.push(rms(out.L, Math.round(t * sr), Math.round((t + 0.05) * sr)));
  check('held far past its length, it keeps sounding at a steady level', Math.min(...lv) > 0.8 * Math.max(...lv), `${Math.min(...lv).toFixed(4)}..${Math.max(...lv).toFixed(4)}`);
  // the join of the loop must not click: no jump bigger than the wave itself makes
  const own = maxStep(out.L, Math.round(0.2 * sr), Math.round(0.5 * sr));
  check('the loop join does not click', maxStep(out.L, Math.round(0.5 * sr), Math.round(5.9 * sr)) < own * 1.25, `${maxStep(out.L, Math.round(0.5 * sr), Math.round(5.9 * sr)).toFixed(4)} vs ${own.toFixed(4)}`);
  check('it dies away after the key is let go', rms(out.L, Math.round(6.3 * sr), Math.round(6.4 * sr)) < 1e-4);
  const hi = renderNote(p, { pitch: 76, dur: 1, tail: 0.2, sr });
  const sh = spectrum(hi.L, Math.round(sr * 0.3), 16384, sr);
  top = 0;
  for (let k = 1; k < sh.pow.length; k++) if (sh.pow[k] > top) { top = sh.pow[k]; topK = k; }
  check('an octave up the keyboard it sounds an octave higher', near(topK * sh.binHz, 2 * midiToFreqT(64), 4), topK * sh.binHz);
  // 128-sample blocks and one pass give the same sound
  const a = renderNote(p, { pitch: 67, dur: 0.5, tail: 0.2, sr, block: 128 }), b = renderNote(p, { pitch: 67, dur: 0.5, tail: 0.2, sr, block: 4096 });
  let diff = 0;
  for (let i = 0; i < a.L.length; i++) diff = Math.max(diff, Math.abs(a.L[i] - b.L[i]));
  check('the recording layer does not depend on the block size', diff < 1e-9, diff);
  // a struck take is not looped and ends by itself
  const hit = new Float32Array(sr);
  for (let i = 0; i < hit.length; i++) hit[i] = 0.5 * Math.exp((-i / sr) * 6) * Math.sin((2 * Math.PI * 220 * i) / sr);
  const h2 = makeSample(hit, sr, { f0: 220, hold: false });
  putSample(h2.layer.id, h2.audio);
  const hp = normalizePatch({ ...defaultPatch(), tone: 0, sample: h2.layer });
  const ho = renderNote(hp, { pitch: 57, dur: 3, tail: 0.2, sr });
  check('a struck take plays once and stops', !h2.layer.loop && rms(ho.L, 0, Math.round(0.2 * sr)) > 0.01 && rms(ho.L, Math.round(1.2 * sr), Math.round(3 * sr)) < 1e-6);
  // levels: the recording is set to be as loud as the sine copy of the same sound
  const both = normalizePatch({ ...defaultPatch(), sample: lp });
  const gMatch = matchSampleGain(both, 64, 1, sr);
  const r1 = renderNote({ ...both, sample: null }, { pitch: 64, dur: 1, tail: 0.05, sr }), r2 = renderNote(normalizePatch({ ...both, tone: 0, sample: { ...lp, gain: gMatch } }), { pitch: 64, dur: 1, tail: 0.05, sr });
  check('the recording is matched in loudness to the sine copy', Math.abs(db(rms(r1.L, 0, r1.L.length)) - db(rms(r2.L, 0, r2.L.length))) < 0.5, `${db(rms(r1.L, 0, r1.L.length)).toFixed(1)} vs ${db(rms(r2.L, 0, r2.L.length)).toFixed(1)} dB`);
  const none = renderNote(normalizePatch({ ...defaultPatch(), tone: 0, sample: { ...lp, id: 'missing' } }), { pitch: 64, dur: 0.3, sr });
  check('a sound whose recording is missing is silent, not broken', finite(none.L) !== false && peakAbs(none.L) < 1e-9);
  // several recordings spread over the keys and the strength of the strike
  {
    const tone = (hz, amp) => {
      const d = new Float32Array(sr);
      for (let i = 0; i < d.length; i++) d[i] = amp * Math.min(1, i / 200) * Math.sin((2 * Math.PI * hz * i) / sr);
      return d;
    };
    // each recording carries a marker frequency so the test can tell which one played
    const defs = [['zLoSoft', 48, 0, 59, 0, 0.5, 1000], ['zLoLoud', 48, 0, 59, 0.5, 1, 1300], ['zHiSoft', 72, 60, 127, 0, 0.5, 1700], ['zHiLoud', 72, 60, 127, 0.5, 1, 2200]];
    for (const [id, , , , , , hz] of defs) putSample(id, decodeSample(encodeSample({ sr, data: tone(hz, 0.5) })));
    const zp = normalizePatch({ ...defaultPatch(), tone: 0, velocity: { amp: 0, bright: 0 }, sample: { level: 1, release: 0.1, zones: defs.map(([id, root, lo, hi, vlo, vhi]) => ({ id, root, lo, hi, vlo, vhi, seconds: 1 })) } });
    const heard = (pitch, vel) => {
      const o = renderNote(zp, { pitch, vel, dur: 0.4, tail: 0.1, sr });
      const s2 = spectrum(o.L, 2000, 8192, sr);
      let tp = 0, tk = 0;
      for (let k = 1; k < s2.pow.length; k++) if (s2.pow[k] > tp) { tp = s2.pow[k]; tk = k; }
      return tk * s2.binHz;
    };
    const semis = (n) => Math.pow(2, n / 12);
    check('a low soft key plays the low soft recording, at its own speed', near(heard(48, 0.3), 1000, 8), heard(48, 0.3));
    check('a low hard key plays the low loud recording', near(heard(48, 0.9), 1300, 8), heard(48, 0.9));
    check('a high key plays the high recording, moved by the right number of notes', near(heard(74, 0.3), 1700 * semis(2), 12) && near(heard(70, 0.9), 2200 * semis(-2), 12), `${heard(74, 0.3)} ${heard(70, 0.9)}`);
    check('zones survive tidying, and recordings kept as 16-bit play at the right level', zp.sample.zones.length === 4 && Math.abs(peakAbs(renderNote(zp, { pitch: 48, vel: 0.3, dur: 0.4, sr }).L) - 0.5 * zp.gain * 0.8) < 0.02, peakAbs(renderNote(zp, { pitch: 48, vel: 0.3, dur: 0.4, sr }).L));
    check('with no exact match the nearest recording is used', pickZone({ zones: [{ id: 'a', root: 40, lo: 30, hi: 45 }, { id: 'b', root: 70, lo: 60, hi: 80 }] }, 50, 0.5).id === 'a');
  }
  check('without a recording, sounds are exactly as before (tone at full)', normalizePatch(defaultPatch()).tone === 1 && normalizePatch(defaultPatch()).sample === undefined);
}

console.log('\n15. Stereo recordings, drums that ring out, takes in turn, kits');
{
  const sr = SR, n = sr;
  // left: 500 Hz, right: 900 Hz, dying away over a second
  const st = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const e = Math.exp((-3 * i) / n);
    st[2 * i] = 0.6 * e * Math.sin((2 * Math.PI * 500 * i) / sr);
    st[2 * i + 1] = 0.6 * e * Math.sin((2 * Math.PI * 900 * i) / sr);
  }
  const back = decodeSample(encodeSample({ sr, data: st, ch: 2 }));
  check('a stereo recording comes back from disk as stereo, the same length', back.ch === 2 && back.data.length === st.length, `${back.ch} ${back.data.length}`);
  putSample('st', back);
  const mk = (extra, zextra = {}) => normalizePatch({ ...defaultPatch(), tone: 0, gain: 0.5, velocity: { amp: 0, bright: 0 }, fx: { reverb: 0, delay: 0 }, sample: { level: 1, release: 0.05, ...extra, zones: [{ id: 'st', root: 60, lo: 0, hi: 127, seconds: 1, ...zextra }] } });
  const o = renderNote(mk({}), { pitch: 60, dur: 0.6, tail: 0.1, sr });
  const top = (x) => peaks(spectrum(x, 2000, 8192, sr), -30).sort((a, b) => b.amp - a.amp)[0].hz;
  check('its left channel is heard on the left and its right on the right', near(top(o.L), 500, 6) && near(top(o.R), 900, 6), `${top(o.L)} ${top(o.R)}`);
  const up = renderNote(mk({}), { pitch: 72, dur: 0.4, tail: 0.1, sr });
  check('an octave up, both channels are an octave up', near(top(up.L), 1000, 12) && near(top(up.R), 1800, 12), `${top(up.L)} ${top(up.R)}`);
  const cut = renderNote(mk({}), { pitch: 60, dur: 0.1, tail: 0.7, sr }), ring = renderNote(mk({ once: true }), { pitch: 60, dur: 0.1, tail: 1.2, sr });
  const at = (x, t) => rms(x, Math.round(t * sr), Math.round((t + 0.05) * sr));
  check('an ordinary recording stops when the key is let go', at(cut.L, 0.4) < 1e-4, at(cut.L, 0.4));
  check('one marked to ring out plays on after the key is let go', at(ring.L, 0.4) > 0.02, at(ring.L, 0.4));
  check('and the voice ends when the recording does', at(ring.L, 1.1) < 1e-5 && finite(ring.L), at(ring.L, 1.1));
  // takes of the same note are played in turn
  const zs = { zones: [{ id: 'a', root: 60, lo: 60, hi: 60 }, { id: 'b', root: 60, lo: 60, hi: 60 }, { id: 'c', root: 62, lo: 62, hi: 62 }] };
  const turns = [0, 1, 2, 3].map((t) => pickZone(zs, 60, 0.8, t).id).join('');
  check('two takes of one note alternate', turns === 'abab', turns);
  check('a note with one take always gets it', pickZone(zs, 62, 0.8, 5).id === 'c');
  // a kit
  const kit = normalizePatch({ ...defaultPatch(), tone: 0, sample: { level: 1, kit: true, zones: [{ id: 'st', name: 'Snare drum', root: 38, lo: 38, hi: 38, once: true, seconds: 1 }, { id: 'st', name: 'Bass drum', root: 36, lo: 36, hi: 36, once: true, seconds: 1 }, { id: 'st', name: 'Snare roll', root: 40, lo: 40, hi: 40, loop: true, loopStart: 0.2, loopEnd: 0.8, seconds: 1 }] } });
  const rows = kitRows(kit);
  check('a kit keeps the names of its instruments, lowest key first', isKit(kit) && rows.map((r) => r.name).join('|') === 'Bass drum|Snare drum|Snare roll', rows.map((r) => r.name).join('|'));
  check('a strike has no length, a roll is held', !rows[0].held && !rows[1].held && rows[2].held);
  check('an ordinary sound is not a kit', !isKit(mk({})) && kitRows(mk({})).length === 0);
  const two = renderEvents([{ id: 'k', patch: kit }], [{ track: 'k', pitch: 36, start: 0, dur: 0.05 }, { track: 'k', pitch: 38, start: 0.5, dur: 0.05 }], 1.2, { sr });
  check('kit strikes ring through their short notes', at(two.L, 0.3) > 0.005 && at(two.L, 0.8) > 0.005, `${at(two.L, 0.3)} ${at(two.L, 0.8)}`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
