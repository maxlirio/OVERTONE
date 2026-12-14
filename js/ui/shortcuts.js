// Every command in one table: what it is called, which keys trigger it, what it
// does. The key handler, the quick search (/) and the shortcut reference (⌥/)
// all read from here.

import { h, dialog, typing, IS_MAC } from './dom.js';
import { DURATION_NAMES, TUPLETS, ARTICULATIONS, ORNAMENTS, DYNAMICS } from '../model/editor.js';
import { KEY_PIANO } from './piano.js';

const CODE = {
  Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Backquote: '`',
  Space: 'Space', Enter: 'Enter', Backspace: 'Backspace', Delete: 'Delete', Escape: 'Escape', Home: 'Home', End: 'End',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
};

// "Cmd+Shift+Up" style name for a key event. Letters follow what is printed on
// the key; digits and symbols follow the key's position (so Shift+2 and
// Option+2 are still "2").
export function comboOf(e) {
  let key;
  if (e.code.startsWith('Digit')) key = e.code.slice(5);
  else if (CODE[e.code]) key = CODE[e.code];
  else if (e.key.length === 1 && /[a-z]/i.test(e.key) && !e.altKey) key = e.key.toUpperCase();
  else if (e.code.startsWith('Key')) key = e.code.slice(3);
  else return null;
  // off the Mac, Ctrl does what ⌘ does
  if (!IS_MAC) return (e.ctrlKey || e.metaKey ? 'Cmd+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + key;
  return (e.ctrlKey ? 'Ctrl+' : '') + (e.metaKey ? 'Cmd+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + key;
}

export function pretty(combo) {
  if (!IS_MAC) return combo.replace('Cmd+', 'Ctrl+').replace('Escape', 'Esc');
  return combo
    .replace('Ctrl+', '⌃').replace('Cmd+', '⌘').replace('Alt+', '⌥').replace('Shift+', '⇧')
    .replace('Up', '↑').replace('Down', '↓').replace('Left', '←').replace('Right', '→')
    .replace('Backspace', '⌫').replace('Delete', '⌦').replace('Enter', '↩').replace('Escape', 'Esc');
}

// edit: true means the command changes the song (one undo step).
export function buildActions(app) {
  const A = [];
  const ed = () => app.editor;
  const add = (group, label, keys, run, o = {}) => A.push({ group, label, keys: keys ? [].concat(keys) : [], run, view: 'song', edit: false, ...o });
  const edit = (group, label, keys, run, o = {}) => add(group, label, keys, run, { edit: true, ...o });

  for (const L of 'CDEFGAB') {
    edit('Note entry', `Note ${L}`, L, () => ed().enterLetter(L), { hide: L !== 'C', as: 'Enter a note by name', asKeys: 'A – G' });
    edit('Note entry', `Add ${L} to the chord`, 'Shift+' + L, () => ed().addToChord(L), { hide: L !== 'C', as: 'Add a note to the chord just entered', asKeys: '⇧A – ⇧G' });
  }
  for (let n = 2; n <= 8; n++) {
    const name = ['', '', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'octave'][n];
    edit('Note entry', `Add a ${name} above`, 'Alt+' + n, () => ed().addInterval(n), { hide: n !== 2, as: 'Add an interval above (2nd to octave)', asKeys: '⌥2 – ⌥8' });
    edit('Note entry', `Add a ${name} below`, 'Alt+Shift+' + n, () => ed().addInterval(n, true), { hide: n !== 2, as: 'Add an interval below', asKeys: '⌥⇧2 – ⌥⇧8' });
  }
  for (let k = 1; k <= 9; k++) {
    const label = k <= 7 ? `${DURATION_NAMES[k - 1]} note` : k === 8 ? 'Rest' : 'Number key 9';
    edit('Lengths', label, String(k), () => ed().number(k), { hide: k === 9 });
  }
  edit('Lengths', 'Dot (half as long again)', '.', () => ed().toggleDot());
  edit('Lengths', 'Tie (make the note longer)', ',', () => ed().tie());
  edit('Lengths', 'Lengthen', 'Alt+Shift+Right', () => ed().scaleLength(true));
  edit('Lengths', 'Shorten', 'Alt+Shift+Left', () => ed().scaleLength(false));
  for (const k of Object.keys(TUPLETS)) {
    const name = { 2: 'Duplet', 3: 'Triplet', 4: 'Quadruplet', 5: 'Quintuplet', 6: 'Sextuplet', 7: 'Septuplet', 9: 'Nonuplet' }[k];
    edit('Lengths', name, 'Shift+' + k, () => ed().setTuplet(+k));
  }

  edit('Pitch', 'Flat', '-', () => ed().accidental(-1));
  edit('Pitch', 'Sharp', '=', () => ed().accidental(1));
  edit('Pitch', 'Natural', '0', () => ed().accidental(0));
  edit('Pitch', 'Flat on the note just entered', 'Shift+-', () => ed().accidental(-1, true));
  edit('Pitch', 'Sharp on the note just entered', 'Shift+=', () => ed().accidental(1, true));
  edit('Pitch', 'Natural on the note just entered', 'Shift+0', () => ed().accidental(0, true));
  edit('Pitch', 'Up one step of the scale', 'Up', () => ed().movePitch(1));
  edit('Pitch', 'Down one step of the scale', 'Down', () => ed().movePitch(-1));
  edit('Pitch', 'Up an octave', 'Cmd+Up', () => ed().movePitch(1, 'octave'));
  edit('Pitch', 'Down an octave', 'Cmd+Down', () => ed().movePitch(-1, 'octave'));
  edit('Pitch', 'Up a semitone', 'Alt+Shift+Up', () => ed().movePitch(1, 'semi'));
  edit('Pitch', 'Down a semitone', 'Alt+Shift+Down', () => ed().movePitch(-1, 'semi'));

  add('Moving', 'Next note', 'Right', () => ed().move(1));
  add('Moving', 'Previous note', 'Left', () => ed().move(-1));
  add('Moving', 'Next measure', 'Cmd+Right', () => ed().moveMeasure(1));
  add('Moving', 'Previous measure', 'Cmd+Left', () => ed().moveMeasure(-1));
  add('Moving', 'Start of the track', 'Home', () => ed().home());
  add('Moving', 'End of the track', 'End', () => ed().end());
  add('Moving', 'Go to measure…', 'Cmd+G', () => app.gotoMeasure());
  add('Moving', 'Previous track', 'Cmd+Shift+Up', () => (ed().moveTrack(-1), app.tracksChanged(false)));
  add('Moving', 'Next track', 'Cmd+Shift+Down', () => (ed().moveTrack(1), app.tracksChanged(false)));

  add('Selecting', 'Extend selection right', 'Shift+Right', () => ed().move(1, true));
  add('Selecting', 'Extend selection left', 'Shift+Left', () => ed().move(-1, true));
  add('Selecting', 'Take in the track above', 'Shift+Up', () => ed().extendTracks(-1));
  add('Selecting', 'Take in the track below', 'Shift+Down', () => ed().extendTracks(1));
  add('Selecting', 'Select the whole track', 'Cmd+A', () => ed().selectTrack());
  add('Selecting', 'Select every track', 'Cmd+Shift+A', () => ed().selectAll());
  add('Selecting', 'Deselect', 'Escape', () => app.escape());

  edit('Editing', 'Delete', 'Delete', () => ed().del());
  edit('Editing', 'Delete and move left', 'Backspace', () => ed().backspace());
  edit('Editing', 'Repeat the selection', 'R', () => ed().duplicate());
  add('Editing', 'Undo', 'Cmd+Z', () => app.undo(), { view: 'any' });
  add('Editing', 'Redo', ['Cmd+Y', 'Cmd+Shift+Z'], () => app.redo(), { view: 'any' });
  add('Editing', 'Copy', 'Cmd+C', () => ed().copy());
  edit('Editing', 'Cut', 'Cmd+X', () => ed().cut());
  edit('Editing', 'Paste', 'Cmd+V', () => ed().paste());
  add('Editing', 'Cycle melody / chord / insert mode', 'I', () => ed().cycleMode());
  edit('Note entry', 'Slur', 'S', () => ed().slur());
  ['Triad in the key', 'Major', 'Minor'].forEach((name, i) => edit('Note entry', `Build a chord: ${name.toLowerCase()}`, i === 0 ? 'K' : null, () => ed().buildChord(i)));

  add('Playback', 'Play or stop from this measure', 'Space', () => app.space(), { view: 'any' });
  add('Playback', 'Resume from where it stopped', 'Shift+Space', () => app.resume());
  add('Playback', 'Go to the start', IS_MAC ? 'Ctrl+Space' : 'Cmd+Space', () => app.goStart());
  add('Playback', 'Loop on or off', 'L', () => app.toggleLoop());
  add('Playback', 'Metronome: count-in, always, off', null, () => app.cycleMetronome());
  add('Playback', 'Record live MIDI', 'Shift+R', () => app.toggleRecord());
  add('Playback', 'Write notes while playing keys, on or off', 'Shift+M', () => app.toggleWrite());
  add('Playback', 'Play the letter keys like a piano, on or off', '`', () => app.togglePlayKeys());

  edit('Measures', 'Add a measure', 'Cmd+Shift+Enter', () => ed().addMeasure());
  edit('Measures', 'Remove this measure', 'Cmd+Backspace', () => ed().removeMeasure());
  edit('Measures', 'Loop starts at this measure', '[', () => ed().loopStart());
  edit('Measures', 'Loop ends after this measure', ']', () => ed().loopEnd());
  edit('Measures', 'Add a marker here…', 'Cmd+E', () => app.addMarker());

  const tabs = [['document', 'Document'], ['note', 'Note'], ['artic', 'Articulation'], ['ornament', 'Ornament'], ['dynamic', 'Dynamic'], ['measure', 'Measure'], ['text', 'Text']];
  tabs.forEach(([id, name], i) => add('Toolbars', `${name} toolbar`, 'Cmd+' + (i + 1), () => app.songView.setTab(id)));
  ARTICULATIONS.forEach(([name], i) => edit('Articulations (⌘3, then number keys)', name, null, () => ed().articulate(i), { num: i + 1 }));
  ORNAMENTS.forEach((name, i) => edit('Ornaments (⌘4, then number keys)', name, null, () => ed().ornament(i), { num: i + 1 }));
  DYNAMICS.forEach(([name], i) => edit('Dynamics (⌘5, then number keys)', name, null, () => ed().dynamic(i), { num: i + 1 }));

  add('View', 'Zoom to normal', 'Cmd+0', () => app.songView.roll.zoomReset());
  add('View', 'Zoom in', 'Cmd+=', () => app.songView.roll.zoom(1.25));
  add('View', 'Zoom out', 'Cmd+-', () => app.songView.roll.zoom(0.8));
  add('View', 'Song', null, () => app.setView('song'), { view: 'any' });
  add('View', 'Sounds', null, () => app.setView('sound'), { view: 'any' });
  add('View', 'Manual: how to design sounds', null, () => app.setView('manual'), { view: 'any' });
  add('File', 'Record a new sound with the microphone…', null, () => app.recordSound(), { view: 'any' });
  add('File', 'New sound from an audio file…', null, () => app.importRecording(), { view: 'any' });
  add('File', 'Delete this sound…', null, () => app.deleteSound(), { view: 'any' });
  add('View', 'Find any command…', '/', () => openPalette(app), { view: 'any' });
  add('View', 'Keyboard shortcuts', 'Alt+/', () => openReference(app), { view: 'any' });

  add('File', 'Save now', 'Cmd+S', () => app.saveNow(), { view: 'any' });
  add('File', 'New song', null, () => app.newSong(), { view: 'any' });
  add('File', 'Open song…', null, () => app.openSong(), { view: 'any' });
  add('File', 'Export audio (WAV)…', null, () => app.exportWav(), { view: 'any' });
  add('File', 'Export MIDI…', null, () => app.exportMidi(), { view: 'any' });
  return A;
}

export class Keys {
  constructor(app) {
    this.app = app;
    this.actions = buildActions(app);
    this.map = new Map();
    for (const a of this.actions) for (const k of a.keys) this.map.set(k, a);
    this.down = new Map(); // key code -> pitch, for the letter-key piano
    addEventListener('keydown', (e) => this.onDown(e));
    addEventListener('keyup', (e) => this.onUp(e));
    addEventListener('blur', () => this.releaseAll());
    // The system Edit menu sends these when its Cut/Copy/Paste items are used.
    for (const type of ['copy', 'cut', 'paste']) {
      document.addEventListener(type, (e) => {
        if (typing(e) || app.view !== 'song' || document.querySelector('.scrim')) return;
        e.preventDefault();
        this.run(this.map.get({ copy: 'Cmd+C', cut: 'Cmd+X', paste: 'Cmd+V' }[type]));
      });
    }
  }

  pianoActive() {
    return this.app.view !== 'song' || this.app.playKeys;
  }

  run(a) {
    const app = this.app;
    if (!a) return;
    if (a.view === 'song' && app.view !== 'song') return;
    a.run();
    if (a.view === 'song') app.afterEdit({ commit: a.edit });
  }

  onDown(e) {
    if (typing(e) || document.querySelector('.scrim')) return;
    const app = this.app;
    const combo = comboOf(e);
    if (!combo) return;
    // letter keys as a piano
    if (this.pianoActive() && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      if (combo in KEY_PIANO) {
        e.preventDefault();
        if (!e.repeat && !this.down.has(e.code)) {
          const p = app.piano.keyBase + KEY_PIANO[combo];
          this.down.set(e.code, p);
          app.perfNote(true, p, 0.8);
        }
        return;
      }
      if (combo === 'Z' || combo === 'X') {
        e.preventDefault();
        app.shiftKeyOctave(combo === 'Z' ? -1 : 1);
        return;
      }
    }
    const a = this.map.get(combo);
    if (!a) return;
    if (a.view === 'song' && app.view !== 'song') return;
    e.preventDefault();
    this.run(a);
  }

  onUp(e) {
    const p = this.down.get(e.code);
    if (p == null) return;
    this.down.delete(e.code);
    this.app.perfNote(false, p);
  }

  releaseAll() {
    for (const p of this.down.values()) this.app.perfNote(false, p);
    this.down.clear();
  }
}

// "/" : type a few letters of any command and press Return.
export function openPalette(app) {
  const all = app.keys.actions.filter((a) => a.view === 'any' || a.view === app.view);
  let shown = [], at = 0;
  return dialog('Find a command', (close) => {
    const list = h('div', { class: 'body', style: { maxHeight: '46vh' } });
    const go = (a) => {
      close();
      app.keys.run(a);
    };
    const render = () => {
      const q = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      shown = all.filter((a) => q.every((w) => (a.label + ' ' + a.group).toLowerCase().includes(w))).slice(0, 60);
      at = Math.min(at, Math.max(0, shown.length - 1));
      list.replaceChildren(
        ...shown.map((a, i) => h('div', { class: 'pick' + (i === at ? ' on' : ''), onClick: () => go(a) }, h('span', { text: a.label }), h('span', { class: 'key', text: a.keys.map(pretty).join('  ') || a.group })))
      );
      const on = list.querySelector('.on');
      if (on) on.scrollIntoView({ block: 'nearest' });
    };
    const input = h('input', { type: 'text', placeholder: 'triplet, export, loop…', onInput: () => {
      at = 0;
      render();
    }, onKeydown: (e) => {
      if (e.key === 'ArrowDown') at = Math.min(shown.length - 1, at + 1);
      else if (e.key === 'ArrowUp') at = Math.max(0, at - 1);
      else if (e.key === 'Enter') return shown[at] && go(shown[at]);
      else return;
      e.preventDefault();
      render();
    } });
    render();
    return [input, list];
  });
}

// ⌥/ : the whole table.
export function openReference(app) {
  return dialog(
    'Keyboard shortcuts',
    () => {
      const grid = h('div', { class: 'keys-grid' });
      let group = null;
      for (const a of app.keys.actions) {
        if (a.hide) continue;
        const keys = a.asKeys || (a.num ? String(a.num) : a.keys.map(pretty).join('  '));
        if (!keys) continue;
        if (a.group !== group) grid.append(h('h4', { text: (group = a.group) }));
        grid.append(h('div', { class: 'k' }, h('span', { text: a.as || a.label }), h('span', { text: keys })));
      }
      grid.append(
        h('h4', { text: 'Letter-key piano (` in the song, always on in Sounds)' }),
        h('div', { class: 'k' }, h('span', { text: 'White keys' }), h('span', { text: 'A S D F G H J K L ;' })),
        h('div', { class: 'k' }, h('span', { text: 'Black keys' }), h('span', { text: 'W E   T Y U   O P' })),
        h('div', { class: 'k' }, h('span', { text: 'Octave down / up' }), h('span', { text: 'Z  X' }))
      );
      return h('div', { class: 'body' }, grid);
    },
    { wide: true }
  );
}
