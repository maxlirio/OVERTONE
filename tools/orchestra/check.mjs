// Plays every built orchestra sound through the real synth and measures it:
// is each key in tune, does a held note stay steady as it goes round its loop,
// is the instrument even from bottom to top, does anything clip.
//
//   node tools/orchestra/check.mjs <pack folder> [name filter]

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeSample, putSample } from '../../js/dsp/samples.js';
import { normalizePatch } from '../../js/model/sound.js';
import { renderNote } from '../../js/dsp/render.js';
import { spectrum } from '../fft.mjs';

const [PACK, ONLY] = process.argv.slice(2);
const SR = 48000;
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const rms = (x, a, b) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, b - a));
};
// cents between the played pitch and the wanted one, by sliding the wave over itself
function centsOff(x, at, f) {
  const W = Math.round(SR * 0.1);
  const k = Math.max(1, Math.min(10, Math.floor((SR * 0.04) / (SR / f))));
  let best = -2, bestD = 0;
  for (let d = -60; d <= 60; d += 1) {
    const lag = (SR / (f * Math.pow(2, d / 1200))) * k, i0 = Math.floor(lag), fr = lag - i0;
    let dot = 0, ea = 0, eb = 0;
    for (let i = 0; i < W; i++) {
      const a = x[at + i], b = x[at + i + i0] * (1 - fr) + x[at + i + i0 + 1] * fr;
      dot += a * b;
      ea += a * a;
      eb += b * b;
    }
    const c = dot / Math.sqrt(ea * eb + 1e-20);
    if (c > best) {
      best = c;
      bestD = d;
    }
  }
  return { cents: bestD, alike: best };
}

// cents off for a struck note: its strongest overtone near where the note
// (times mult) should be. Bars ring at the note, a tubular bell an octave above.
function struckCents(x, f, mult) {
  const N = 16384;
  if (x.length < N + 2400) return null;
  const sp = spectrum(x, 2400, N, SR), want = f * mult;
  let bk = 0, bp = -1;
  for (let k = Math.floor(want / 1.05 / sp.binHz); k <= Math.ceil((want * 1.05) / sp.binHz); k++) if (sp.pow[k] > bp) {
    bp = sp.pow[k];
    bk = k;
  }
  const a = Math.log(sp.pow[bk - 1] + 1e-30), c = Math.log(sp.pow[bk] + 1e-30), d = Math.log(sp.pow[bk + 1] + 1e-30);
  return Math.round(1200 * Math.log2(((bk + (0.5 * (a - d)) / (a - 2 * c + d || 1)) * sp.binHz) / want));
}
const louder = (o) => (rms(o.L, 0, o.L.length) >= rms(o.R, 0, o.R.length) ? o.L : o.R);
const peakOf = (o) => {
  let pk = 0;
  for (let i = 0; i < o.L.length; i++) pk = Math.max(pk, Math.abs(o.L[i]), Math.abs(o.R[i]));
  return pk;
};

let bad = 0;
for (const f of readdirSync(join(PACK, 'sounds')).sort()) {
  if (ONLY && !f.toLowerCase().includes(ONLY.toLowerCase())) continue;
  const patch = normalizePatch(JSON.parse(readFileSync(join(PACK, 'sounds', f), 'utf8')));
  patch.fx.reverb = 0;
  const zones = patch.sample.zones;
  let stereo = 0;
  for (const z of zones) {
    const a = decodeSample(readFileSync(join(PACK, 'samples', z.id + '.sample.json'), 'utf8'));
    if (a.ch === 2) stereo++;
    putSample(z.id, a);
  }
  const name = f.replace('.sound.json', '');
  const flags = [];
  const mid = (z) => (z.vlo + z.vhi) / 2 + (z.vhi >= 1 ? 0.2 : 0);
  if (patch.sample.kit) {
    // every instrument of the kit at every strength: does it sound, how loud, does it clip
    const seen = new Set(), lines = [];
    let turn = 0;
    for (const z of zones) {
      const key = `${z.lo}/${z.vlo}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const o = renderNote(patch, { pitch: z.lo, vel: Math.min(1, mid(z)), dur: z.loop ? 2 : 0.1, tail: z.loop ? 0.5 : Math.min(3, z.seconds), sr: SR });
      const pk = peakOf(o);
      if (pk > 0.98) flags.push(`${z.name} clips (${pk.toFixed(2)})`);
      if (pk < 0.01) flags.push(`${z.name} is silent`);
      lines.push({ name: z.name, key: z.lo, vlo: z.vlo, pk });
    }
    const rows = new Map();
    for (const l of lines) rows.set(l.name, [...(rows.get(l.name) || []), l.pk.toFixed(2)]);
    console.log(`${name.padEnd(26)} ${String(zones.length).padStart(3)} rec (${stereo} stereo), ${rows.size} instruments; peak soft→loud: ` + [...rows.entries()].map(([n, v]) => `${n} ${v.join('/')}`).join(', ') + (flags.length ? `   <-- ${flags.join('; ')}` : ''));
    if (flags.length) bad++;
    continue;
  }
  const held = zones.some((z) => z.loop);
  const mult = /tubular/i.test(name) ? 2 : 1;
  const levels = [], tunes = [], bumps = [], peaks = [], notes = [], seen = new Set(), used = [];
  for (const z of zones) {
    const key = `${z.lo}/${z.vlo}`;
    if (seen.has(key)) continue; // other takes of the same note
    seen.add(key);
    used.push(z);
    const vel = Math.min(1, mid(z));
    const pitch = Math.round(z.root);
    const dur = held ? 7 : 1.2;
    const o = renderNote(patch, { pitch, vel, dur, tail: 0.3, sr: SR });
    const x = louder(o);
    const pk = peakOf(o);
    peaks.push(pk);
    if (held) {
      levels.push(Math.hypot(rms(o.L, SR * 1, SR * 6.5), rms(o.R, SR * 1, SR * 6.5)));
      // steadiness: loudness in 100 ms steps between 0.6 s and 6.7 s
      const lv = [];
      for (let t = 0.6; t < 6.7; t += 0.1) lv.push(Math.hypot(rms(o.L, Math.round(t * SR), Math.round((t + 0.25) * SR)), rms(o.R, Math.round(t * SR), Math.round((t + 0.25) * SR))));
      const lo = Math.min(...lv), hi = Math.max(...lv);
      bumps.push(20 * Math.log10(hi / Math.max(lo, 1e-9)));
      // vibrato swings the pitch, so read it at several moments and take the middle
      const reads = (/timpani/i.test(name) ? [] : [1.0, 1.7, 2.6, 3.4, 4.3, 5.2, 6.1]).map((t) => centsOff(x, Math.round(SR * t), hz(pitch))).filter((t) => t.alike > 0.5).map((t) => t.cents).sort((p, q) => p - q);
      tunes.push(reads.length ? reads[reads.length >> 1] : null);
    } else {
      levels.push(pk);
      // a kettledrum's overtones crowd its note too closely for this reading: its tuning is set when it is built
      if (/timpani/i.test(name)) tunes.push(null);
      else if (patch.sample.once) tunes.push(struckCents(x, hz(pitch), mult));
      else {
        const t = centsOff(x, Math.round(SR * 0.06), hz(pitch));
        tunes.push(t.alike > 0.5 ? t.cents : null);
      }
    }
    notes.push(pitch);
  }
  const db = (v) => 20 * Math.log10(v + 1e-12);
  // evenness is judged within each strength separately
  const lvDb = levels.map(db), layer = used.map((z) => z.vlo * 10 + z.vhi);
  const meanOf = (l) => {
    const v = lvDb.filter((_, i) => layer[i] === l);
    return v.length ? v.reduce((p, q) => p + q, 0) / v.length : 0;
  };
  const mean = meanOf(Math.max(...layer));
  const spread = Math.max(...lvDb.map((v, i) => Math.abs(v - meanOf(layer[i]))));
  const tuned = tunes.filter((t) => t != null), worstTune = tuned.length ? Math.max(...tuned.map(Math.abs)) : 0;
  const worstBump = bumps.length ? Math.max(...bumps) : 0;
  if (worstTune > 12) flags.push(`out of tune by up to ${worstTune} cents at ${notes[tunes.findIndex((t) => t != null && Math.abs(t) === worstTune)]}`);
  if (Math.max(...peaks) > 0.98) flags.push(`clips (${Math.max(...peaks).toFixed(2)})`);
  if (held && worstBump > 6) flags.push(`unsteady when held: ${bumps.map((b, i) => (b > 6 ? `${notes[i]}:${b.toFixed(0)}dB` : '')).filter(Boolean).join(' ')}`);
  if (spread > 4) flags.push(`uneven by ${spread.toFixed(1)} dB`);
  if (patch.vibrato.depth > 0 || patch.tremolo.depth > 0 || patch.pitch.env) flags.push('adds its own vibrato or pitch bend to the recordings');
  if (flags.length) bad++;
  console.log(
    `${name.padEnd(26)} ${String(zones.length).padStart(3)} rec (${stereo} stereo)  tune ±${String(worstTune).padStart(2)} ct (${tuned.length}/${tunes.length} read)  level ${mean.toFixed(1)} dB ±${spread.toFixed(1)}  peak ${Math.max(...peaks).toFixed(2)}` +
      (held ? `  held: worst wobble ${worstBump.toFixed(1)} dB, median ${[...bumps].sort((a, b) => a - b)[bumps.length >> 1].toFixed(1)}` : '') +
      (flags.length ? `   <-- ${flags.join('; ')}` : '')
  );
}
console.log(bad ? `${bad} with something to look at` : 'all clean');
