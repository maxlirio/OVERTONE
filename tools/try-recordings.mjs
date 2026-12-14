// Optional check against real instrument recordings (not part of npm test: it
// needs audio files and ffmpeg). Rebuilds each file and reports how close the
// copy is.   node tools/try-recordings.mjs file1.wav file2.aif ...
// A file name ending in a note (…_C5.wav, …-E2.aif) is compared with what was heard.

import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { writeFileSync } from 'node:fs';
import { analyze } from '../js/dsp/analyze.js';
import { renderNote } from '../js/dsp/render.js';
import { encodeWav } from '../js/dsp/wav.js';
import { spectrum } from './fft.mjs';

const SR = 48000;
const NAMES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const noteIn = (name) => {
  const m = name.match(/([A-G])(#?)(-?\d)(?=[^A-Za-z0-9#]*\.[a-z]+$)/);
  return m ? NAMES[m[1]] + (m[2] ? 1 : 0) + 12 * (+m[3] + 1) : null;
};
const bands = (s, t1) => {
  const out = [];
  for (let t = 0; t + 4096 / SR < t1; t += 0.05) {
    const sp = spectrum(s, Math.round(t * SR), 4096, SR);
    const row = [];
    for (let b = 0; b < 24; b++) {
      const lo = 60 * Math.pow(2, b / 3), hi = 60 * Math.pow(2, (b + 1) / 3);
      let e = 0;
      for (let k = Math.max(1, Math.round(lo / sp.binHz)); k <= Math.min(sp.pow.length - 1, Math.round(hi / sp.binHz)); k++) e += sp.pow[k];
      row.push(e);
    }
    out.push(row);
  }
  return out;
};
const alike = (a, b) => {
  const ta = Math.max(...a.flat()), tb = Math.max(...b.flat());
  let err = 0, n = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) for (let j = 0; j < 24; j++) {
    const va = Math.max(-60, 10 * Math.log10(a[i][j] / ta + 1e-12)), vb = Math.max(-60, 10 * Math.log10(b[i][j] / tb + 1e-12));
    if (va > -40 || vb > -40) {
      err += Math.abs(va - vb);
      n++;
    }
  }
  return err / Math.max(1, n);
};

const outDir = process.env.OUT || null;
for (const file of process.argv.slice(2)) {
  let raw;
  try {
    raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    console.log(`${basename(file)}: could not be read`);
    continue;
  }
  const x = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength >> 2);
  const t0 = performance.now();
  let r;
  try {
    r = analyze(x, SR, { name: basename(file) });
  } catch (e) {
    console.log(`${basename(file)}: ${e.message}`);
    continue;
  }
  const ms = performance.now() - t0;
  const i = r.info;
  const dur = Math.min(i.seconds, 6);
  const y = renderNote(r.patch, { pitch: i.midi, vel: 1, dur: i.hold ? dur * 0.8 : dur, sr: SR, master: 1 }).L;
  // line the original up with the copy (it was trimmed inside analyze)
  let pk = 0;
  for (const v of x) pk = Math.max(pk, Math.abs(v));
  let s = 0;
  while (s < x.length && Math.abs(x[s]) < pk * 0.03) s++;
  const xs = x.subarray(Math.max(0, s - 240));
  const span = Math.min(xs.length, y.length) / SR;
  const d = alike(bands(xs, span), bands(y, span));
  const want = noteIn(basename(file));
  const okNote = want == null ? '' : want === i.midi ? ' note ok' : ` NOTE ${i.midi} (file says ${want})`;
  console.log(`${basename(file).padEnd(34)} ${i.f0.toFixed(1).padStart(7)} Hz${okNote}  ${i.onMultiples ? 'multiples' : 'free     '} ${i.hold ? 'holds' : 'rings'}  ${String(i.overtones).padStart(2)} overtones  noise ${i.noise.toFixed(2)}${i.noiseWanted > 1 ? ` (wanted ${i.noiseWanted.toFixed(1)})` : ''}  sines carry ${(i.explained * 100).toFixed(0)}%${i.vibrato ? `  vibrato ${i.vibrato.toFixed(0)}c` : ''}${i.stiffness > 1e-5 ? `  stiff ${i.stiffness.toFixed(5)}` : ''}  copy off by ${d.toFixed(1)} dB  (${ms.toFixed(0)} ms)`);
  if (outDir) {
    writeFileSync(`${outDir}/${basename(file)}.copy.wav`, Buffer.from(encodeWav(y, y, SR)));
    writeFileSync(`${outDir}/${basename(file)}.sound.json`, JSON.stringify(r.patch));
  }
}
