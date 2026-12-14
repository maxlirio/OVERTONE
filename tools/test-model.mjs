// Every editing action a shortcut can trigger, checked against the song data.
//   node tools/test-model.mjs

import { Editor, DURATIONS, quantizeTake } from '../js/model/editor.js';
import { newSong, newTrack, normalizeSong, PPQ, WHOLE, measureTicks, letterPc, nearestPitch, stepInScale, tickToSec, secToTick, setTempo } from '../js/model/song.js';
import { normalizePatch, presets, defaultPatch, applyStretch, applyTilt, applyShape } from '../js/model/sound.js';
import { History } from '../js/model/history.js';
import { layoutMeasure, spell, keyFifths, keySignature, staffOf, staffNotes, splitValue, pitchAtDiat, CLEFS } from '../js/model/notation.js';
import { encodeMidi } from '../js/model/midifile.js';

let failed = 0, passed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${!ok && detail ? '  — ' + detail : ''}`);
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fresh = () => {
  const s = newSong();
  s.tracks.push(newTrack(presets()[1]));
  return new Editor(s);
};
const pitches = (e, t = e.tr) => t.notes.map((n) => n.pitch);
const ticks = (e, t = e.tr) => t.notes.map((n) => n.tick);
const durs = (e, t = e.tr) => t.notes.map((n) => n.dur);
const Q = PPQ;

console.log('\nNote entry (A-G, Shift+A-G, Option+2-8, 8 = rest)');
{
  const e = fresh();
  'CDEFGAB'.split('').forEach((l) => e.enterLetter(l));
  check('letters write a scale upward from middle C', eq(pitches(e), [60, 62, 64, 65, 67, 69, 71]), pitches(e));
  check('each note moves the cursor on by a quarter', eq(ticks(e), [0, Q, 2 * Q, 3 * Q, 4 * Q, 5 * Q, 6 * Q]) && e.tick === 7 * Q);
  e.enterLetter('C');
  check('a letter picks the octave nearest the last note', pitches(e)[7] === 72, pitches(e));
  check('the song grows to fit', e.song.measures >= 2);
}
{
  const e = fresh();
  e.song.key = { tonic: 7, mode: 'major' };
  e.enterLetter('F');
  check('F in G major is F sharp', pitches(e)[0] % 12 === 6, pitches(e));
  e.song.key = { tonic: 5, mode: 'major' };
  e.enterLetter('B');
  check('B in F major is B flat', pitches(e)[1] % 12 === 10, pitches(e));
  e.song.key = { tonic: 9, mode: 'minor' };
  check('A minor has no accidentals', 'CDEFGAB'.split('').every((l) => [0, 2, 4, 5, 7, 9, 11].includes(letterPc(e.song.key, l))));
}
{
  const e = fresh();
  e.enterLetter('C');
  e.addToChord('E');
  e.addToChord('G');
  check('Shift+letter stacks onto the chord just entered', eq(pitches(e), [60, 64, 67]) && eq(ticks(e), [0, 0, 0]) && e.tick === Q, pitches(e));
  e.addInterval(8);
  check('Option+8 adds an octave above the top note', pitches(e).includes(79), pitches(e));
  e.addInterval(3, true);
  check('Shift+Option+3 adds a third below the bottom note', pitches(e).includes(57), pitches(e));
}
{
  const e = fresh();
  e.enterLetter('C');
  e.rest();
  e.enterLetter('D');
  check('8 leaves a gap the length of the current note', eq(ticks(e), [0, 2 * Q]));
  e.click(0);
  e.enterLetter('G');
  check('typing on an existing note replaces it', eq(pitches(e), [67, 62]) && e.tr.notes.length === 2, pitches(e));
  e.click(0);
  e.rest();
  check('8 on a note turns it into a rest', eq(pitches(e), [62]));
}

console.log('\nDurations (1-7, dot, tie, tuplets, lengthen/shorten)');
{
  const e = fresh();
  const got = [];
  for (let k = 1; k <= 7; k++) {
    e.number(k);
    got.push(e.dur);
  }
  check('1-7 are whole, half, quarter, 8th, 16th, 32nd, 64th', eq(got, [1920, 960, 480, 240, 120, 60, 30]), got);
  e.number(4);
  e.enterLetter('C');
  e.enterLetter('D');
  check('the chosen length carries to the next notes', eq(durs(e), [240, 240]) && e.tick === 480);
  e.click(0);
  e.number(2);
  check('a number on an existing note changes that note', eq(durs(e), [960, 240]));
}
{
  const e = fresh();
  e.toggleDot();
  check('dot makes a quarter 1.5 beats', e.dur === 720);
  e.enterLetter('C');
  check('and is used for entry', e.tick === 720);
  e.toggleDot();
  e.setTuplet(3);
  check('Shift+3: three notes fit in two', e.dur === 320);
  e.enterLetter('D'); e.enterLetter('E'); e.enterLetter('F');
  check('a triplet lands back on the beat', e.tick === 720 + 960);
  e.setTuplet(3);
  check('pressing it again turns it off', e.dur === 480);
  e.setTuplet(5);
  check('Shift+5: five in the time of four', e.dur === 384);
}
{
  const e = fresh();
  e.enterLetter('C');
  e.tie();
  check('tie makes the last note longer and moves on', eq(durs(e), [960]) && e.tick === 960);
  e.scaleLength(true);
  check('lengthen doubles', eq(durs(e), [1920]));
  e.scaleLength(false);
  e.scaleLength(false);
  check('shorten halves', eq(durs(e), [480]));
}

console.log('\nPitch (arrows, octave, semitone, accidentals)');
{
  const e = fresh();
  e.enterLetter('E');
  e.click(0);
  e.movePitch(1);
  check('up moves one scale step (E to F)', eq(pitches(e), [65]));
  e.movePitch(1);
  check('and the next is a whole step (F to G)', eq(pitches(e), [67]));
  e.movePitch(-1, 'octave');
  check('Cmd+down drops an octave', eq(pitches(e), [55]));
  e.movePitch(1, 'semi');
  check('semitone step', eq(pitches(e), [56]));
  e.movePitch(-1, 'semi');
  e.accidental(1);
  check('= sharpens', eq(pitches(e), [56]));
  e.accidental(0);
  check('0 puts it back to natural', eq(pitches(e), [55]));
  e.accidental(-1);
  check('- flattens', eq(pitches(e), [54]));
  e.click(Q);
  e.enterLetter('A');
  e.accidental(-1, true);
  check('Shift+- flattens the note just entered', pitches(e)[1] === 56, pitches(e));
  check('scale steps cross the octave correctly', stepInScale({ tonic: 0, mode: 'major' }, 71, 1) === 72 && stepInScale({ tonic: 0, mode: 'major' }, 60, -1) === 59);
  check('nearest octave picks the closer side', nearestPitch(11, 60) === 59 && nearestPitch(7, 60) === 55 && nearestPitch(5, 60) === 65);
}

console.log('\nCursor (arrows, measures, Home/End, go to measure, tracks)');
{
  const e = fresh();
  e.number(2); e.enterLetter('C'); // half at 0
  e.number(4); e.enterLetter('D'); // 8th at 960
  e.home();
  e.move(1);
  check('right goes to the next note', e.tick === 960);
  e.move(1);
  check('then to the end of that note', e.tick === 1200);
  e.move(1);
  check('then steps through empty space by the current length', e.tick === 1440);
  e.move(-1); e.move(-1);
  check('left goes back to the previous note', e.tick === 960);
  e.move(-1);
  check('left steps back by the current length through a long note', e.tick === 720);
  e.moveMeasure(1);
  check('Cmd+right goes to the next measure', e.tick === 1920);
  e.setTick(2000);
  e.moveMeasure(-1);
  check('Cmd+left goes to the start of this measure first', e.tick === 1920);
  e.moveMeasure(-1);
  check('then to the one before', e.tick === 0);
  e.end();
  check('End goes after the last note', e.tick === 1200);
  e.gotoMeasure(5);
  check('go to measure 5', e.tick === 4 * 1920);
  e.moveTrack(1);
  check('Cmd+Shift+down goes to the next track', e.track === 1);
  e.moveTrack(1);
  check('and stops at the last one', e.track === 1);
}

console.log('\nSelection, delete, copy, paste, repeat');
{
  const e = fresh();
  'CDEF'.split('').forEach((l) => e.enterLetter(l));
  e.home();
  e.move(1, true); e.move(1, true);
  check('Shift+right selects note by note', e.sel.size === 2);
  e.move(-1, true);
  check('Shift+left shrinks it', e.sel.size === 1);
  e.home(); e.moveTrack(1); e.enterLetter('G'); e.moveTrack(-1);
  e.home();
  e.move(1, true);
  e.extendTracks(1);
  check('Shift+down takes in the part below', e.sel.size === 2);
  e.clearSel();
  e.selectTrack();
  check('Cmd+A selects the track', e.sel.size === 4);
  e.selectAll();
  check('Cmd+Shift+A selects every track', e.sel.size === 5);
  e.clearSel();
  check('Esc clears it', e.sel.size === 0);
}
{
  const e = fresh();
  'CDEF'.split('').forEach((l) => e.enterLetter(l));
  e.home(); e.move(1, true); e.move(1, true);
  e.copy();
  e.end();
  e.paste();
  check('copy and paste at the cursor', eq(pitches(e), [60, 62, 64, 65, 60, 62]) && eq(ticks(e).slice(4), [4 * Q, 5 * Q]) && e.tick === 6 * Q, pitches(e) + ' ' + ticks(e));
  e.cut();
  check('cut removes the selection', e.tr.notes.length === 4);
  e.home();
  e.del();
  check('Delete removes the note under the cursor', eq(pitches(e), [62, 64, 65]) && e.tick === 0);
  e.end();
  e.backspace();
  check('Backspace removes the note before the cursor and steps back', eq(pitches(e), [62, 64]) && e.tick === 3 * Q, pitches(e) + ' @' + e.tick);
}
{
  const e = fresh();
  e.enterLetter('C'); e.enterLetter('E');
  e.selectTrack();
  e.duplicate();
  check('R repeats the selection straight after itself', eq(pitches(e), [60, 64, 60, 64]) && eq(ticks(e), [0, Q, 2 * Q, 3 * Q]) && e.tick === 4 * Q);
  const f = fresh();
  f.enterLetter('G');
  f.duplicate();
  check('R with no selection repeats the note just entered', eq(pitches(f), [55, 55]) && eq(ticks(f), [0, Q]) && f.tick === 2 * Q);
}

console.log('\nModes (I), number-key modes, dynamics, articulations, ornaments');
{
  const e = fresh();
  e.cycleMode();
  check('I: chord mode', e.mode === 'chord');
  e.enterLetter('C'); e.enterLetter('E'); e.enterLetter('G');
  check('chord mode stacks notes and keeps the cursor', eq(ticks(e), [0, 0, 0]) && e.tick === 0 && eq(pitches(e), [60, 64, 67]));
  e.cycleMode();
  check('I again: insert mode', e.mode === 'insert');
  e.enterLetter('A');
  check('insert mode pushes what follows to the right', eq(ticks(e), [0, Q, Q, Q]) && e.tr.notes[0].pitch % 12 === 9, ticks(e) + ' ' + pitches(e));
  e.backspace();
  check('and Backspace closes the gap again', eq(ticks(e), [0, 0, 0]), ticks(e));
  e.cycleMode();
  check('I a third time: back to melody', e.mode === 'melody');
}
{
  const e = fresh();
  e.enterLetter('C');
  e.setNumMode('dynamic');
  e.number(1);
  check('dynamics mode: 1 is ppp on the note just entered', e.tr.notes[0].vel === 0.15 && e.vel === 0.15);
  e.number(8);
  check('8 is fff', e.tr.notes[0].vel === 1);
  e.setNumMode('artic');
  e.number(1);
  check('articulations mode: 1 is staccato (half length sounds)', e.tr.notes[0].gate === 0.5 && e.tr.notes[0].dur === Q);
  e.number(1);
  check('pressing staccato again removes it', e.tr.notes[0].gate === 1);
  e.tr.notes[0].vel = 0.5;
  e.number(6);
  check('6 is an accent (louder)', e.tr.notes[0].vel === 0.65);
  e.setNumMode('compose');
  e.number(3);
  check('back in composing mode the numbers are lengths again', e.base === Q);
}
{
  const mk = () => {
    const e = fresh();
    e.enterLetter('C');
    e.setNumMode('ornament');
    return e;
  };
  let e = mk();
  e.number(1);
  check('trill alternates with the note above for the same total length', eq(pitches(e).slice(0, 4), [60, 62, 60, 62]) && durs(e).reduce((a, b) => a + b) === Q && e.tr.notes.length === 8, pitches(e));
  e = mk();
  e.number(2);
  check('mordent dips to the note below', eq(pitches(e), [60, 59, 60]) && durs(e).reduce((a, b) => a + b) === Q);
  e = mk();
  e.number(4);
  check('turn goes above, on, below, on', eq(pitches(e), [62, 60, 59, 60]) && eq(durs(e), [120, 120, 120, 120]));
  e = mk();
  e.number(6);
  check('tremolo repeats the note', pitches(e).every((p) => p === 60) && e.tr.notes.length === 8);
  e = mk();
  e.setNumMode('compose'); e.enterLetter('G'); e.home(); e.setNumMode('ornament');
  e.number(7);
  check('glissando runs to the next note', eq(pitches(e), [60, 59, 58, 57, 56, 55]) && durs(e).slice(0, 5).reduce((a, b) => a + b) === Q, pitches(e));
}

console.log('\nMeasures, loop, markers');
{
  const e = fresh();
  for (let i = 0; i < 12; i++) e.enterLetter('C'); // 3 measures of quarters
  e.gotoMeasure(2);
  const before = e.song.measures;
  e.addMeasure();
  check('add measure opens an empty one after the cursor', e.song.measures === before + 1 && e.tr.notes.filter((n) => n.tick >= 2 * 1920 && n.tick < 3 * 1920).length === 0 && e.tr.notes.length === 12);
  e.gotoMeasure(1);
  e.removeMeasure();
  check('remove measure deletes it and closes up', e.song.measures === before && e.tr.notes.length === 8, ticks(e));
  check('later notes moved one measure earlier', eq(ticks(e).slice(0, 4), [0, Q, 2 * Q, 3 * Q]) && ticks(e)[4] === 2 * 1920, ticks(e));
  e.gotoMeasure(2);
  e.loopStart();
  e.gotoMeasure(3);
  e.loopEnd();
  check('[ and ] set the loop to measures 2-3', eq(e.song.loop, { from: 1920, to: 3 * 1920 }), JSON.stringify(e.song.loop));
  e.addMarker('Chorus');
  check('a marker sits at the cursor', eq(e.song.markers, [{ tick: 2 * 1920, text: 'Chorus' }]));
}

console.log('\nMouse edits, MIDI takes, undo, files');
{
  const e = fresh();
  const n = e.draw(64, 240, 480);
  check('drawing a note selects it', e.sel.has(n.id) && e.tick === 240);
  e.nudge([n], -1000, 3);
  check('dragging cannot go before the start', n.tick === 0 && n.pitch === 67);
}
{
  const s = newSong();
  const take = quantizeTake(s, [{ pitch: 60, vel: 0.7, start: 0.02, end: 0.49 }, { pitch: 64, vel: 0.9, start: 0.51, end: 0.6 }, { pitch: 67, vel: 0.5, start: 1.24, end: 1.26 }], PPQ / 4);
  check('a played take snaps to the grid', eq(take.map((n) => n.tick), [0, 480, 1200]) && eq(take.map((n) => n.dur), [480, 120, 120]), JSON.stringify(take.map((n) => [n.tick, n.dur])));
  const tri = quantizeTake(s, [{ pitch: 60, vel: 0.7, start: 1 / 3 + 0.01, end: 0.5 }], PPQ / 3);
  check('triplet grid', tri[0].tick === 320);
}
{
  const e = fresh();
  const h = new History();
  h.reset(e.song);
  e.enterLetter('C'); h.commit(e.song);
  e.enterLetter('D'); h.commit(e.song);
  let s = h.undo();
  check('undo steps back one edit', s.tracks[0].notes.length === 1);
  s = h.redo();
  check('redo brings it back', s.tracks[0].notes.length === 2);
  check('nothing to commit when nothing changed', h.commit(s) === false);
  const g = new History();
  const o = { v: 0 };
  g.reset(o);
  for (let i = 1; i <= 5; i++) { o.v = i; g.commit(o, 'slider'); }
  check('a slider drag is one undo step', g.undo().v === 0);
}
{
  const e = fresh();
  'CEG'.split('').forEach((l) => e.enterLetter(l));
  setTempo(e.song, 960, 90);
  const round = normalizeSong(JSON.parse(JSON.stringify(e.song)));
  check('a song survives saving and loading unchanged', eq(round, e.song));
  check('junk input still gives a playable song', normalizeSong({ tracks: [{ notes: [{ pitch: 'x' }, { pitch: 300, tick: -5, dur: 0 }] }] }).tracks[0].notes.every((n) => n.pitch <= 127 && n.tick >= 0 && n.dur >= 1));
  const old = normalizeSong({ title: 'Old', tracks: [{ sound: { partials: [{ ratio: 1, level: 1 }] }, notes: [{ pitch: 60, tick: 9600, dur: 480 }] }] });
  check('an older file with fields missing opens with defaults', old.tracks[0].sound.amp.points.length > 0 && old.tracks[0].notes[0].gate === 1 && old.measures >= 6 && old.tempos[0].bpm === 120);
  for (const p of presets()) if (!eq(normalizePatch(JSON.parse(JSON.stringify(p))), p)) check('sound round trip: ' + p.name, false);
  check('every starter sound survives saving and loading unchanged', true);
  check('seconds and ticks convert both ways across a tempo change', Math.abs(secToTick(e.song, tickToSec(e.song, 3333)) - 3333) < 1e-6);
}
{
  const p = defaultPatch();
  applyShape(p, 'saw', 8);
  check('saw recipe: level 1/n', p.partials.length === 8 && Math.abs(p.partials[3].level - 0.25) < 1e-9);
  applyTilt(p, 6);
  check('tilt: 6 dB per octave quieter', Math.abs(p.partials[1].level / 0.5 - 10 ** (-6 / 20)) < 1e-9);
  applyStretch(p, 0.001);
  check('stretch pushes overtones sharp, more so higher up', p.partials[0].ratio > 1 && p.partials[7].ratio / 8 > p.partials[1].ratio / 2);
}
{
  const e = fresh();
  'CEG'.split('').forEach((l) => e.enterLetter(l));
  const m = encodeMidi(e.song);
  const tag = String.fromCharCode(...m.slice(0, 4));
  const nTracks = (m[10] << 8) | m[11];
  let ons = 0;
  for (let i = 0; i < m.length - 2; i++) if (m[i] === 0x90 && [60, 64, 67].includes(m[i + 1]) && m[i + 2] > 0) ons++;
  check('MIDI file: header, a track per part plus tempo, three note-ons', tag === 'MThd' && nTracks === 3 && ((m[12] << 8) | m[13]) === PPQ && ons === 3, `${tag} ${nTracks} ${ons}`);
}

console.log('\nChords');
{
  const e = fresh();
  e.enterLetter('C');
  e.buildChord(1);
  check('Build chord: major on the note just entered', eq(pitches(e), [60, 64, 67]) && new Set(ticks(e)).size === 1 && new Set(durs(e)).size === 1, pitches(e).join(' '));
  e.enterLetter('D');
  e.buildChord(0);
  check('Triad in the key: D in C major gives D F A (minor)', eq(pitches(e).slice(3), [62, 65, 69]), pitches(e).join(' '));
  e.enterLetter('G');
  e.buildChord(7);
  check('a dominant 7th has four notes', eq(pitches(e).slice(6), [67, 71, 74, 77]));
  e.buildChord(7);
  check('building the same chord twice adds nothing', e.tr.notes.length === 10);
  const f = fresh();
  'CEG'.split('').forEach((l) => f.enterLetter(l));
  f.selectTrack();
  f.buildChord(2);
  check('with several notes selected, each becomes a chord', f.tr.notes.length === 9 && eq(pitches(f).slice(0, 3), [60, 63, 67]), pitches(f).join(' '));
  const g = fresh();
  g.buildChord(1);
  check('with no note to build on it says so and does nothing', g.tr.notes.length === 0 && !!g.message);
  const ev = layoutMeasure(e.song, e.tr.notes, 0);
  check('on the staff each chord is one stem with all its notes', eq(ev.filter((x) => !x.rest).map((x) => x.notes.length), [3, 3, 4]));
}

console.log('\nSlurs, articulation marks, ornament signs');
{
  const e = fresh();
  'CDEF'.split('').forEach((l) => e.enterLetter(l));
  e.selectTrack();
  e.slur();
  check('S slurs the selected notes: every one but the last runs into the next', eq(e.tr.notes.map((n) => !!n.slur), [true, true, true, false]));
  const ev = layoutMeasure(e.song, e.tr.notes, 0);
  check('the staff gets the slur on those notes', eq(ev.map((x) => !!x.notes[0].slur), [true, true, true, false]));
  const song2 = normalizeSong(JSON.parse(JSON.stringify(e.song)));
  check('a slur is saved with the song', eq(song2.tracks[0].notes.map((n) => !!n.slur), [true, true, true, false]));
  e.slur();
  check('S again takes the slur off', e.tr.notes.every((n) => !n.slur));
  const one = fresh();
  one.enterLetter('C');
  one.slur();
  one.enterLetter('D');
  check('with nothing selected, S slurs the note just entered into the next', eq(one.tr.notes.map((n) => !!n.slur), [true, false]));
  const a = fresh();
  a.enterLetter('C');
  a.articulate(0);
  check('staccato marks the note and halves how long it sounds', a.tr.notes[0].art === 'Staccato' && a.tr.notes[0].gate === 0.5 && layoutMeasure(a.song, a.tr.notes, 0)[0].notes[0].art === 'Staccato');
  a.articulate(0);
  check('staccato again removes the mark and the shortening', !a.tr.notes[0].art && a.tr.notes[0].gate === 1);
  a.articulate(5);
  check('an accent is marked and is louder', a.tr.notes[0].art === 'Accent' && a.tr.notes[0].vel > 0.8);
  check('the mark is saved with the song', normalizeSong(JSON.parse(JSON.stringify(a.song))).tracks[0].notes[0].art === 'Accent');
  const o = fresh();
  o.setDuration(1);
  o.enterLetter('C');
  o.ornament(0);
  const played = o.tr.notes.length, w = layoutMeasure(o.song, staffNotes(o.tr)[0], 0).filter((x) => !x.rest);
  check('a trill plays as many notes but is written as one half note with a trill sign', played >= 8 && w.length === 1 && w[0].base === 1 && w[0].notes[0].orn === 'Trill' && w[0].notes[0].pitch === 60, `${played} played, ${w.length} written`);
  const tn = fresh();
  tn.setDuration(1);
  tn.enterLetter('C');
  tn.ornament(3);
  const wt = layoutMeasure(tn.song, staffNotes(tn.tr)[0], 0).filter((x) => !x.rest);
  check('a turn starts on the note above but is written on the note itself', tn.tr.notes[0].pitch === 62 && wt[0].notes[0].pitch === 60 && wt[0].notes[0].orn === 'Turn');
  const back = normalizeSong(JSON.parse(JSON.stringify(o.song)));
  check('an ornament is saved with the song', layoutMeasure(back, staffNotes(back.tracks[0])[0], 0).filter((x) => !x.rest).length === 1);
  o.clearSel();
  o.sel = new Set([o.tr.notes[0].id]);
  o.ornament(0);
  check('the same ornament again puts the plain note back', o.tr.notes.length === 1 && o.tr.notes[0].dur === 960 && o.tr.notes[0].pitch === 60 && !o.tr.notes[0].orn);
}

console.log('\nSheet music: what gets written on the staff');
{
  const song = newSong();
  const N = (pitch, tick, dur) => ({ id: 'n' + pitch + '_' + tick, pitch, tick, dur });
  const lay = (notes, m = 0, s = song) => layoutMeasure(s, notes, m);
  const shape = (ev) => ev.map((e) => (e.rest ? 'r' : 'n') + e.base + (e.dots ? '.' : '') + (e.tuplet ? 't' : '')).join(' ');
  check('key signatures: C none, G one sharp, F one flat, E minor one sharp, E♭ three flats', eq([0, 7, 5, 3].map((t) => keyFifths({ tonic: t, mode: 'major' })).concat(keyFifths({ tonic: 4, mode: 'minor' })), [0, 1, -1, -3, 1]));
  check('a key signature sits on the right lines in treble and bass', eq(keySignature(2, 'treble').map((k) => k.pos), [8, 5]) && eq(keySignature(-2, 'bass').map((k) => k.pos), [2, 5]));
  const sp = (p, f) => { const x = spell(p, f); return 'CDEFGAB'[x.letter] + (x.alter > 0 ? '#' : x.alter < 0 ? 'b' : '') + (Math.floor(x.diat / 7)); };
  check('spelling follows the key: F♯ in G, B♭ in F, E♯ in F♯ major, middle C is C4', eq([sp(66, 1), sp(70, -1), sp(65, 6), sp(60, 0), sp(61, -3)], ['F#4', 'Bb4', 'E#4', 'C4', 'Db4']), [sp(66, 1), sp(70, -1), sp(65, 6), sp(60, 0), sp(61, -3)].join(' '));
  check('middle C is one ledger line below the treble staff and one above the bass staff', spell(60, 0).diat - CLEFS.treble.bottom === -2 && spell(60, 0).diat - CLEFS.bass.bottom === 10);
  check('clicking a line gives the note the key signature means', pitchAtDiat(CLEFS.treble.bottom + 8, 1) === 78 && pitchAtDiat(CLEFS.treble.bottom + 8, 0) === 77);
  check('an empty measure is one whole rest', eq(shape(lay([])), 'r0') && lay([])[0].whole);
  check('four quarter notes', eq(shape(lay([0, 1, 2, 3].map((i) => N(60 + i, i * Q, Q)))), 'n2 n2 n2 n2'));
  check('a quarter on beat 2 gets rests around it', eq(shape(lay([N(60, Q, Q)])), 'r2 n2 r1'), shape(lay([N(60, Q, Q)])));
  check('a dotted quarter and an eighth', eq(shape(lay([N(60, 0, Q * 1.5), N(62, Q * 1.5, Q / 2)])), 'n2. n3 r1'), shape(lay([N(60, 0, Q * 1.5), N(62, Q * 1.5, Q / 2)])));
  const tied = lay([N(60, Q * 3, Q * 2)]), tied2 = lay([N(60, Q * 3, Q * 2)], 1);
  check('a note across the barline is split and tied', tied[tied.length - 1].notes[0].tieOut && tied2[0].notes[0].tieIn && eq(shape(tied2), 'n2 r2 r1'), shape(tied) + ' | ' + shape(tied2));
  check('five sixteenths long becomes a quarter tied to a sixteenth', eq(shape(lay([N(60, 0, Q * 1.25)])).split(' ').slice(0, 2), ['n2', 'n4']) && lay([N(60, 0, Q * 1.25)])[0].notes[0].tieOut);
  check('a triplet of eighths is written as three eighths marked 3', eq(shape(lay([0, 1, 2].map((i) => N(60, i * 160, 160)))), 'n3t n3t n3t r2 r1'), shape(lay([0, 1, 2].map((i) => N(60, i * 160, 160)))));
  const ch = lay([N(60, 0, Q), N(64, 0, Q), N(67, 0, Q)]);
  check('notes that start together are one chord, lowest first', ch[0].notes.length === 3 && eq(ch[0].notes.map((n) => n.pitch), [60, 64, 67]));
  const acc = lay([N(66, 0, Q), N(66, Q, Q), N(65, Q * 2, Q), N(66, Q * 3, Q)]).map((e) => e.notes[0].acc);
  check('an accidental is written once, lasts the measure, and is cancelled with a natural', eq(acc, [1, null, 0, 1]), JSON.stringify(acc));
  const g = { ...song, key: { tonic: 7, mode: 'major' } };
  check('a note in the key signature needs no accidental; leaving it does', eq(lay([N(66, 0, Q), N(65, Q, Q)], 0, g).filter((e) => !e.rest).map((e) => e.notes[0].acc), [null, 0]));
  const beams = lay([0, 1, 2, 3].map((i) => N(60, i * (Q / 2), Q / 2)).concat([N(62, Q * 2, Q)]));
  check('eighths are beamed in pairs within the beat; a quarter is not', beams[0].beam && beams[0].beam === beams[1].beam && beams[2].beam === beams[3].beam && beams[1].beam !== beams[2].beam && !beams[4].beam);
  const six = { ...song, timeSig: [6, 8] };
  const b6 = layoutMeasure(six, [0, 1, 2, 3, 4, 5].map((i) => N(60, i * 240, 240)), 0);
  check('in 6/8 eighths are beamed in threes', b6[0].beam === b6[2].beam && b6[3].beam === b6[5].beam && b6[2].beam !== b6[3].beam);
  const tr = (ps, staff) => ({ staff, notes: ps.map((p, i) => N(p, i * Q, Q)) });
  check('auto staff: high notes treble, low notes bass, a wide range a grand staff', eq([staffOf(tr([72, 76, 79])), staffOf(tr([36, 43, 48])), staffOf(tr([36, 60, 84])), staffOf(tr([])), staffOf(tr([36], 'alto'))], ['treble', 'bass', 'grand', 'treble', 'alto']));
  const gs = staffNotes(tr([48, 59, 60, 72]), 'grand');
  check('a grand staff puts middle C and above on top, the rest below', eq(gs.map((x) => x.map((n) => n.pitch)), [[60, 72], [48, 59]]));
  const three = { ...song, timeSig: [3, 4] };
  check('a full measure of 3/4 is a dotted half', eq(shape(layoutMeasure(three, [N(60, 0, Q * 3)], 0)), 'n1.'));
  const total = (ev) => ev.reduce((a, e) => a + e.ticks, 0);
  let whole = true;
  for (let k = 0; k < 200; k++) {
    const notes = [];
    let t = 0;
    while (t < WHOLE * 2) { const d = [30, 60, 120, 160, 240, 360, 480, 720, 960][(k * 7 + notes.length * 3) % 9]; if ((k + notes.length) % 4) notes.push(N(60 + (notes.length % 12), t, d)); t += d; }
    for (const m of [0, 1]) if (total(lay(notes, m)) !== WHOLE) whole = false;
  }
  check('whatever the rhythm, the values written in a measure add up to the measure', whole);
  check('a staff choice is kept with the song', normalizeSong({ tracks: [{ ...newTrack(presets()[0]), staff: 'bass' }] }).tracks[0].staff === 'bass' && newTrack(presets()[0]).staff === 'auto');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
