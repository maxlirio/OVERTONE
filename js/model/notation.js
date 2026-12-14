// Turns a track's notes (pitch, start, length in ticks) into what is written on
// a staff: which line or space, which accidental, which note value, where the
// rests, ties and beams go. Pure functions; the staff view only draws the result.

import { PPQ, WHOLE, measureTicks, beatTicks } from './song.js';

export const STAFF_TYPES = [
  ['auto', 'Auto'],
  ['treble', 'Treble'],
  ['bass', 'Bass'],
  ['grand', 'Grand (piano)'],
  ['alto', 'Alto'],
  ['tenor', 'Tenor'],
  ['treble8', 'Treble, octave down (guitar)'],
  ['percussion', 'Percussion'],
];
const KNOWN = STAFF_TYPES.map((s) => s[0]);

// A clef: the diatonic step number of the bottom line (C4 = 28, D4 = 29 …) and
// which line the clef sign sits on (0 = bottom line, counted in half steps).
export const CLEFS = {
  treble: { bottom: 30, sign: 'g', at: 2 },
  bass: { bottom: 18, sign: 'f', at: 6 },
  alto: { bottom: 24, sign: 'c', at: 4 },
  tenor: { bottom: 22, sign: 'c', at: 6 },
  treble8: { bottom: 23, sign: 'g8', at: 2 },
  percussion: { bottom: 30, sign: 'perc', at: 4 },
};

// The staff a track is written on. 'auto' looks at the notes.
export function staffOf(track) {
  const kind = KNOWN.includes(track.staff) ? track.staff : 'auto';
  if (kind !== 'auto') return kind;
  const ps = track.notes.map((n) => n.pitch);
  if (!ps.length) return 'treble';
  const lo = Math.min(...ps), hi = Math.max(...ps);
  if (lo < 50 && hi > 69) return 'grand';
  const sorted = [...ps].sort((a, b) => a - b);
  return sorted[sorted.length >> 1] < 55 ? 'bass' : 'treble';
}

// The clefs of a staff type, top to bottom.
export function clefsOf(kind) {
  return kind === 'grand' ? ['treble', 'bass'] : [kind];
}

// ---- key signatures and spelling -------------------------------------------

const MAJOR_FIFTHS = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
// Sharps (positive) or flats (negative) in the key signature.
export function keyFifths(key) {
  return MAJOR_FIFTHS[key.mode === 'minor' ? (key.tonic + 3) % 12 : key.tonic];
}
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B as letter numbers (C = 0)
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3];
// For each letter C..B: +1 sharp, -1 flat or 0 in this key signature.
export function keyAlters(fifths) {
  const a = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < Math.abs(fifths); i++) a[(fifths > 0 ? SHARP_ORDER : FLAT_ORDER)[i]] = fifths > 0 ? 1 : -1;
  return a;
}
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
const SPELL_SHARP = [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [3, 0], [3, 1], [4, 0], [4, 1], [5, 0], [5, 1], [6, 0]];
const SPELL_FLAT = [[0, 0], [1, -1], [1, 0], [2, -1], [2, 0], [3, 0], [4, -1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0]];
const SPELL_PLAIN = [[0, 0], [0, 1], [1, 0], [2, -1], [2, 0], [3, 0], [3, 1], [4, 0], [4, 1], [5, 0], [6, -1], [6, 0]];

// How a pitch is written in a key: { diat, letter, alter }. diat counts lines
// and spaces from C-1 (C4 = 28).
export function spell(pitch, fifths) {
  const pc = ((pitch % 12) + 12) % 12;
  const ka = keyAlters(fifths);
  let letter = -1, alter = 0;
  for (let l = 0; l < 7; l++) if ((LETTER_PC[l] + ka[l] + 12) % 12 === pc) { letter = l; alter = ka[l]; }
  if (letter < 0) [letter, alter] = (fifths >= 2 ? SPELL_SHARP : fifths < 0 ? SPELL_FLAT : SPELL_PLAIN)[pc];
  const octave = Math.floor((pitch - alter) / 12) - 1;
  return { diat: octave * 7 + letter, letter, alter };
}

// The pitch a line or space means in a key (for clicking on the staff).
export function pitchAtDiat(diat, fifths) {
  const letter = ((diat % 7) + 7) % 7, octave = Math.floor(diat / 7);
  return Math.max(0, Math.min(127, (octave + 1) * 12 + LETTER_PC[letter] + keyAlters(fifths)[letter]));
}

// Where the sharps or flats of a key signature sit, as steps above the bottom line.
export function keySignature(fifths, clef) {
  const base = { treble: 0, treble8: 0, percussion: 0, bass: -2, alto: -1, tenor: 1 }[clef] || 0;
  const sharps = [8, 5, 9, 6, 3, 7, 4], flats = [4, 7, 3, 6, 2, 5, 1];
  const out = [];
  for (let i = 0; i < Math.abs(fifths); i++) {
    let pos = (fifths > 0 ? sharps : flats)[i] + base;
    if (clef === 'tenor' && fifths > 0 && pos > 9) pos -= 7;
    out.push({ pos, alter: fifths > 0 ? 1 : -1 });
  }
  return out;
}

// ---- note values ------------------------------------------------------------

const GRID = 10; // finest thing that can be written: a 64th note is 30, its triplet 20
const q = (t) => Math.round(t / GRID) * GRID;
const VALUES = [];
for (let i = 0; i <= 6; i++) {
  const v = WHOLE >> i;
  VALUES.push({ ticks: v * 1.5, base: i, dots: 1, tuplet: 0, align: v / 2 });
  VALUES.push({ ticks: v, base: i, dots: 0, tuplet: 0, align: v });
  if (i >= 1) VALUES.push({ ticks: (v * 2) / 3, base: i, dots: 0, tuplet: 3, align: (v * 2) / 3 });
}
VALUES.sort((a, b) => b.ticks - a.ticks);

// Cut [from, to) (ticks from the start of the measure) into values that can be
// written. Rests keep to the beat; notes may be dotted or start off the beat.
export function splitValue(from, to, rest = false) {
  const out = [];
  let p = from;
  while (to - p >= GRID) {
    const r = to - p;
    let pick = null;
    for (const v of VALUES) {
      if (v.ticks > r) continue;
      if (rest && v.dots) continue;
      if (v.tuplet && p % 30 === 0 && r % 30 === 0) continue; // only where plain values cannot do it
      const align = rest || v.tuplet ? v.align : v.dots ? v.align : Math.max(v.ticks / 2, 30);
      if (p % align !== 0) continue;
      pick = v;
      break;
    }
    if (!pick) pick = { ticks: Math.min(r, 30), base: 6, dots: 0, tuplet: 0 }; // something odd: show the shortest note
    out.push({ at: p, ticks: pick.ticks, base: pick.base, dots: pick.dots, tuplet: pick.tuplet });
    p += pick.ticks;
  }
  return out;
}

// How long a beamed group runs: a beat, or three eighths in 6/8, 9/8, 12/8.
export function beamSpan(song) {
  const [num, den] = song.timeSig;
  return den === 8 && num % 3 === 0 ? (PPQ / 2) * 3 : beatTicks(song);
}

// ---- one measure of one staff ----------------------------------------------

// notes: the track's notes that belong on this staff. Returns the events of the
// measure in order: { tick, ticks, base, dots, tuplet, rest, whole, beam, notes:
// [{ id, pitch, diat, alter, acc, tieIn, tieOut }] }. tick is absolute.
export function layoutMeasure(song, notes, measure, fifths = keyFifths(song.key)) {
  const len = measureTicks(song), start = measure * len, end = start + len;
  const segs = [];
  for (const n of notes) {
    if (n.tick >= end || n.tick + n.dur <= start) continue;
    let s = q(Math.max(n.tick, start) - start), e = q(Math.min(n.tick + n.dur, end) - start);
    if (s >= len) continue;
    if (e <= s) e = Math.min(len, s + 30);
    segs.push({ n, s, e, tieIn: n.tick < start, tieOut: n.tick + n.dur > end });
  }
  if (!segs.length) return [{ tick: start, ticks: len, base: 0, dots: 0, tuplet: 0, rest: true, whole: true, notes: [] }];
  segs.sort((a, b) => a.s - b.s || a.n.pitch - b.n.pitch);
  const onsets = [...new Set(segs.map((g) => g.s))];
  const events = [];
  const ka = keyAlters(fifths);
  const state = new Map(); // accidentals already written in this measure, by line or space
  const rests = (a, b) => { for (const v of splitValue(a, b, true)) events.push({ tick: start + v.at, ticks: v.ticks, base: v.base, dots: 0, tuplet: v.tuplet, rest: true, notes: [] }); };
  let p = 0;
  onsets.forEach((on, i) => {
    const chord = segs.filter((g) => g.s === on);
    const next = i + 1 < onsets.length ? onsets[i + 1] : len;
    const stop = Math.min(Math.max(...chord.map((g) => g.e)), next);
    if (on > p) rests(p, on);
    const pieces = splitValue(on, stop);
    pieces.forEach((v, k) => {
      const first = k === 0, last = k === pieces.length - 1;
      const ns = chord.map((g) => {
        const sp = spell(g.n.pitch, fifths);
        const tieIn = first ? g.tieIn : true;
        let acc = null;
        const cur = state.has(sp.diat) ? state.get(sp.diat) : ka[sp.letter];
        if (cur !== sp.alter && !tieIn) acc = sp.alter;
        state.set(sp.diat, sp.alter);
        const out = { id: g.n.id, pitch: g.n.pitch, diat: sp.diat, alter: sp.alter, acc, tieIn, tieOut: last ? g.tieOut && g.e >= len && stop >= len : true };
        if (first && !g.tieIn) {
          if (g.n.art) out.art = g.n.art;
          if (g.n.orn) out.orn = g.n.orn;
        }
        if (last && !out.tieOut && g.n.slur) out.slur = true;
        return out;
      });
      ns.sort((a, b) => a.diat - b.diat);
      events.push({ tick: start + v.at, ticks: v.ticks, base: v.base, dots: v.dots, tuplet: v.tuplet, rest: false, notes: ns });
    });
    p = Math.max(p, on + pieces.reduce((a, v) => a + v.ticks, 0));
  });
  if (p < len) rests(p, len);
  // beams: runs of eighths or shorter that touch, inside one beat
  const span = beamSpan(song);
  let group = 0, run = [];
  const close = () => { if (run.length > 1) { group++; for (const e of run) e.beam = measure * 1000 + group; } run = []; };
  for (const e of events) {
    const prev = run[run.length - 1];
    const ok = !e.rest && e.base >= 3;
    if (ok && prev && prev.tick + prev.ticks === e.tick && Math.floor((prev.tick - start) / span) === Math.floor((e.tick - start) / span)) run.push(e);
    else { close(); if (ok) run.push(e); }
  }
  close();
  return events;
}

// The notes of a track that go on each of its staves (a grand staff splits at
// middle C: C4 and up on top).
export function staffNotes(track, kind = staffOf(track)) {
  const notes = writtenNotes(track.notes);
  if (kind !== 'grand') return [notes];
  return [notes.filter((n) => n.pitch >= 60), notes.filter((n) => n.pitch < 60)];
}

// The notes as they are written, where that differs from what plays: an
// ornament that was written out as many short notes is one note with a sign.
export function writtenNotes(notes) {
  if (!notes.some((n) => n.orn || n.ornOf)) return notes;
  const mains = new Set(notes.filter((n) => n.orn).map((n) => n.id));
  const out = [];
  for (const n of notes) {
    if (n.ornOf && mains.has(n.ornOf)) continue;
    if (!n.orn) { out.push(n); continue; }
    const slur = n.slur || notes.some((m) => m.ornOf === n.id && m.slur);
    out.push({ ...n, pitch: n.pitch - (n.ornOffset || 0), dur: n.written, slur });
  }
  return out;
}
