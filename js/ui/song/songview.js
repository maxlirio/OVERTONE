// The song screen: tabbed toolbar, instruments and mixer on the left, the piano
// roll in the middle, a status line underneath.

import { h, clear, button, select, knob, menu, check } from '../dom.js';
import { Roll, trackColor } from './roll.js';
import { Staff } from './staff.js';
import { isKit } from '../../dsp/samples.js';
import { STAFF_TYPES, staffOf } from '../../model/notation.js';
import { DURATION_NAMES, ARTICULATIONS, ORNAMENTS, DYNAMICS, TUPLETS, MODES, CHORDS } from '../../model/editor.js';
import { PPQ, measureTicks, beatTicks, bpmAt, setTempo, NOTE_NAMES } from '../../model/song.js';

const TABS = [['document', 'Document'], ['note', 'Note'], ['artic', 'Articulation'], ['ornament', 'Ornament'], ['dynamic', 'Dynamic'], ['measure', 'Measure'], ['text', 'Text']];
const NUM_MODE = { note: 'compose', artic: 'artic', ornament: 'ornament', dynamic: 'dynamic' };
const LENGTH_LABELS = ['1', '1/2', '1/4', '1/8', '1/16', '1/32', '1/64'];

export class SongView {
  constructor(app) {
    this.app = app;
    this.tab = 'note';
    this.sideTab = 'instruments';
    this.pianoRoll = new Roll(app);
    this.staff = new Staff(app);
    this.look = 'staff'; // 'staff' (sheet music) or 'roll' (piano roll)
    this.tabsEl = h('div', { class: 'tabs' });
    this.toolEl = h('div', { class: 'toolrow' });
    this.sideTabs = h('div', { class: 'side-tabs' });
    this.sideBody = h('div', { class: 'side-body' });
    this.statusEl = h('div', { class: 'status' });
    this.reviewEl = h('div', { class: 'review', hidden: true });
    this.surface = h('div', { class: 'surface' }, this.staff.el, this.pianoRoll.el, this.reviewEl);
    this.pianoRoll.el.hidden = true;
    this.el = h(
      'div',
      { class: 'view' },
      this.tabsEl,
      this.toolEl,
      h('div', { class: 'workspace' }, h('div', { class: 'side' }, this.sideTabs, this.sideBody), h('div', { class: 'stage' }, this.surface, this.statusEl))
    );
  }

  // Whichever of the two is on screen. Both show the same notes and cursor.
  // A drum-kit track is always shown in the roll, as a grid of its instruments.
  get roll() {
    const tr = this.app.editor && this.app.editor.tr;
    return this.look === 'roll' || (tr && isKit(tr.sound)) ? this.pianoRoll : this.staff;
  }
  showSurface() {
    const grid = this.roll === this.pianoRoll;
    if (this.staff.el.hidden !== grid) {
      this.staff.el.hidden = grid;
      this.pianoRoll.el.hidden = !grid;
      this.roll.dirty = true;
    }
  }

  setLook(look) {
    this.look = look === 'roll' ? 'roll' : 'staff';
    this.showSurface();
    if (this.app.prefs.look !== this.look) {
      this.app.prefs.look = this.look;
      this.app.savePrefs();
    }
    this.refresh();
    this.roll.reveal(this.app.editor.tick);
  }

  setTab(id) {
    this.tab = id;
    if (NUM_MODE[id]) this.app.editor.setNumMode(NUM_MODE[id]);
    this.refresh();
  }

  // Everything. Use after the song, the tracks or the tab changed.
  refresh() {
    this.renderTabs();
    this.renderSide();
    this.light();
  }

  // The cheap parts. Use after every edit.
  light() {
    this.renderTools();
    this.renderStatus();
    this.renderReview();
    this.showSurface();
    this.staff.dirty = true;
    this.pianoRoll.dirty = true;
  }

  renderTabs() {
    clear(this.tabsEl).append(...TABS.map(([id, name], i) => h('div', { class: 'tab' + (id === this.tab ? ' on' : ''), title: `⌘${i + 1}`, text: name, onClick: () => this.setTab(id) })));
    this.tabsEl.append(
      h('span', { class: 'grow' }),
      h('div', { class: 'seg look', title: 'How the song is shown' }, button('Staff', () => this.setLook('staff'), { on: this.look === 'staff', title: 'Sheet music' }), button('Piano roll', () => this.setLook('roll'), { on: this.look === 'roll' }))
    );
    clear(this.sideTabs).append(
      ...[['instruments', 'Instruments'], ['audio', 'Audio']].map(([id, name]) => h('div', { class: 'tab' + (id === this.sideTab ? ' on' : ''), text: name, onClick: () => {
        this.sideTab = id;
        this.refresh();
      } }))
    );
  }

  // ---- toolbar ----
  renderTools() {
    const app = this.app, ed = app.editor, song = app.song;
    const run = (fn, commit = true) => () => {
      fn();
      app.afterEdit({ commit });
    };
    const lbl = (t) => h('span', { class: 'lbl', text: t });
    const sep = () => h('span', { class: 'sep' });
    let kids = [];
    if (this.tab === 'document') {
      kids = [
        button('New', () => app.newSong()),
        button('Open…', () => app.openSong()),
        button('Duplicate', () => app.duplicateSong()),
        button('Rename…', () => app.renameSong()),
        sep(),
        button('Export audio (WAV)…', () => app.exportWav()),
        button('Export MIDI…', () => app.exportMidi()),
        sep(),
        button('Show files in Finder', () => app.store.reveal('songs', song.title)),
        h('span', { class: 'saved', text: app.store.onDisk ? '' : 'Browser preview: not saved to disk' }),
      ];
    } else if (this.tab === 'note') {
      const compose = ed.numMode === 'compose';
      kids = [
        h('div', { class: 'seg' }, LENGTH_LABELS.map((l, i) => button(l, run(() => ed.setDuration(i)), { on: ed.base === [1920, 960, 480, 240, 120, 60, 30][i], key: compose ? String(i + 1) : '', title: DURATION_NAMES[i] + ' note' }))),
        button('Rest', run(() => ed.rest()), { key: compose ? '8' : '', title: 'Leave a gap this long' }),
        button('Dot', run(() => ed.toggleDot()), { on: ed.dot, key: '.', title: 'Half as long again' }),
        button('Tie', run(() => ed.tie()), { key: ',', title: 'Make the last note longer by this length' }),
        button('Slur', run(() => ed.slur()), { key: 'S', title: 'Slur the selected notes together, or the note just entered into the next one. Slurred notes run into each other.' }),
        button(ed.tuplet ? `${ed.tuplet}-tuplet` : 'Tuplet', (e) => menu(e.currentTarget, Object.keys(TUPLETS).map((k) => ({ label: { 2: 'Duplet', 3: 'Triplet', 4: 'Quadruplet', 5: 'Quintuplet', 6: 'Sextuplet', 7: 'Septuplet', 9: 'Nonuplet' }[k], key: '⇧' + k, run: run(() => ed.setTuplet(+k)) }))), { on: !!ed.tuplet }),
        sep(),
        button('♭', run(() => ed.accidental(-1)), { key: '-', title: 'Flat' }),
        button('♯', run(() => ed.accidental(1)), { key: '=', title: 'Sharp' }),
        button('♮', run(() => ed.accidental(0)), { key: '0', title: 'Natural' }),
        sep(),
        h('div', { class: 'seg', title: 'Press I to cycle' }, MODES.map((m) => button(m[0].toUpperCase() + m.slice(1), run(() => {
          ed.mode = m;
        }, false), { on: ed.mode === m }))),
        button('Build chord', (e) => menu(e.currentTarget, [
          { head: 'On the note at the cursor' },
          ...CHORDS.map(([name], i) => ({ label: name, run: run(() => ed.buildChord(i)) })),
          '-',
          { head: 'Or by hand' },
          { label: 'Add a note above by letter', key: '⇧A – ⇧G', run: () => {} },
          { label: 'Add a 3rd above', key: '⌥3', run: run(() => ed.addInterval(3)) },
          { label: 'Add a 5th above', key: '⌥5', run: run(() => ed.addInterval(5)) },
        ]), { title: 'Stack notes on the note at the cursor to make a chord. You can also switch to Chord mode (I) and type several letters, or double-click above or below a note on the staff.' }),
        sep(),
        button('Play keys', () => app.togglePlayKeys(), { on: app.playKeys, key: '`', title: 'Use the letter keys as a piano instead of A–G note names' }),
      ];
    } else if (this.tab === 'artic') {
      kids = [lbl('Number keys 1–7 do these while this tab is open:'), ...ARTICULATIONS.map(([name], i) => button(name, run(() => ed.articulate(i)), { key: String(i + 1), title: 'Marks the note on the staff and changes how it plays. The same one again takes it off.' })), sep(), button('Slur', run(() => ed.slur()), { key: 'S', title: 'Slur the selected notes together' })];
    } else if (this.tab === 'ornament') {
      kids = [lbl('A sign on the staff; plays as the real notes. The same one again removes it:'), ...ORNAMENTS.map((name, i) => button(name, run(() => ed.ornament(i)), { key: String(i + 1) }))];
    } else if (this.tab === 'dynamic') {
      kids = [lbl('How hard the notes are played:'), h('div', { class: 'seg' }, DYNAMICS.map(([name, v], i) => button(name, run(() => ed.dynamic(i)), { key: String(i + 1), on: name !== 'sfz' && ed.vel === v })))];
    } else if (this.tab === 'measure') {
      const mStart = ed.measure * measureTicks(song);
      const tempo = h('input', { type: 'number', min: 20, max: 400, step: 1, value: Math.round(bpmAt(song, ed.tick) * 10) / 10, title: 'Beats per minute from this measure on (at measure 1: the whole song)', onChange: () => {
        setTempo(song, mStart, Math.max(20, Math.min(400, +tempo.value || 120)));
        tempo.blur();
        app.afterEdit({ commit: true });
      }, onKeydown: (e) => e.key === 'Enter' && tempo.blur() });
      kids = [
        button('Add measure', run(() => ed.addMeasure()), { key: '⌘⇧↩' }),
        button('Remove measure', run(() => ed.removeMeasure()), { key: '⌘⌫' }),
        sep(),
        lbl('Time'),
        select([1, 2, 3, 4, 5, 6, 7, 9, 12], song.timeSig[0], (v) => app.setTimeSig(+v, song.timeSig[1])),
        select([2, 4, 8, 16], song.timeSig[1], (v) => app.setTimeSig(song.timeSig[0], +v)),
        lbl('Key'),
        select(NOTE_NAMES.map((n, i) => [i, n]), song.key.tonic, (v) => ((song.key.tonic = +v), app.afterEdit({ commit: true }))),
        select([['major', 'major'], ['minor', 'minor']], song.key.mode, (v) => ((song.key.mode = v), app.afterEdit({ commit: true }))),
        lbl('Tempo'),
        tempo,
        song.tempos.some((t) => t.tick === mStart && t.tick > 0) ? button('Remove tempo change', run(() => (song.tempos = song.tempos.filter((t) => t.tick !== mStart)))) : null,
        sep(),
        lbl('Loop'),
        button('Start here', run(() => ed.loopStart()), { key: '[' }),
        button('End here', run(() => ed.loopEnd()), { key: ']' }),
        song.loop ? button('Clear', run(() => (song.loop = null))) : null,
      ];
    } else if (this.tab === 'text') {
      const here = song.markers.find((m) => m.tick === ed.tick);
      kids = [button(here ? 'Rename marker…' : 'Marker at the cursor…', () => app.addMarker(), { key: '⌘E', title: 'A label above the measure numbers, such as Verse or Chorus' }), here ? button('Remove marker', run(() => ed.addMarker(''))) : null];
    }
    clear(this.toolEl).append(...kids.filter(Boolean));
  }

  // ---- left panel ----
  renderSide() {
    const app = this.app, song = app.song, ed = app.editor;
    clear(this.sideBody);
    if (this.sideTab === 'instruments') {
      song.tracks.forEach((t, i) => {
        const row = h(
          'div',
          { class: 'track' + (i === ed.track ? ' on' : '') + (t.hidden ? ' hidden-track' : ''), draggable: true, onClick: () => app.selectTrack(i), onDblclick: () => app.renameTrack(i) },
          h('span', { class: 'dot', style: { background: trackColor(i) } }),
          h('div', { class: 'name' }, h('div', { text: t.name }), h('div', { class: 'sub', text: `${t.soundName} · ${t.notes.length} notes` }), isKit(t.sound) ? h('div', { class: 'kit-note', text: 'Drum kit: shown as a grid' }) : this.staffSelect(t)),
          button(t.hidden ? '◌' : '◉', (e) => {
            e.stopPropagation();
            t.hidden = !t.hidden;
            app.tracksChanged();
          }, { class: 'ghost icon', title: t.hidden ? 'Show this track in the roll' : 'Hide this track in the roll' }),
          button('⋯', (e) => {
            e.stopPropagation();
            menu(e.currentTarget, [
              { label: 'Rename…', run: () => app.renameTrack(i) },
              { label: 'Change sound…', run: () => app.changeTrackSound(i) },
              { label: 'Edit this sound', run: () => app.editTrackSound(i) },
              '-',
              { head: 'Staff' },
              ...STAFF_TYPES.map(([id, name]) => ({ label: ((t.staff || 'auto') === id ? '✓ ' : '   ') + name, run: () => this.setStaff(t, id) })),
              '-',
              { label: 'Duplicate', run: () => app.duplicateTrack(i) },
              { label: 'Move up', off: i === 0, run: () => app.moveTrack(i, i - 1) },
              { label: 'Move down', off: i === song.tracks.length - 1, run: () => app.moveTrack(i, i + 1) },
              '-',
              { label: 'Delete', off: song.tracks.length === 1, run: () => app.deleteTrack(i) },
            ]);
          }, { class: 'ghost icon' })
        );
        row.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', String(i)));
        row.addEventListener('dragover', (e) => {
          e.preventDefault();
          row.classList.add('drop');
        });
        row.addEventListener('dragleave', () => row.classList.remove('drop'));
        row.addEventListener('drop', (e) => {
          e.preventDefault();
          row.classList.remove('drop');
          const from = +e.dataTransfer.getData('text/plain');
          if (from !== i) app.moveTrack(from, i);
        });
        this.sideBody.append(row);
      });
      this.sideBody.append(h('div', { style: { padding: '8px 2px' } }, button('+ New instrument', () => app.addTrack(), { title: 'Add a track that plays one of your sounds' })));
    } else {
      song.tracks.forEach((t, i) => {
        const set = (key) => (v, done) => {
          t[key] = v;
          app.mixerChanged(done);
        };
        this.sideBody.append(
          h(
            'div',
            { class: 'strip' + (i === ed.track ? ' on' : '') },
            h(
              'div',
              { class: 'head' },
              h('span', { class: 'dot', style: { background: trackColor(i), width: '10px', height: '10px', borderRadius: '3px' } }),
              h('span', { class: 'grow', text: t.name, style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
              button('S', () => ((t.solo = !t.solo), app.tracksChanged()), { class: 'icon', on: t.solo, title: 'Solo: hear only this track' }),
              button('M', () => ((t.mute = !t.mute), app.tracksChanged()), { class: 'icon', on: t.mute, title: 'Mute this track' })
            ),
            knob({ label: 'Volume', narrow: true, min: 0, max: 1.2, step: 0.01, value: t.gain, def: 0.8, onInput: set('gain') }).el,
            knob({ label: 'Room', narrow: true, min: 0, max: 1, step: 0.01, value: t.reverb, def: 0, onInput: set('reverb'), title: 'Extra reverb for this track' }).el,
            knob({ label: 'L / R', narrow: true, min: -1, max: 1, step: 0.02, value: t.pan, def: 0, onInput: set('pan') }).el
          )
        );
      });
      this.sideBody.append(
        h('div', { class: 'strip' }, h('div', { class: 'head' }, h('span', { text: 'Everything' })), knob({ label: 'Volume', narrow: true, min: 0, max: 1, step: 0.01, value: app.prefs.master ?? 0.8, def: 0.8, onInput: (v) => app.setMaster(v) }).el)
      );
    }
  }

  // which staff an instrument is written on
  staffSelect(t) {
    const auto = STAFF_TYPES.find((x) => x[0] === staffOf({ ...t, staff: 'auto' }))[1];
    const sel = select(STAFF_TYPES.map(([id, name]) => [id, id === 'auto' ? `Staff: auto (${auto.toLowerCase()})` : 'Staff: ' + name]), t.staff || 'auto', (v) => this.setStaff(t, v), { title: 'The kind of staff this instrument is written on' });
    sel.classList.add('staff-pick');
    sel.addEventListener('click', (e) => e.stopPropagation());
    sel.addEventListener('dblclick', (e) => e.stopPropagation());
    return sel;
  }

  setStaff(t, kind) {
    t.staff = kind;
    this.app.tracksChanged();
  }

  // ---- status line ----
  renderStatus() {
    const app = this.app, ed = app.editor, song = app.song;
    const mt = measureTicks(song), bt = beatTicks(song);
    const inM = ed.tick - ed.measure * mt;
    const beat = Math.floor(inM / bt) + 1;
    const frac = inM % bt;
    const item = (k, v) => h('span', {}, k + ' ', h('b', { text: v }));
    const base = DURATION_NAMES[[1920, 960, 480, 240, 120, 60, 30].indexOf(ed.base)] || '';
    clear(this.statusEl).append(...[
      item('Track', ed.tr.name),
      item('Measure', `${ed.measure + 1} · beat ${beat}${frac ? ' +' + Math.round((frac / bt) * 100) / 100 : ''}`),
      item('Length', base + (ed.dot ? ', dotted' : '') + (ed.tuplet ? `, ${ed.tuplet}-tuplet` : '')),
      item('Mode', ed.mode),
      item('Numbers', { compose: 'lengths', artic: 'articulations', ornament: 'ornaments', dynamic: 'dynamics' }[ed.numMode]),
      item('', `${Math.round(bpmAt(song, ed.tick))} bpm · ${song.timeSig[0]}/${song.timeSig[1]} · ${NOTE_NAMES[song.key.tonic]} ${song.key.mode}`),
      ed.sel.size ? item('Selected', String(ed.sel.size)) : null,
      h('span', { class: 'msg', text: app.statusNote || '' }),
    ].filter(Boolean));
  }

  // ---- reviewing a recorded take ----
  renderReview() {
    const app = this.app, take = app.take;
    this.reviewEl.hidden = !take;
    if (!take) return;
    const grids = [['1/4', PPQ], ['1/8', PPQ / 2], ['1/16', PPQ / 4], ['1/8 triplet', PPQ / 3], ['1/16 triplet', PPQ / 6]];
    clear(this.reviewEl).append(
      h('span', { text: `Take: ${take.notes.length} notes.` }),
      h('span', { class: 'dim', text: 'Snap to' }),
      h('div', { class: 'seg' }, grids.map(([name, g]) => button(name, () => app.requantize(g), { on: take.grid === g }))),
      button('Keep', () => app.keepTake(), { class: 'on', key: 'Space' }),
      button('Discard', () => app.discardTake(), { key: 'Esc' })
    );
  }
}

export { check };
