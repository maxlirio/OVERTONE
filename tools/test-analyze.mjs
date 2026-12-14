// Rebuild-from-a-recording, checked against signals whose make-up is known:
// first plain maths (no code shared with the analysis), then the app's own
// starter sounds, rendered and rebuilt, comparing the copy with the original.

import { analyze, fitCurve } from '../js/dsp/analyze.js';
import { findSound, trimTake } from '../js/dsp/trim.js';
import { renderNote } from '../js/dsp/render.js';
import { presets, normalizePatch, defaultPatch, partial, env, harmonics, bodyPreset } from '../js/model/sound.js';
import { Body, bodyResponse } from '../js/dsp/body.js';
import { spectrum, peaks } from './fft.mjs';

const SR = 48000;
let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? '  — ' + detail : ''}`);
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const cents = (a, b) => 1200 * Math.log2(a / b);
function rand(seed) {
  let s = seed | 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 2147483648 - 1;
  };
}
// sum of sines, each { f, a, tau (decay seconds, 0 = steady) }, with an attack ramp
function tones(list, seconds, { attack = 0.004, noise = 0, lead = 0.05, fadeOut = 0 } = {}) {
  const n = Math.round((seconds + lead) * SR);
  const x = new Float32Array(n);
  const r = rand(7);
  const n0 = Math.round(lead * SR);
  for (let i = n0; i < n; i++) {
    const t = (i - n0) / SR;
    let v = 0;
    for (const p of list) v += p.a * (p.tau ? Math.exp(-t / p.tau) : 1) * Math.sin(2 * Math.PI * p.f * t + (p.ph || 0));
    let g = Math.min(1, t / attack);
    if (fadeOut && t > seconds - fadeOut) g *= (seconds - t) / fadeOut;
    x[i] = v * g + noise * r() * g;
  }
  return x;
}
// loudness of one frequency around time t, by direct correlation
function toneAt(x, f, t, win = 0.04) {
  const a = Math.max(0, Math.round((t - win / 2) * SR)), b = Math.min(x.length, Math.round((t + win / 2) * SR));
  let re = 0, im = 0, w = 0;
  for (let i = a; i < b; i++) {
    const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - a)) / (b - a));
    re += x[i] * h * Math.cos((2 * Math.PI * f * i) / SR);
    im -= x[i] * h * Math.sin((2 * Math.PI * f * i) / SR);
    w += h;
  }
  return (2 * Math.hypot(re, im)) / w;
}
const db = (v) => 20 * Math.log10(Math.max(v, 1e-12));
const time = (fn) => {
  const t = performance.now();
  const r = fn();
  return [r, performance.now() - t];
};

console.log('\nRebuild from a recording: known signals');
{
  // a plucked-string-like note: 12 exact multiples of 196 Hz, higher ones fade faster
  const f0 = 196;
  const list = Array.from({ length: 12 }, (_, i) => ({ f: f0 * (i + 1), a: 0.3 / (i + 1), tau: 1.2 / (1 + i * 0.5), ph: i }));
  const x = tones(list, 3);
  const [{ patch, info }, ms] = time(() => analyze(x, SR));
  check('hears G3 (196 Hz)', info.midi === 55 && near(info.f0, 196, 0.05), `${info.f0.toFixed(3)} Hz, note ${info.midi}`);
  check('says it rings out and sits on exact multiples', !info.hold && info.onMultiples);
  const worst = Math.max(...patch.partials.slice(0, 12).map((p, i) => Math.abs(cents(p.ratio, i + 1))));
  check('all 12 overtones tuned within 1 cent', patch.partials.length === 12 && worst < 1, `${patch.partials.length} found, worst ${worst.toFixed(2)} cents`);
  check('no noise invented for a clean tone', patch.noise.level === 0, 'noise ' + patch.noise.level);
  // play the rebuilt sound and compare each overtone with the original over time
  const y = renderNote(patch, { pitch: 55, vel: 1, dur: 3, tail: 0.1, sr: SR, master: 1 }).L;
  const scale = toneAt(x, f0, 0.05 + 0.1) / toneAt(y, f0, 0.1);
  let worstDb = 0, where = '';
  for (let h = 1; h <= 8; h++) for (const t of [0.05, 0.2, 0.5, 1, 1.5]) {
    const a = toneAt(x, f0 * h, 0.05 + t), b = toneAt(y, f0 * h, t) * scale;
    if (a < 0.002) continue; // below -44 dB of the loudest: not audible in the mix
    const d = Math.abs(db(a) - db(b));
    if (d > worstDb) {
      worstDb = d;
      where = `overtone ${h} at ${t}s`;
    }
  }
  check('rebuilt overtones follow the originals within 1.5 dB over time', worstDb < 1.5, `worst ${worstDb.toFixed(2)} dB (${where})`);
  check('a 3 second note is measured in under 3 s', ms < 3000, ms.toFixed(0) + ' ms');
}
{
  // stiff string (piano-like): overtones pushed sharp by B = 0.0004
  const f0 = 130.81, B = 0.0004;
  const list = Array.from({ length: 20 }, (_, i) => ({ f: f0 * (i + 1) * Math.sqrt(1 + B * (i + 1) ** 2), a: 0.3 / (i + 1), tau: 2 / (1 + i * 0.3) }));
  const { patch, info } = analyze(tones(list, 3), SR);
  const worst = Math.max(...patch.partials.slice(0, 20).map((p, i) => Math.abs(cents(p.ratio, (i + 1) * Math.sqrt(1 + B * (i + 1) ** 2) / Math.sqrt(1 + B)))));
  check('stretched (piano-like) overtones are followed off their multiples', patch.partials.length >= 20 && worst < 1.5, `${patch.partials.length} found, worst ${worst.toFixed(2)} cents; overtone 20 at ${patch.partials[19] ? patch.partials[19].ratio.toFixed(3) : '-'}x`);
  check('stiffness measured', near(info.stiffness, B, 0.00008), info.stiffness.toFixed(5));
}
{
  // a bell: components nowhere near multiples
  const ratios = [0.56, 0.92, 1.19, 1.71, 2, 2.74, 3, 3.76, 4.07];
  const list = ratios.map((r, i) => ({ f: 440 * r, a: 0.25 / (1 + i * 0.3), tau: 3 / (1 + i * 0.6) }));
  const { patch, info } = analyze(tones(list, 5), SR, { pitch: 69 });
  const got = patch.partials.map((p) => p.ratio);
  const worst = Math.max(...ratios.map((r) => Math.min(...got.map((g) => Math.abs(cents(g, r))))));
  check('a bell is recognised as not sitting on multiples', !info.onMultiples);
  check('all 9 bell components found within 1 cent', got.length === 9 && worst < 1, `${got.length} found: ${got.map((g) => g.toFixed(3)).join(' ')}; worst ${worst.toFixed(2)} cents`);
}
{
  // a held note with breath: 5 steady multiples of 523.25 Hz plus hiss, then released
  const list = [1, 0.4, 0.15, 0.06, 0.03].map((a, i) => ({ f: 523.25 * (i + 1), a: a * 0.4 }));
  const x = tones(list, 2, { attack: 0.06, noise: 0.03, fadeOut: 0.15 });
  const { patch, info } = analyze(x, SR);
  check('a steady note is given a hold point', info.hold && patch.amp.sustain >= 0, `hold at point ${patch.amp.sustain} of ${patch.amp.points.length}`);
  const lv = patch.partials.slice(0, 5).map((p) => p.level);
  check('overtone strengths 1 : 0.4 : 0.15 : 0.06 : 0.03', [1, 0.4, 0.15, 0.06, 0.03].every((v, i) => near(lv[i], v, 0.02 + v * 0.06)), lv.map((v) => v.toFixed(3)).join(' '));
  check('the hiss goes to the noise layer, not to fake overtones', patch.noise.level > 0 && patch.partials.filter((p) => p.level > 0).length <= 6, `noise ${patch.noise.level.toFixed(3)}, ${patch.partials.filter((p) => p.level > 0).length} overtones`);
  const y = renderNote(patch, { pitch: 72, vel: 1, dur: 1.2, tail: 0, sr: SR, master: 1 }).L;
  // signal-to-noise of the copy against the original, measured the same way on both
  const snr = (s, off) => {
    const tone = toneAt(s, 523.25, off + 0.8, 0.2);
    const sp = spectrum(s, Math.round((off + 0.5) * SR), 16384, SR);
    let e = 0, k = 0;
    for (let b = Math.round(3400 / sp.binHz); b < Math.round(9000 / sp.binHz); b++) {
      e += sp.pow[b];
      k++;
    }
    return db(tone) - 10 * Math.log10(e / k);
  };
  const want = snr(x, 0.05), got = snr(y, 0);
  check('breath level in the copy within 4 dB of the recording', Math.abs(want - got) < 4, `tone above hiss: recording ${want.toFixed(1)} dB, copy ${got.toFixed(1)} dB`);
  check('attack time kept (60 ms)', near(patch.amp.points.find((p) => p.v > 0.9)?.t ?? 9, 0.06, 0.025), patch.amp.points.map((p) => `${p.t.toFixed(3)}:${p.v.toFixed(2)}`).join(' '));
  check('release measured (150 ms fade)', patch.amp.release > 0.08 && patch.amp.release < 0.5, patch.amp.release.toFixed(3) + ' s');
}
{
  // vibrato: 6 Hz, +-30 cents, on a 10-overtone 330 Hz tone
  const n = Math.round(2.5 * SR);
  const x = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    ph += (2 * Math.PI * 330 * Math.pow(2, (30 / 1200) * Math.sin(2 * Math.PI * 6 * t))) / SR;
    let v = 0;
    for (let h = 1; h <= 10; h++) v += (0.3 / h) * Math.sin(h * ph);
    x[i] = v * Math.min(1, t / 0.05) * Math.min(1, (2.5 - t) / 0.1);
  }
  const { patch, info } = analyze(x, SR);
  check('vibrato found: 6 Hz, 30 cents', near(patch.vibrato.rate, 6, 0.4) && near(patch.vibrato.depth, 30, 5), `${patch.vibrato.rate.toFixed(2)} Hz, ${patch.vibrato.depth} cents`);
  const lv = patch.partials.slice(0, 10).map((p, i) => p.level * (i + 1));
  check('the wobble does not smear the high overtones (levels still 1/n)', patch.partials.length >= 10 && lv.every((v) => near(v, 1, 0.12)), lv.map((v) => v.toFixed(2)).join(' '));
  check('pitch is the centre of the wobble', Math.abs(cents(info.f0, 330)) < 4, info.f0.toFixed(2) + ' Hz');
}
{
  // white noise burst: nothing to turn into overtones
  const r = rand(3);
  const x = new Float32Array(Math.round(0.4 * SR));
  for (let i = 0; i < x.length; i++) x[i] = r() * 0.5 * Math.exp(-i / (0.06 * SR));
  const { patch, info } = analyze(x, SR);
  check('pure noise becomes a noise sound with no overtones', info.overtones === 0 && patch.noise.level > 0.5, `${info.overtones} overtones, noise ${patch.noise.level.toFixed(2)}`);
  const y = renderNote(patch, { pitch: info.midi, vel: 1, dur: 0.4, tail: 0, sr: SR, master: 1 }).L;
  const e = (s, a, b) => Math.sqrt(s.slice(Math.round(a * SR), Math.round(b * SR)).reduce((q, v) => q + v * v, 0));
  const want = e(x, 0.1, 0.15) / e(x, 0.0, 0.05), got = e(y, 0.1, 0.15) / e(y, 0.0, 0.05);
  check('and fades at the same speed', Math.abs(db(want) - db(got)) < 3, `100 ms in: recording ${db(want).toFixed(1)} dB, copy ${db(got).toFixed(1)} dB`);
}

console.log('\nRebuild from a recording: the starter sounds, rendered then rebuilt');
{
  // how alike two sounds are: loudness in 24 frequency bands x time slices
  const bands = (s, t0, t1) => {
    const out = [];
    const N = 4096;
    for (let t = t0; t + N / SR < t1; t += 0.05) {
      const sp = spectrum(s, Math.round(t * SR), N, SR);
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
    // scale-free: correlation of band levels (in dB, floored 60 dB below the peak)
    const top = (m) => Math.max(...m.flat());
    const ta = top(a), tb = top(b);
    const va = [], vb = [];
    for (let i = 0; i < Math.min(a.length, b.length); i++) for (let j = 0; j < 24; j++) {
      va.push(Math.max(-60, 10 * Math.log10(a[i][j] / ta + 1e-12)));
      vb.push(Math.max(-60, 10 * Math.log10(b[i][j] / tb + 1e-12)));
    }
    let err = 0, n = 0;
    for (let i = 0; i < va.length; i++) if (va[i] > -40 || vb[i] > -40) {
      err += Math.abs(va[i] - vb[i]);
      n++;
    }
    return err / Math.max(1, n);
  };
  const cases = [
    ['Organ', 57, 1.5, 3],
    ['Pluck', 57, 2.5, 3],
    ['Bell', 69, 4, 3],
    ['Flute', 72, 1.5, 3.5],
    ['Electric piano', 60, 3, 3],
    ['Kick', 36, 0.4, 5],
    ['Snare', 50, 0.3, 10], // a noisy drum whose tone also slides: the weakest case
    ['Hi-hat', 60, 0.1, 5],
  ];
  for (const [name, pitch, dur, limit] of cases) {
    const src = { ...presets().find((p) => p.name === name) };
    src.fx = { ...src.fx, reverb: 0, delay: 0 };
    src.tremolo = { ...src.tremolo, depth: 0 };
    const a = renderNote(src, { pitch, vel: 1, dur, sr: SR, master: 0.3 }).L; // quiet enough that the output limiter stays out of it
    let out;
    try {
      out = analyze(a, SR);
    } catch (e) {
      check(`${name}: rebuilt`, false, String(e.stack || e));
      continue;
    }
    const b = renderNote(out.patch, { pitch: out.info.midi, vel: 1, dur, sr: SR, master: 1 }).L;
    const span = Math.min(a.length, b.length) / SR;
    const d = alike(bands(a, 0, span), bands(b, 0, span));
    const i = out.info;
    check(`${name}: copy within ${limit} dB of the original on average, across frequency and time`, d < limit && (i.overtones === 0 || Math.abs(i.midi - pitch) % 12 === 0), `${d.toFixed(2)} dB; heard note ${i.midi} (${pitch}), ${i.overtones} overtones, ${i.hold ? 'holds' : 'rings'}, noise ${i.noise.toFixed(2)}${i.slides ? ', pitch slide' : ''}${i.vibrato ? ', vibrato' : ''}`);
  }
}

console.log('\nCurve fitting');
{
  const ts = Array.from({ length: 500 }, (_, i) => i * 0.004);
  const vs = ts.map((t) => (t < 0.02 ? t / 0.02 : Math.exp(-(t - 0.02) / 0.4)));
  const pts = fitCurve(ts, vs, { maxPts: 8, tol: 0.02 });
  const e = new (await import('../js/dsp/envelope.js')).Env({ points: pts, sustain: -1, release: 0.1 });
  const worst = Math.max(...ts.map((t, i) => Math.abs(e.raw(t) - vs[i])));
  check('a sharp attack and natural fade fit in 8 points within 4%', pts.length <= 8 && worst < 0.04, `${pts.length} points, worst error ${worst.toFixed(3)}`);
}

console.log('\nBody resonances');
{
  const patch = normalizePatch({ ...defaultPatch(), gain: 0.02, partials: harmonics(40, () => 0.1), amp: env([[0, 1]], 0, 0.05), velocity: { amp: 0, bright: 0 }, body: { on: true, amount: 1, peaks: [{ freq: 1000, gain: 12, q: 5 }] } });
  const off = structuredClone(patch);
  off.body.on = false;
  const N = 16384;
  const A = renderNote(patch, { pitch: 33, dur: 1, tail: 0, sr: SR, master: 1 }).L; // 55 Hz: overtones every 55 Hz
  const B = renderNote(off, { pitch: 33, dur: 1, tail: 0, sr: SR, master: 1 }).L;
  const lv = (s, f) => toneAt(s, f, 0.6, 0.3);
  const gain = (f) => db(lv(A, f)) - db(lv(B, f));
  const trim = -6; // half of the 12 dB boost is taken back overall
  check('a 12 dB peak at 1 kHz lifts 990 Hz by 12 dB (less the level trim)', near(gain(990), 12 + trim, 0.4), gain(990).toFixed(2) + ' dB');
  check('and leaves 110 Hz and the top alone', near(gain(110), trim, 0.3) && near(gain(55 * 40), trim + bodyResponse(patch.body, 2200), 0.3) && bodyResponse(patch.body, 8000) < 0.1, `${gain(110).toFixed(2)}, ${gain(55 * 40).toFixed(2)} dB`);
  check('the drawn curve matches what is heard', near(bodyResponse(patch.body, 990), gain(990) - trim, 0.3) && near(bodyResponse(patch.body, 1210), gain(1210) - trim, 0.3), `drawn ${bodyResponse(patch.body, 990).toFixed(2)} dB`);
  const hi = renderNote(patch, { pitch: 57, dur: 1, tail: 0, sr: SR, master: 1 }).L, hiOff = renderNote(off, { pitch: 57, dur: 1, tail: 0, sr: SR, master: 1 }).L;
  const g2 = db(toneAt(hi, 880, 0.6, 0.3)) - db(toneAt(hiOff, 880, 0.6, 0.3));
  check('the peak stays at 1 kHz when a different note is played', near(g2, bodyResponse(patch.body, 880) + trim, 0.4), `880 Hz on A3: ${g2.toFixed(2)} dB`);
  const half = structuredClone(patch);
  half.body.amount = 0.5;
  const H2 = renderNote(half, { pitch: 33, dur: 1, tail: 0, sr: SR, master: 1 }).L;
  check('Amount 0.5 halves the boost', near(db(lv(H2, 990)) - db(lv(B, 990)), 6 - 3, 0.4), (db(lv(H2, 990)) - db(lv(B, 990))).toFixed(2) + ' dB');
  check('off is exactly the plain sound', renderNote(normalizePatch({ ...off, body: { on: false, amount: 1, peaks: bodyPreset('Violin') } }), { pitch: 33, dur: 0.2, sr: SR }).L.every((v, i) => v === renderNote(off, { pitch: 33, dur: 0.2, sr: SR }).L[i]));
  const voiced = structuredClone(patch);
  voiced.body.peaks = bodyPreset('Voice: ah');
  const V = renderNote(voiced, { pitch: 45, dur: 0.6, tail: 0.5, sr: SR, master: 1 }).L;
  check('five strong peaks stay stable and die away after the note', V.every(Number.isFinite) && Math.max(...V.slice(-2000).map(Math.abs)) < 1e-4 && Math.max(...V.map(Math.abs)) < 1.01, `peak ${Math.max(...V.map(Math.abs)).toFixed(3)}`);
  check('old sound files with no body still load', normalizePatch({ name: 'x', partials: [{ ratio: 1, level: 1 }] }).body.on === false);
}

console.log('\nManual recipes');
{
  const { recipes, SOURCES, drawbars, plucked } = await import('../js/model/recipes.js');
  const all = recipes();
  let ok = true, detail = '';
  const names = new Set();
  for (const r of all) {
    const p = r.patch();
    names.add(p.name);
    const same = JSON.stringify(normalizePatch(p)) === JSON.stringify(p);
    const high = /Glock|Hi-hat|Cowbell/.test(r.name) ? 81 : /Kick|Timpani|Cello|bass/.test(r.name) ? 36 : 57;
    for (const pitch of [high - 12, high, high + 12]) {
      const hold = p.amp.sustain >= 0 ? 1 : 0.4;
      const { L, R } = renderNote(p, { pitch, vel: 1, dur: hold, sr: SR });
      let pk = 0;
      for (let i = 0; i < L.length; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
      const tail = Math.max(...Array.from(L.slice(-64), Math.abs));
      if (!same || !L.every(Number.isFinite) || pk < 0.03 || pk > 0.97 || tail > 0.004) {
        ok = false;
        detail += ` ${r.name}@${pitch}: peak ${pk.toFixed(3)}, end ${tail.toFixed(4)}${same ? '' : ', not normal'};`;
      }
    }
    for (const k of r.sources) if (!SOURCES[k]) {
      ok = false;
      detail += ` ${r.name}: no source ${k};`;
    }
    if (!r.why || r.steps.length < 3) {
      ok = false;
      detail += ` ${r.name}: thin text;`;
    }
  }
  check(`all ${all.length} recipes are valid sounds that play clean at three pitches and cite a source`, ok && names.size === all.length && all.length >= 20, detail);
  const d = drawbars('888000000');
  check('drawbars: 88 8000 000 is the first three bars full, the rest off', d[0].level === 1 && d[1].level === 1 && d[2].level === 1 && d.slice(3).every((q) => q.level === 0) && d[0].ratio === 0.5 && d[1].ratio === 1.5 && d[2].ratio === 1);
  check('drawbars: each step is 3 dB', near(20 * Math.log10(drawbars('400000000')[0].level), -12, 0.01));
  const pl = plucked(20, 0.2);
  check('plucking a fifth of the way along silences overtones 5, 10, 15, 20', [5, 10, 15, 20].every((n) => pl[n - 1].level === 0) && pl[0].level === 1 && pl[1].level > 0.3);
  const bell = all.find((r) => r.name === 'Risset bell').patch();
  const y = renderNote(bell, { pitch: 69, vel: 1, dur: 3, sr: SR, master: 0.5 }).L;
  // the doubled lowest partial: 0.56 x 440 = 246.4 Hz and 247.4 Hz -> one beat a second
  const lv = [0.5, 1.0, 1.5, 2.0].map((t) => toneAt(y, 246.9, t, 0.12));
  check('Risset bell: the doubled low partial beats once a second (loud, quiet, loud, quiet at half-second steps)', (lv[1] > 2 * lv[0] && lv[1] > 2 * lv[2] && lv[3] > 2 * lv[2]) || (lv[0] > 2 * lv[1] && lv[2] > 2 * lv[1] && lv[2] > 2 * lv[3]), lv.map((v) => v.toFixed(4)).join(' '));
}

// ---- a microphone take: find the note inside the quiet ----
{
  const sr = 48000, x = new Float32Array(sr * 4);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
  for (let i = 0; i < x.length; i++) x[i] = 0.002 * rnd(); // room hiss
  const a = sr * 1.0, b = sr * 2.5;
  for (let i = a; i < b; i++) x[i] += 0.4 * Math.exp(-(i - a) / sr) * Math.sin((2 * Math.PI * 330 * (i - a)) / sr);
  const f = findSound(x, sr);
  check('a take is cut to start just before the note', f.start <= a && f.start >= a - sr * 0.06, (f.start / sr).toFixed(3));
  check('and to end just after it', f.end >= b - sr * 0.02 && f.end <= b + sr * 0.12, (f.end / sr).toFixed(3));
  const cut = trimTake(x, sr, f);
  check('the cut ends are faded to nothing', cut[0] === 0 && cut[cut.length - 1] === 0 && cut.length === f.end - f.start);
  const { info } = analyze(cut, sr);
  check('the trimmed take is heard as its note', Math.abs(info.f0 - 330) < 1, info.f0);
  const quiet = findSound(x.subarray(0, a - 100), sr);
  check('a take with only hiss in it counts as nothing heard', quiet.end === quiet.start, `${quiet.start} ${quiet.end} peak ${quiet.peak.toFixed(4)}`);
  // a note that rings out: the tail is kept well down into the quiet
  const y = new Float32Array(sr * 5);
  for (let i = 0; i < y.length; i++) y[i] = 0.0005 * rnd();
  for (let i = sr * 0.5; i < y.length; i++) y[i] += 0.5 * Math.exp((-(i - sr * 0.5) / sr) * 2) * Math.sin((2 * Math.PI * 220 * i) / sr);
  const g = findSound(y, sr);
  check('a ringing note keeps its tail down to 40 dB below its start', (g.end - g.start) / sr > 2.2, ((g.end - g.start) / sr).toFixed(2));
  const steady = new Float32Array(sr).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / sr));
  const s = findSound(steady, sr);
  check('a take with no quiet in it is kept whole', s.start === 0 && s.end === steady.length);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
