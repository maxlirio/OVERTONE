// The song: tracks of notes on a tick grid, plus tempo, metre and key.
// Pure data and pure functions; the editor and the renderer both use this.

import { normalizePatch, presets } from './sound.js';

export const SONG_VERSION = 1;
export const PPQ = 480; // ticks per quarter note
export const WHOLE = PPQ * 4;

let uid = 1;
export function newId(prefix = 'n') {
  return prefix + Date.now().toString(36) + (uid++).toString(36);
}

export function newTrack(patch, name) {
  const p = normalizePatch(patch || presets()[0]);
  return { id: newId('t'), name: name || p.name, soundName: p.name, sound: p, gain: 0.8, pan: 0, reverb: 0, mute: false, solo: false, hidden: false, staff: 'auto', notes: [] };
}

export function newSong(title = 'Untitled song') {
  return {
    version: SONG_VERSION,
    title,
    tempos: [{ tick: 0, bpm: 120 }],
    timeSig: [4, 4],
    key: { tonic: 0, mode: 'major' },
    measures: 8,
    loop: null, // { from, to } in ticks
    markers: [], // { tick, text }
    tracks: [newTrack(presets()[0])],
  };
}

export function normalizeSong(s) {
  const d = newSong();
  s = s && typeof s === 'object' ? s : {};
  const out = { version: SONG_VERSION, title: typeof s.title === 'string' ? s.title : d.title };
  out.tempos = (Array.isArray(s.tempos) && s.tempos.length ? s.tempos : d.tempos)
    .map((t) => ({ tick: Math.max(0, Math.round(t.tick) || 0), bpm: clamp(+t.bpm || 120, 20, 400) }))
    .sort((a, b) => a.tick - b.tick);
  out.tempos[0].tick = 0;
  const ts = Array.isArray(s.timeSig) ? s.timeSig : d.timeSig;
  out.timeSig = [clamp(Math.round(ts[0]) || 4, 1, 32), [1, 2, 4, 8, 16].includes(ts[1]) ? ts[1] : 4];
  const k = s.key || {};
  out.key = { tonic: ((Math.round(k.tonic) || 0) % 12 + 12) % 12, mode: k.mode === 'minor' ? 'minor' : 'major' };
  out.measures = clamp(Math.round(s.measures) || d.measures, 1, 2000);
  out.loop = s.loop && s.loop.to > s.loop.from ? { from: Math.round(s.loop.from), to: Math.round(s.loop.to) } : null;
  out.markers = Array.isArray(s.markers) ? s.markers.map((m) => ({ tick: Math.round(m.tick) || 0, text: String(m.text || '') })) : [];
  out.tracks = (Array.isArray(s.tracks) ? s.tracks : []).map((t) => ({
    id: typeof t.id === 'string' ? t.id : newId('t'),
    name: typeof t.name === 'string' ? t.name : 'Track',
    soundName: typeof t.soundName === 'string' ? t.soundName : (t.sound && t.sound.name) || 'Untitled', // which library sound this copy came from
    sound: normalizePatch(t.sound),
    gain: clamp(t.gain ?? 0.8, 0, 1.5),
    pan: clamp(t.pan ?? 0, -1, 1),
    reverb: clamp(t.reverb ?? 0, 0, 1),
    mute: !!t.mute,
    solo: !!t.solo,
    hidden: !!t.hidden,
    staff: typeof t.staff === 'string' ? t.staff : 'auto', // which staff it is written on (see notation.js)
    notes: (Array.isArray(t.notes) ? t.notes : [])
      .map((n) => ({
        id: typeof n.id === 'string' ? n.id : newId(),
        pitch: clamp(Math.round(n.pitch), 0, 127),
        tick: Math.max(0, Math.round(n.tick) || 0),
        dur: Math.max(1, Math.round(n.dur) || 1),
        vel: clamp(n.vel ?? 0.8, 0.01, 1),
        gate: clamp(n.gate ?? 1, 0.05, 1), // fraction of the length that sounds (staccato < 1)
        ...marks(n),
      }))
      .filter((n) => isFinite(n.pitch)),
  }));
  if (!out.tracks.length) out.tracks = d.tracks;
  // grow to hold every note
  const end = songEndTick(out);
  const mt = measureTicks(out);
  out.measures = Math.max(out.measures, Math.ceil(end / mt));
  return out;
}

// What is written on the note besides its pitch and length. Only present when set.
//   art: an articulation mark ('Staccato', 'Accent' …)
//   slur: slurred into the next note
//   orn, written, ornOffset: this note starts an ornament that was written out as
//     real notes; on the staff it is shown as one note of length `written`, at
//     pitch - ornOffset, with the ornament's sign. ornOf: a note that belongs to
//     that ornament (hidden on the staff).
function marks(n) {
  const m = {};
  if (typeof n.art === 'string' && n.art) m.art = n.art;
  if (n.slur) m.slur = true;
  if (typeof n.orn === 'string' && n.orn && n.written > 0) {
    m.orn = n.orn;
    m.written = Math.round(n.written);
    m.ornOffset = Math.round(n.ornOffset) || 0;
  }
  if (typeof n.ornOf === 'string') m.ornOf = n.ornOf;
  return m;
}

// How long a note sounds, in ticks: shortened by staccato, run into the next
// note by a slur.
export function soundingTicks(n) {
  return n.slur ? n.dur + 12 : Math.max(1, Math.round(n.dur * (n.gate || 1)));
}

function clamp(v, lo, hi) {
  v = +v;
  if (!isFinite(v)) v = lo;
  return v < lo ? lo : v > hi ? hi : v;
}

// ---- time -------------------------------------------------------------------

export function measureTicks(song) {
  return (WHOLE * song.timeSig[0]) / song.timeSig[1];
}

export function beatTicks(song) {
  return WHOLE / song.timeSig[1];
}

export function totalTicks(song) {
  return song.measures * measureTicks(song);
}

export function songEndTick(song) {
  let end = 0;
  for (const t of song.tracks) for (const n of t.notes) if (n.tick + n.dur > end) end = n.tick + n.dur;
  return end;
}

export function tickToSec(song, tick) {
  const T = song.tempos;
  let sec = 0;
  for (let i = 0; i < T.length; i++) {
    const next = i + 1 < T.length ? T[i + 1].tick : Infinity;
    const upto = Math.min(tick, next);
    if (upto > T[i].tick) sec += ((upto - T[i].tick) / PPQ) * (60 / T[i].bpm);
    if (tick <= next) break;
  }
  return sec;
}

export function secToTick(song, sec) {
  const T = song.tempos;
  let acc = 0;
  for (let i = 0; i < T.length; i++) {
    const spt = 60 / T[i].bpm / PPQ;
    const next = i + 1 < T.length ? T[i + 1].tick : Infinity;
    const span = (next - T[i].tick) * spt;
    if (sec <= acc + span) return T[i].tick + (sec - acc) / spt;
    acc += span;
  }
  return 0;
}

export function bpmAt(song, tick) {
  let b = song.tempos[0].bpm;
  for (const t of song.tempos) if (t.tick <= tick) b = t.bpm;
  return b;
}

export function setTempo(song, tick, bpm) {
  const t = song.tempos.find((x) => x.tick === tick);
  if (t) t.bpm = bpm;
  else {
    song.tempos.push({ tick, bpm });
    song.tempos.sort((a, b) => a.tick - b.tick);
  }
}

// Which tracks sound: solo wins over mute.
export function audibleTracks(song) {
  const anySolo = song.tracks.some((t) => t.solo);
  return song.tracks.filter((t) => (anySolo ? t.solo : !t.mute));
}

// ---- pitch names and scales -------------------------------------------------

export const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];

export function pitchName(p) {
  return NOTE_NAMES[((p % 12) + 12) % 12] + (Math.floor(p / 12) - 1);
}

export function scalePcs(key) {
  return (key.mode === 'minor' ? MINOR : MAJOR).map((d) => (d + key.tonic) % 12);
}

export function inScale(key, pitch) {
  return scalePcs(key).includes(((pitch % 12) + 12) % 12);
}

// The pitch class a letter means in this key (F is F♯ in G major, as on a staff
// with that key signature).
const LETTERS = 'CDEFGAB';
const TONIC_LETTER = {
  major: ['C', 'D', 'D', 'E', 'E', 'F', 'F', 'G', 'A', 'A', 'B', 'B'], // D♭ E♭ F♯ A♭ B♭
  minor: ['C', 'C', 'D', 'E', 'E', 'F', 'F', 'G', 'G', 'A', 'B', 'B'], // C♯ E♭ F♯ G♯ B♭
};
export function letterPc(key, letter) {
  if (LETTER_PC[letter] == null) return 0;
  const start = LETTERS.indexOf(TONIC_LETTER[key.mode === 'minor' ? 'minor' : 'major'][key.tonic]);
  const degree = (LETTERS.indexOf(letter) - start + 7) % 7;
  return scalePcs(key)[degree];
}

// The pitch with this pitch class nearest to `near` (ties go up).
export function nearestPitch(pc, near) {
  let best = near;
  let bd = 99;
  for (let p = near - 6; p <= near + 6; p++) {
    if (((p % 12) + 12) % 12 !== pc) continue;
    const d = Math.abs(p - near);
    if (d < bd || (d === bd && p > best)) {
      bd = d;
      best = p;
    }
  }
  return Math.max(0, Math.min(127, best));
}

// Move a pitch by scale steps (the up/down arrow in a notation editor).
export function stepInScale(key, pitch, steps) {
  const pcs = scalePcs(key);
  let p = pitch;
  const dir = steps > 0 ? 1 : -1;
  for (let i = 0; i < Math.abs(steps); i++) {
    do p += dir;
    while (!pcs.includes(((p % 12) + 12) % 12) && p > 0 && p < 127);
  }
  return Math.max(0, Math.min(127, p));
}
