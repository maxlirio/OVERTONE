// The song editor's brain: a cursor on one track at one time position, and
// every action a key or the mouse can trigger. Pure logic, no screen, so each
// shortcut can be tested in Node. The cursor behaves like a notation editor's:
// type a note and it lands at the cursor and the cursor moves on.

import { isKit, kitRows } from '../dsp/samples.js';
import { PPQ, WHOLE, newId, measureTicks, totalTicks, letterPc, nearestPitch, stepInScale, secToTick, tickToSec } from './song.js';

export const DURATIONS = [WHOLE, WHOLE / 2, PPQ, PPQ / 2, PPQ / 4, PPQ / 8, PPQ / 16]; // keys 1-7
export const DURATION_NAMES = ['Whole', 'Half', 'Quarter', 'Eighth', '16th', '32nd', '64th'];
export const TUPLETS = { 2: [2, 3], 3: [3, 2], 4: [4, 3], 5: [5, 4], 6: [6, 4], 7: [7, 4], 9: [9, 8] };
export const MODES = ['melody', 'chord', 'insert'];
export const DYNAMICS = [
  ['ppp', 0.15], ['pp', 0.25], ['p', 0.38], ['mp', 0.5], ['mf', 0.65], ['f', 0.8], ['ff', 0.92], ['fff', 1], ['sfz', 1],
];
export const ARTICULATIONS = [
  ['Staccato', { gate: 0.5 }],
  ['Staccatissimo', { gate: 0.25 }],
  ['Tenuto', { gate: 1 }],
  ['Detached legato', { gate: 0.75 }],
  ['Marcato', { gate: 0.75, vel: 0.25 }],
  ['Accent', { vel: 0.15 }],
  ['Fermata', { stretch: 1.5 }],
];
// Chords built on a note: semitones above the root ('key' = thirds within the key).
export const CHORDS = [
  ['Triad in the key', 'key'],
  ['Major', [4, 7]],
  ['Minor', [3, 7]],
  ['Diminished', [3, 6]],
  ['Augmented', [4, 8]],
  ['Sus 2', [2, 7]],
  ['Sus 4', [5, 7]],
  ['Dominant 7th', [4, 7, 10]],
  ['Major 7th', [4, 7, 11]],
  ['Minor 7th', [3, 7, 10]],
  ['Power chord (root and 5th)', [7]],
  ['Octave', [12]],
];
export const ORNAMENTS = ['Trill', 'Mordent', 'Inverted mordent', 'Turn', 'Inverted turn', 'Tremolo', 'Glissando'];
const SHARP_KEYS = new Set([7, 2, 9, 4, 11, 6]); // major keys written with sharps
const MIN_DUR = 15;

export class Editor {
  constructor(song) {
    this.song = song;
    this.track = 0;
    this.tick = 0;
    this.sel = new Set(); // note ids
    this.base = PPQ;
    this.dot = false;
    this.tuplet = null; // number of notes in the group, or null
    this.mode = 'melody';
    this.numMode = 'compose'; // what the number keys do
    this.vel = 0.8;
    this.lastPitch = 60;
    this.last = null; // { tick, track, ids } the chord most recently entered
    this.anchor = null; // { tick, track } where a shift-selection started
    this.spanTo = 0; // other end of the track range of a shift-selection
    this.clip = null;
    this.accMemo = new Map();
    this.heard = []; // notes to audition after an action: { track, pitch, vel, dur }
    this.message = null; // short status line for the screen
  }

  setSong(song) {
    this.song = song;
    this.track = Math.min(this.track, song.tracks.length - 1);
    this.tick = Math.min(this.tick, totalTicks(song));
    this.sel.clear();
    this.last = null;
    this.anchor = null;
  }

  // ---- basics ---------------------------------------------------------------

  get tr() {
    return this.song.tracks[this.track];
  }

  get dur() {
    let d = this.base;
    if (this.dot) d *= 1.5;
    if (this.tuplet) d = (d * TUPLETS[this.tuplet][1]) / TUPLETS[this.tuplet][0];
    return Math.max(1, Math.round(d));
  }

  get mt() {
    return measureTicks(this.song);
  }

  get measure() {
    return Math.floor(this.tick / this.mt);
  }

  notesAt(tick = this.tick, track = this.tr) {
    return track.notes.filter((n) => n.tick === tick);
  }

  selected() {
    const out = [];
    for (const t of this.song.tracks) for (const n of t.notes) if (this.sel.has(n.id)) out.push(n);
    return out;
  }

  // What an edit applies to: the selection, or else the notes under the cursor.
  targets() {
    const s = this.selected();
    return s.length ? s : this.notesAt();
  }

  trackOf(note) {
    return this.song.tracks.find((t) => t.notes.includes(note));
  }

  hear(notes) {
    for (const n of notes) {
      const t = this.trackOf(n);
      if (t) this.heard.push({ track: t.id, pitch: n.pitch, vel: n.vel, dur: Math.min(n.dur * (n.gate || 1), WHOLE) });
    }
  }

  grow(tick = this.tick) {
    const need = Math.floor(tick / this.mt) + 1;
    if (need > this.song.measures) this.song.measures = need;
  }

  setTick(t) {
    this.tick = Math.max(0, Math.round(t));
    this.grow();
  }

  clearSel() {
    this.sel.clear();
    this.anchor = null;
  }

  sortNotes(track = this.tr) {
    track.notes.sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
  }

  add(track, pitch, tick, dur, vel = this.vel, gate = 1) {
    const n = { id: newId(), pitch: Math.max(0, Math.min(127, Math.round(pitch))), tick: Math.max(0, Math.round(tick)), dur: Math.max(1, Math.round(dur)), vel, gate };
    track.notes.push(n);
    this.grow(n.tick + n.dur - 1);
    return n;
  }

  remove(notes) {
    const ids = new Set(notes.map((n) => n.id));
    for (const t of this.song.tracks) t.notes = t.notes.filter((n) => !ids.has(n.id));
    for (const id of ids) this.sel.delete(id);
  }

  // ---- entering notes -------------------------------------------------------

  enterLetter(letter) {
    const pc = letterPc(this.song.key, letter.toUpperCase());
    return this.enterPitch(nearestPitch(pc, this.lastPitch));
  }

  // Put a note at the cursor. pitches may be a chord (MIDI keys held together).
  enterPitch(pitches, vel = this.vel) {
    if (!Array.isArray(pitches)) pitches = [pitches];
    const tr = this.tr;
    const T = this.tick;
    const d = this.dur;
    this.clearSel();
    if (this.mode === 'insert') {
      for (const n of tr.notes) if (n.tick >= T) n.tick += d;
    } else if (this.mode === 'melody') {
      this.remove(this.notesAt(T));
    }
    const made = [];
    for (const p of pitches) {
      if (this.mode === 'chord' && tr.notes.some((n) => n.tick === T && n.pitch === p)) continue;
      made.push(this.add(tr, p, T, d, vel));
    }
    if (this.mode === 'chord' && this.last && this.last.tick === T && this.last.track === this.track) this.last.ids.push(...made.map((n) => n.id));
    else this.last = { tick: T, track: this.track, ids: made.map((n) => n.id) };
    this.lastPitch = pitches[pitches.length - 1];
    if (this.mode !== 'chord') this.setTick(T + d);
    this.sortNotes();
    this.hear(made);
    return made;
  }

  lastNotes() {
    if (!this.last) return [];
    const ids = new Set(this.last.ids);
    return this.song.tracks[this.last.track] ? this.song.tracks[this.last.track].notes.filter((n) => ids.has(n.id)) : [];
  }

  // Shift+letter: stack another note on the chord just entered.
  addToChord(letter) {
    const chord = this.lastNotes();
    if (!chord.length) return this.enterLetter(letter);
    const pc = letterPc(this.song.key, letter.toUpperCase());
    const top = Math.max(...chord.map((n) => n.pitch));
    let p = top + 1;
    while (((p % 12) + 12) % 12 !== pc) p++;
    return this.stack(chord, p);
  }

  // Option+2..8: add a 2nd..octave above (or below) the chord just entered.
  addInterval(size, below = false) {
    let chord = this.selected();
    if (!chord.length) chord = this.lastNotes();
    if (!chord.length) chord = this.notesAt();
    if (!chord.length) return [];
    const ref = below ? Math.min(...chord.map((n) => n.pitch)) : Math.max(...chord.map((n) => n.pitch));
    return this.stack(chord, stepInScale(this.song.key, ref, (below ? -1 : 1) * (size - 1)));
  }

  // Turn a note into a chord: the selected notes, or the one just entered, or
  // the one under the cursor. The lowest note at each moment is the root.
  buildChord(i) {
    const kind = CHORDS[i] && CHORDS[i][1];
    let notes = this.selected();
    if (!notes.length) notes = this.lastNotes();
    if (!notes.length) notes = this.notesAt();
    if (!kind || !notes.length) {
      this.message = 'Put the cursor on a note first, then build a chord on it';
      return [];
    }
    const made = [];
    const byTick = new Map();
    for (const n of notes) {
      const k = this.song.tracks.indexOf(this.trackOf(n)) + ':' + n.tick;
      if (!byTick.has(k) || n.pitch < byTick.get(k).pitch) byTick.set(k, n);
    }
    for (const root of byTick.values()) {
      const tr = this.trackOf(root);
      const ps = kind === 'key' ? [stepInScale(this.song.key, root.pitch, 2), stepInScale(this.song.key, root.pitch, 4)] : kind.map((d) => root.pitch + d);
      for (const pitch of ps) {
        if (pitch > 127 || tr.notes.some((n) => n.tick === root.tick && n.pitch === pitch)) continue;
        const n = this.add(tr, pitch, root.tick, root.dur, root.vel, root.gate);
        made.push(n);
        if (this.last && this.last.ids.includes(root.id)) this.last.ids.push(n.id);
        if (this.sel.size) this.sel.add(n.id);
      }
      this.sortNotes(tr);
    }
    const first = [...byTick.values()][0];
    this.hear(this.trackOf(first).notes.filter((n) => n.tick === first.tick));
    return made;
  }

  stack(chord, pitch) {
    const tr = this.trackOf(chord[0]);
    if (tr.notes.some((n) => n.tick === chord[0].tick && n.pitch === pitch)) return [];
    const n = this.add(tr, pitch, chord[0].tick, chord[0].dur, chord[0].vel, chord[0].gate);
    if (this.last && this.last.ids.includes(chord[0].id)) this.last.ids.push(n.id);
    if (this.sel.size) this.sel.add(n.id);
    this.lastPitch = pitch;
    this.sortNotes(tr);
    this.hear([...chord, n]);
    return [n];
  }

  rest() {
    const T = this.tick, d = this.dur;
    this.clearSel();
    if (this.mode === 'insert') {
      for (const n of this.tr.notes) if (n.tick >= T) n.tick += d;
    } else {
      this.remove(this.notesAt(T));
    }
    this.last = null;
    this.setTick(T + d);
  }

  // ---- durations ------------------------------------------------------------

  setDuration(i) {
    if (!DURATIONS[i]) return;
    this.base = DURATIONS[i];
    this.dot = false;
    this.tuplet = null;
    for (const n of this.targets()) n.dur = this.dur;
    this.message = DURATION_NAMES[i] + ' note';
  }

  toggleDot() {
    this.dot = !this.dot;
    for (const n of this.targets()) n.dur = Math.max(MIN_DUR, Math.round(this.dot ? n.dur * 1.5 : n.dur / 1.5));
    this.message = this.dot ? 'Dotted' : 'Dot off';
  }

  setTuplet(k) {
    if (!TUPLETS[k]) return;
    this.tuplet = this.tuplet === k ? null : k;
    for (const n of this.targets()) n.dur = this.dur;
    this.message = this.tuplet ? `${k}-tuplet` : 'Tuplet off';
  }

  // Make the last note (or the selection) longer by the current length, the
  // piano-roll meaning of a tie.
  tie() {
    let notes = this.selected();
    const viaLast = !notes.length;
    if (viaLast) notes = this.lastNotes();
    if (!notes.length) notes = this.notesAt();
    if (!notes.length) return;
    const end = Math.max(...notes.map((n) => n.tick + n.dur));
    for (const n of notes) n.dur += this.dur;
    if (this.tick === end) this.setTick(end + this.dur);
    this.grow(end + this.dur - 1);
  }

  scaleLength(longer) {
    let notes = this.targets();
    if (!notes.length) notes = this.lastNotes();
    for (const n of notes) n.dur = Math.max(MIN_DUR, Math.round(longer ? n.dur * 2 : n.dur / 2));
    for (const n of notes) this.grow(n.tick + n.dur - 1);
  }

  // ---- pitch ----------------------------------------------------------------

  pitchTargets() {
    const t = this.targets();
    return t.length ? t : this.lastNotes();
  }

  // kind: 'step' (scale step), 'semi', 'octave'
  movePitch(dir, kind = 'step') {
    const notes = this.pitchTargets();
    for (const n of notes) {
      // on a drum kit, up and down go to the next instrument of the kit
      const t = this.trackOf(n), keys = t && isKit(t.sound) ? kitRows(t.sound).map((r) => r.key) : null;
      if (keys && keys.length) {
        const next = dir > 0 ? keys.find((k) => k > n.pitch) : [...keys].reverse().find((k) => k < n.pitch);
        if (next != null) n.pitch = next;
        continue;
      }
      if (kind === 'octave') n.pitch += 12 * dir;
      else if (kind === 'semi') n.pitch += dir;
      else n.pitch = stepInScale(this.song.key, n.pitch, dir);
      n.pitch = Math.max(0, Math.min(127, n.pitch));
    }
    if (notes.length) this.lastPitch = notes[notes.length - 1].pitch;
    for (const t of this.song.tracks) this.sortNotes(t);
    this.hear(notes);
    return notes;
  }

  // delta: -1 flat, +1 sharp, 0 natural. onLast: apply to the note just entered.
  accidental(delta, onLast = false) {
    const notes = onLast ? this.lastNotes() : this.pitchTargets();
    for (const n of notes) {
      if (delta) {
        n.pitch = Math.max(0, Math.min(127, n.pitch + delta));
        this.accMemo.set(n.id, (this.accMemo.get(n.id) || 0) + delta);
      } else {
        const memo = this.accMemo.get(n.id);
        if (memo) n.pitch -= memo;
        else if ([1, 3, 6, 8, 10].includes(n.pitch % 12)) n.pitch += SHARP_KEYS.has(this.song.key.tonic) ? -1 : 1;
        this.accMemo.delete(n.id);
      }
    }
    if (notes.length) this.lastPitch = notes[notes.length - 1].pitch;
    this.hear(notes);
    return notes;
  }

  // ---- moving the cursor ----------------------------------------------------

  nextStop() {
    const T = this.tick;
    const here = this.notesAt(T);
    let target = here.length ? T + Math.min(...here.map((n) => n.dur)) : T + this.dur;
    for (const n of this.tr.notes) if (n.tick > T && n.tick < target) target = n.tick;
    return target;
  }

  prevStop() {
    const T = this.tick;
    let target = Math.max(0, T - this.dur);
    for (const n of this.tr.notes) if (n.tick < T && n.tick > target) target = n.tick;
    return target;
  }

  move(dir, extend = false) {
    if (extend) this.beginExtend();
    else this.clearSel();
    this.setTick(dir > 0 ? this.nextStop() : this.prevStop());
    if (extend) this.applyExtend();
    else this.hear(this.notesAt());
  }

  moveMeasure(dir) {
    this.clearSel();
    const m = this.measure;
    const atStart = this.tick === m * this.mt;
    this.setTick(Math.max(0, dir > 0 ? m + 1 : atStart ? m - 1 : m) * this.mt);
  }

  home() {
    this.clearSel();
    this.setTick(0);
  }

  end() {
    this.clearSel();
    let e = 0;
    for (const n of this.tr.notes) e = Math.max(e, n.tick + n.dur);
    this.setTick(e);
  }

  gotoMeasure(number) {
    this.clearSel();
    this.setTick(Math.max(0, Math.round(number) - 1) * this.mt);
  }

  moveTrack(dir) {
    this.clearSel();
    this.track = Math.max(0, Math.min(this.song.tracks.length - 1, this.track + dir));
    this.last = null;
  }

  // ---- selection ------------------------------------------------------------

  beginExtend() {
    if (!this.anchor) {
      this.anchor = { tick: this.tick, track: this.track };
      this.spanTo = this.track;
    }
  }

  applyExtend() {
    const a = Math.min(this.anchor.tick, this.tick), b = Math.max(this.anchor.tick, this.tick);
    const t0 = Math.min(this.anchor.track, this.spanTo), t1 = Math.max(this.anchor.track, this.spanTo);
    this.sel.clear();
    this.song.tracks.forEach((t, i) => {
      if (i < t0 || i > t1) return;
      for (const n of t.notes) if (n.tick >= a && n.tick < b) this.sel.add(n.id);
    });
  }

  // Shift+up/down: take in the part above or below.
  extendTracks(dir) {
    this.beginExtend();
    this.spanTo = Math.max(0, Math.min(this.song.tracks.length - 1, this.spanTo + dir));
    this.applyExtend();
  }

  selectTrack() {
    this.anchor = null;
    this.sel = new Set(this.tr.notes.map((n) => n.id));
  }

  selectAll() {
    this.anchor = null;
    this.sel = new Set(this.song.tracks.filter((t) => !t.hidden).flatMap((t) => t.notes.map((n) => n.id)));
  }

  // ---- delete, copy, paste, repeat ------------------------------------------

  del() {
    const notes = this.targets();
    this.remove(notes);
    this.anchor = null;
    return notes.length;
  }

  backspace() {
    if (this.sel.size) return this.del();
    // like a text editor: remove what is just before the cursor
    this.setTick(this.prevStop());
    const gone = this.notesAt();
    this.remove(gone);
    if (this.mode === 'insert' && gone.length) {
      // close the gap the removed note left
      const gap = Math.min(...gone.map((n) => n.dur));
      for (const n of this.tr.notes) if (n.tick > this.tick) n.tick = Math.max(this.tick, n.tick - gap);
    }
    this.last = null;
    return gone.length;
  }

  copy() {
    const notes = this.targets();
    if (!notes.length) return false;
    const t0 = Math.min(...notes.map((n) => n.tick));
    const end = Math.max(...notes.map((n) => n.tick + n.dur));
    const idx = (n) => this.song.tracks.indexOf(this.trackOf(n));
    const tr0 = Math.min(...notes.map(idx));
    this.clip = { span: end - t0, notes: notes.map((n) => ({ dTrack: idx(n) - tr0, dTick: n.tick - t0, pitch: n.pitch, dur: n.dur, vel: n.vel, gate: n.gate })) };
    return true;
  }

  cut() {
    if (!this.copy()) return false;
    this.del();
    return true;
  }

  paste() {
    if (!this.clip) return [];
    this.clearSel();
    const made = [];
    for (const c of this.clip.notes) {
      const tr = this.song.tracks[Math.min(this.song.tracks.length - 1, this.track + c.dTrack)];
      made.push(this.add(tr, c.pitch, this.tick + c.dTick, c.dur, c.vel, c.gate));
    }
    for (const t of this.song.tracks) this.sortNotes(t);
    this.sel = new Set(made.map((n) => n.id));
    this.setTick(this.tick + this.clip.span);
    return made;
  }

  // R: repeat the selection (or the chord just entered) straight after itself.
  duplicate() {
    let notes = this.selected();
    if (!notes.length) notes = this.lastNotes();
    if (!notes.length) notes = this.notesAt();
    if (!notes.length) return [];
    const t0 = Math.min(...notes.map((n) => n.tick));
    const span = Math.max(...notes.map((n) => n.tick + n.dur)) - t0;
    const made = notes.map((n) => this.add(this.trackOf(n), n.pitch, n.tick + span, n.dur, n.vel, n.gate));
    for (const t of this.song.tracks) this.sortNotes(t);
    this.sel = new Set(made.map((n) => n.id));
    this.anchor = null;
    this.last = { tick: t0 + span, track: this.track, ids: made.map((n) => n.id) };
    this.setTick(t0 + span * 2);
    this.hear(made.filter((n) => n.tick === t0 + span));
    return made;
  }

  // ---- modes ----------------------------------------------------------------

  cycleMode() {
    this.mode = MODES[(MODES.indexOf(this.mode) + 1) % MODES.length];
    this.message = { melody: 'Melody mode: each note moves the cursor on', chord: 'Chord mode: notes stack at the cursor', insert: 'Insert mode: new notes push the rest along' }[this.mode];
  }

  setNumMode(m) {
    this.numMode = m;
    this.message = { compose: 'Number keys: note lengths', artic: 'Number keys: articulations', ornament: 'Number keys: ornaments', dynamic: 'Number keys: dynamics' }[m];
  }

  // A number key 1-9, in whichever mode is on.
  number(k) {
    if (this.numMode === 'dynamic') return this.dynamic(k - 1);
    if (this.numMode === 'artic') return this.articulate(k - 1);
    if (this.numMode === 'ornament') return this.ornament(k - 1);
    if (k <= 7) return this.setDuration(k - 1);
    if (k === 8) return this.rest();
  }

  dynamic(i) {
    const d = DYNAMICS[i];
    if (!d) return;
    const notes = this.pitchTargets();
    for (const n of notes) n.vel = d[1];
    if (d[0] !== 'sfz') this.vel = d[1];
    this.message = d[0];
    this.hear(notes);
  }

  articulate(i) {
    const a = ARTICULATIONS[i];
    if (!a) return;
    const o = a[1];
    const notes = this.pitchTargets();
    for (const n of notes) {
      if (n.ornOf) continue;
      const off = n.art === a[0] && !o.stretch; // the same mark again takes it off
      if (o.gate != null) n.gate = off || (n.gate === o.gate && o.gate !== 1 && !o.vel) ? 1 : o.gate;
      if (o.vel && !off) n.vel = Math.min(1, n.vel + o.vel);
      if (o.stretch) n.dur = Math.round(n.dur * o.stretch);
      if (off) delete n.art;
      else n.art = a[0]; // the mark drawn on the staff
    }
    this.message = a[0];
    this.hear(notes);
  }

  // S: slur the selected notes together (again to remove it). With nothing
  // selected, the note just entered is slurred into whatever comes next.
  slur() {
    let notes = this.selected().filter((n) => !n.ornOf);
    if (notes.length < 2) {
      const one = notes.length ? notes : this.lastNotes().length ? this.lastNotes() : this.notesAt();
      if (!one.length) {
        this.message = 'Select the notes to slur, then press S';
        return;
      }
      const on = !one.every((n) => n.slur);
      for (const n of one) on ? ((n.slur = true), (n.gate = 1)) : delete n.slur;
      this.message = on ? 'Slur into the next note' : 'Slur removed';
      return;
    }
    const lastTick = Math.max(...notes.map((n) => n.tick));
    const body = notes.filter((n) => n.tick < lastTick);
    const on = !body.every((n) => n.slur);
    for (const n of body) on ? ((n.slur = true), (n.gate = 1)) : delete n.slur;
    this.message = on ? 'Slur' : 'Slur removed';
    this.hear(notes.slice(0, 4));
  }

  // The notes an ornament was written out as (the first carries the sign).
  ornamentNotes(main) {
    return this.trackOf(main).notes.filter((n) => n === main || n.ornOf === main.id);
  }

  // Ornaments are written out as real notes, since that is what plays. The
  // first of them remembers the note they replaced, so the staff can show one
  // note with the ornament's sign; doing the same ornament again undoes it.
  ornament(i) {
    const name = ORNAMENTS[i];
    if (!name) return;
    const key = this.song.key;
    const made = [];
    for (const n of this.pitchTargets()) {
      const tr = this.trackOf(n);
      if (!tr || n.ornOf) continue;
      if (n.orn) {
        // already an ornament: put the plain note back
        const same = n.orn === name;
        tr.notes = tr.notes.filter((m) => m.ornOf !== n.id);
        n.pitch -= n.ornOffset || 0;
        n.dur = n.written;
        delete n.orn;
        delete n.written;
        delete n.ornOffset;
        if (same) {
          made.push(n);
          continue;
        }
      }
      const up = stepInScale(key, n.pitch, 1), down = stepInScale(key, n.pitch, -1);
      const unit = Math.min(PPQ / 8, Math.max(MIN_DUR, Math.floor(n.dur / 4)));
      let seq = null; // [pitch, dur]
      if (name === 'Trill' || name === 'Tremolo') {
        const count = Math.max(2, Math.floor(n.dur / unit));
        seq = [];
        for (let k = 0; k < count; k++) seq.push([name === 'Trill' && k % 2 ? up : n.pitch, k === count - 1 ? n.dur - unit * (count - 1) : unit]);
      } else if (name === 'Mordent' || name === 'Inverted mordent') {
        const mid = name === 'Mordent' ? down : up;
        seq = [[n.pitch, unit], [mid, unit], [n.pitch, n.dur - unit * 2]];
      } else if (name === 'Turn' || name === 'Inverted turn') {
        const q = Math.floor(n.dur / 4);
        const order = name === 'Turn' ? [up, n.pitch, down, n.pitch] : [down, n.pitch, up, n.pitch];
        seq = order.map((p, k) => [p, k === 3 ? n.dur - q * 3 : q]);
      } else if (name === 'Glissando') {
        const next = tr.notes.filter((m) => m.tick >= n.tick + n.dur).sort((a, b) => a.tick - b.tick)[0];
        if (!next || next.pitch === n.pitch) continue;
        const steps = Math.abs(next.pitch - n.pitch);
        const dir = Math.sign(next.pitch - n.pitch);
        const each = Math.floor(n.dur / steps);
        if (each < 1) continue;
        seq = [];
        for (let k = 0; k < steps; k++) seq.push([n.pitch + dir * k, k === steps - 1 ? n.dur - each * (steps - 1) : each]);
      }
      if (!seq || seq.some((s) => s[1] < 1)) continue;
      let t = n.tick;
      this.remove([n]);
      let main = null;
      for (const [p, d] of seq) {
        const m = this.add(tr, p, t, d, n.vel, 1);
        if (!main) {
          main = m;
          m.orn = name;
          m.written = n.dur;
          m.ornOffset = p - n.pitch;
          if (n.art) m.art = n.art;
        } else m.ornOf = main.id;
        if (n.slur && t + d >= n.tick + n.dur) m.slur = true;
        made.push(m);
        t += d;
      }
      this.sortNotes(tr);
    }
    if (made.length) {
      this.sel = new Set(made.map((n) => n.id));
      this.anchor = null;
      this.last = null;
    }
    this.message = name;
    return made;
  }

  // ---- measures, loop, markers ----------------------------------------------

  shiftAll(fromTick, delta) {
    const s = this.song;
    for (const t of s.tracks) for (const n of t.notes) if (n.tick >= fromTick) n.tick += delta;
    for (const m of s.markers) if (m.tick >= fromTick) m.tick += delta;
    for (const t of s.tempos) if (t.tick >= fromTick && t.tick > 0) t.tick += delta;
    if (s.loop) {
      if (s.loop.from >= fromTick) s.loop.from += delta;
      if (s.loop.to >= fromTick) s.loop.to += delta;
      if (s.loop.to <= s.loop.from) s.loop = null;
    }
  }

  // Add an empty measure after the one the cursor is in.
  addMeasure() {
    const at = (this.measure + 1) * this.mt;
    this.shiftAll(at, this.mt);
    this.song.measures++;
    this.message = 'Measure added';
  }

  // Remove the measure the cursor is in, with everything in it.
  removeMeasure() {
    const s = this.song, mt = this.mt;
    if (s.measures <= 1) {
      for (const t of s.tracks) t.notes = [];
      return;
    }
    const a = this.measure * mt, b = a + mt;
    for (const t of s.tracks) t.notes = t.notes.filter((n) => n.tick < a || n.tick >= b);
    s.markers = s.markers.filter((m) => m.tick < a || m.tick >= b);
    s.tempos = s.tempos.filter((t) => t.tick === 0 || t.tick < a || t.tick >= b);
    this.shiftAll(b, -mt);
    s.measures--;
    this.clearSel();
    this.last = null;
    this.setTick(Math.min(a, (s.measures - 1) * mt));
    this.message = 'Measure removed';
  }

  loopStart() {
    const a = this.measure * this.mt;
    const to = this.song.loop && this.song.loop.to > a ? this.song.loop.to : a + this.mt;
    this.song.loop = { from: a, to };
    this.message = 'Loop starts at measure ' + (this.measure + 1);
  }

  loopEnd() {
    const b = (this.measure + 1) * this.mt;
    const from = this.song.loop && this.song.loop.from < b ? this.song.loop.from : b - this.mt;
    this.song.loop = { from, to: b };
    this.message = 'Loop ends after measure ' + (this.measure + 1);
  }

  // Loop the selection if there is one, otherwise leave the loop range alone.
  loopFromSelection() {
    const notes = this.selected();
    if (!notes.length) return false;
    const a = Math.floor(Math.min(...notes.map((n) => n.tick)) / this.mt) * this.mt;
    const b = Math.ceil(Math.max(...notes.map((n) => n.tick + n.dur)) / this.mt) * this.mt;
    this.song.loop = { from: a, to: b };
    return true;
  }

  addMarker(text) {
    const s = this.song;
    s.markers = s.markers.filter((m) => m.tick !== this.tick);
    if (text) s.markers.push({ tick: this.tick, text });
    s.markers.sort((a, b) => a.tick - b.tick);
  }

  // ---- mouse edits ----------------------------------------------------------

  click(tick, track = this.track) {
    this.clearSel();
    this.track = track;
    this.last = null;
    this.setTick(tick);
  }

  draw(pitch, tick, dur = this.dur) {
    const n = this.add(this.tr, pitch, tick, dur);
    this.sortNotes();
    this.sel = new Set([n.id]);
    this.anchor = null;
    this.last = { tick, track: this.track, ids: [n.id] };
    this.lastPitch = pitch;
    this.tick = tick;
    this.hear([n]);
    return n;
  }

  // Move notes by a whole drag (from their positions at drag start).
  nudge(notes, dTick, dPitch) {
    const minTick = Math.min(...notes.map((n) => n.tick));
    if (minTick + dTick < 0) dTick = -minTick;
    for (const n of notes) {
      n.tick += dTick;
      n.pitch = Math.max(0, Math.min(127, n.pitch + dPitch));
      this.grow(n.tick + n.dur - 1);
    }
  }
}

// ---- MIDI takes ---------------------------------------------------------------

// raw: [{ pitch, vel, start, end }] in song seconds. grid in ticks.
export function quantizeTake(song, raw, grid) {
  return raw
    .filter((r) => r.end > r.start && r.start >= 0)
    .map((r) => {
      const a = Math.round(secToTick(song, r.start) / grid) * grid;
      const len = secToTick(song, r.end) - secToTick(song, r.start);
      return { id: newId(), pitch: r.pitch, vel: Math.max(0.05, Math.min(1, r.vel)), tick: a, dur: Math.max(grid, Math.round(len / grid) * grid), gate: 1 };
    });
}

export { tickToSec };
