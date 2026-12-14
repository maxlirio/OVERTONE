// Recordings that a sound plays back (the "Recording" layer). A patch only holds
// the recording's id and how to play it; the audio itself lives here, so patches
// stay small. Pure JS: the same bank exists in the page, the AudioWorklet and Node.

const bank = new Map(); // id -> { sr, data, ch, scale }; with ch 2 the data goes left, right, left, right …

export function putSample(id, s) {
  // data is Float32 (-1..1) or Int16 (as stored on disk, half the memory)
  if (id && s && s.data && s.data.length) bank.set(id, { sr: s.sr || 48000, data: s.data, ch: s.ch === 2 ? 2 : 1, scale: s.data instanceof Int16Array ? 1 / 32767 : 1 });
}
export function getSample(id) {
  return bank.get(id) || null;
}
export function hasSample(id) {
  return bank.has(id);
}

// ---- storing as text (16-bit, base64) ---------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const REV = new Uint8Array(128);
for (let i = 0; i < 64; i++) REV[B64.charCodeAt(i)] = i;

export function encodeSample(s) {
  const n = s.data.length, bytes = new Uint8Array(n * 2), k16 = s.data instanceof Int16Array ? 1 : 32767;
  for (let i = 0; i < n; i++) {
    const v = Math.max(-32768, Math.min(32767, Math.round(s.data[i] * k16)));
    bytes[i * 2] = v & 255;
    bytes[i * 2 + 1] = (v >> 8) & 255;
  }
  const parts = [];
  for (let i = 0; i < bytes.length; i += 3 * 4096) {
    let str = '';
    const end = Math.min(bytes.length, i + 3 * 4096);
    for (let j = i; j < end; j += 3) {
      const a = bytes[j], b = j + 1 < end ? bytes[j + 1] : 0, c = j + 2 < end ? bytes[j + 2] : 0;
      str += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)] + (j + 1 < end ? B64[((b & 15) << 2) | (c >> 6)] : '=') + (j + 2 < end ? B64[c & 63] : '=');
    }
    parts.push(str);
  }
  return JSON.stringify(s.ch === 2 ? { sr: s.sr, ch: 2, pcm16: parts.join('') } : { sr: s.sr, pcm16: parts.join('') });
}

export function decodeSample(text) {
  const o = typeof text === 'string' ? JSON.parse(text) : text;
  const str = o.pcm16 || '';
  let len = (str.length >> 2) * 3;
  if (str.endsWith('==')) len -= 2;
  else if (str.endsWith('=')) len -= 1;
  const bytes = new Uint8Array(len);
  let k = 0;
  for (let i = 0; i + 3 < str.length; i += 4) {
    const a = REV[str.charCodeAt(i)], b = REV[str.charCodeAt(i + 1)], c = REV[str.charCodeAt(i + 2)], d = REV[str.charCodeAt(i + 3)];
    if (k < len) bytes[k++] = (a << 2) | (b >> 4);
    if (k < len) bytes[k++] = ((b & 15) << 4) | (c >> 2);
    if (k < len) bytes[k++] = ((c & 3) << 6) | d;
  }
  const data = new Int16Array(len >> 1);
  for (let i = 0; i < data.length; i++) {
    const v = bytes[i * 2] | (bytes[i * 2 + 1] << 8);
    data[i] = v >= 32768 ? v - 65536 : v;
  }
  return o.ch === 2 ? { sr: o.sr || 48000, data, ch: 2 } : { sr: o.sr || 48000, data };
}

// ---- making a playable recording out of a take ------------------------------

export const MAX_SAMPLE_SECONDS = 8;

// Where a held note can go round and round without the join being heard: a
// stretch of the steady part whose end lines up, wave for wave, with its start.
// Returns { start, end } in seconds, or null if the take is too short to loop.
export function findLoop(x, sr, f0) {
  const dur = x.length / sr;
  if (dur < 0.35) return null;
  const period = f0 > 20 ? sr / f0 : sr * 0.01;
  // the steady part: after the attack has settled, before the end falls away
  const hop = Math.round(sr * 0.01), frames = Math.floor(x.length / hop);
  const rms = new Float32Array(frames);
  let top = 0;
  for (let f = 0; f < frames; f++) {
    let s = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) s += x[i] * x[i];
    rms[f] = Math.sqrt(s / hop);
    if (rms[f] > top) top = rms[f];
  }
  let a = 0;
  while (a < frames && rms[a] < top * 0.6) a++;
  let b = frames - 1;
  while (b > a && rms[b] < top * 0.5) b--;
  let from = Math.max(a * hop + Math.round(sr * 0.12), Math.round(x.length * 0.2));
  let to = Math.min((b + 1) * hop - Math.round(sr * 0.06), Math.round(x.length * 0.94));
  if (to - from < Math.max(sr * 0.12, period * 8)) {
    from = Math.round(x.length * 0.25);
    to = Math.round(x.length * 0.9);
    if (to - from < Math.max(sr * 0.08, period * 6)) return null;
  }
  // slide the end over two periods and keep the place where the wave after it
  // looks most like the wave after the start
  const W = Math.min(Math.round(Math.max(period * 4, sr * 0.02)), x.length - to - 1, to - from);
  if (W < 16) return { start: from / sr, end: to / sr };
  let best = to, bestC = -Infinity;
  const span = Math.round(period * 2);
  let ea = 0;
  for (let i = 0; i < W; i++) ea += x[from + i] * x[from + i];
  for (let e = to - span; e <= to; e++) {
    if (e + W >= x.length || e <= from) continue;
    let dot = 0, eb = 0;
    for (let i = 0; i < W; i++) {
      dot += x[from + i] * x[e + i];
      eb += x[e + i] * x[e + i];
    }
    const c = dot / Math.sqrt(ea * eb + 1e-20);
    if (c > bestC) {
      bestC = c;
      best = e;
    }
  }
  return { start: from / sr, end: best / sr };
}

// A sound's recordings: one, or several spread over the keyboard and over how
// hard a key is struck (each with lo..hi keys and vlo..vhi strength).
export function zonesOf(sm) {
  return sm ? (Array.isArray(sm.zones) && sm.zones.length ? sm.zones : [sm]) : [];
}

// The recording to play for a key and a strength. Where several fit equally
// (other takes of the same note), turn picks between them, so a note played
// again and again does not sound like a machine.
export function pickZone(sm, pitch, vel, turn = 0) {
  const zs = zonesOf(sm);
  if (zs.length <= 1) return zs[0] || null;
  let best = null, bestD = Infinity, ties = 0;
  for (const z of zs) {
    const lo = z.lo != null ? z.lo : 0, hi = z.hi != null ? z.hi : 127;
    const vlo = z.vlo != null ? z.vlo : 0, vhi = z.vhi != null ? z.vhi : 1;
    // inside its keys and strength: distance 0; otherwise how far outside
    const dk = pitch < lo ? lo - pitch : pitch > hi ? pitch - hi : 0;
    const dv = vel < vlo ? vlo - vel : vel > vhi ? vel - vhi : 0;
    const d = dk * 10 + dv * 5 + Math.abs((z.root != null ? z.root : 60) - pitch) * 0.001;
    if (d < bestD - 1e-9) {
      bestD = d;
      best = z;
      ties = 1;
    } else if (d < bestD + 1e-9) ties++;
  }
  if (ties > 1) {
    let k = ((turn % ties) + ties) % ties;
    for (const z of zs) {
      const lo = z.lo != null ? z.lo : 0, hi = z.hi != null ? z.hi : 127;
      const vlo = z.vlo != null ? z.vlo : 0, vhi = z.vhi != null ? z.vhi : 1;
      const dk = pitch < lo ? lo - pitch : pitch > hi ? pitch - hi : 0;
      const dv = vel < vlo ? vlo - vel : vel > vhi ? vel - vhi : 0;
      const d = dk * 10 + dv * 5 + Math.abs((z.root != null ? z.root : 60) - pitch) * 0.001;
      if (d < bestD + 1e-9 && k-- === 0) return z;
    }
  }
  return best;
}

// A drum kit: every recording is its own named instrument on its own key.
export function isKit(patch) {
  return !!(patch && patch.sample && patch.sample.kit && zonesOf(patch.sample).length);
}
// The kit's instruments, lowest key first: [{ key, name, held }]
export function kitRows(patch) {
  const seen = new Map();
  if (isKit(patch)) for (const z of zonesOf(patch.sample)) if (!seen.has(z.lo)) seen.set(z.lo, { key: z.lo, name: z.name || 'Key ' + z.lo, held: !!z.loop && !z.once });
  return [...seen.values()].sort((a, b) => a.key - b.key);
}

let counter = 0;
export function newSampleId() {
  return 'r' + Date.now().toString(36) + (counter++).toString(36) + Math.floor(Math.random() * 1e6).toString(36);
}

// The recording layer of a patch for a take. mono is already cut to its sound.
// f0: the note that was heard (0 if none); hold: it is a held note, so loop it.
// Returns { audio: { sr, data }, layer } (layer goes into patch.sample).
export function makeSample(mono, sr, { f0 = 0, hold = false, id = newSampleId() } = {}) {
  let n = Math.min(mono.length, Math.round(MAX_SAMPLE_SECONDS * sr));
  const data = Float32Array.from(mono.subarray(0, n));
  let peak = 0;
  for (let i = 0; i < n; i++) if (Math.abs(data[i]) > peak) peak = Math.abs(data[i]);
  const up = peak > 0 ? 0.9 / peak : 1; // quiet takes are brought up to full
  for (let i = 0; i < n; i++) data[i] *= up;
  const fade = Math.min(Math.round(sr * (n < mono.length ? 0.08 : 0.005)), n >> 1);
  for (let i = 0; i < fade; i++) data[n - 1 - i] *= i / fade;
  const loop = hold ? findLoop(data, sr, f0) : null;
  const layer = {
    id,
    level: 1,
    gain: 1,
    root: f0 > 0 ? 69 + 12 * Math.log2(f0 / 440) : 60,
    tune: 0,
    start: 0,
    loop: !!loop,
    loopStart: loop ? loop.start : 0,
    loopEnd: loop ? loop.end : n / sr,
    fade: loop ? Math.min(0.06, (loop.end - loop.start) / 3, loop.start) : 0.02,
    release: hold ? 0.15 : 0.35,
    seconds: n / sr,
  };
  return { audio: { sr, data }, layer };
}
