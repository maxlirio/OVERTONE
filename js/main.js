// OVERTONE: app glue. Owns the current sound, the current song, the audio
// engine, and wires the two screens to them.

import { h, button, menu, toast, dialog, ask, confirmBox, closeMenus } from './ui/dom.js';
import { Engine, PREVIEW } from './audio/engine.js';
import { Transport } from './audio/scheduler.js';
import { Midi } from './audio/midi.js';
import { store } from './model/store.js';
import { History } from './model/history.js';
import { Editor, quantizeTake } from './model/editor.js';
import { newSong, newTrack, normalizeSong, measureTicks, PPQ, bpmAt, totalTicks } from './model/song.js';
import { normalizePatch, defaultPatch } from './model/sound.js';
import { encodeMidi } from './model/midifile.js';
import { renderSong } from './dsp/render.js';
import { encodeWav } from './dsp/wav.js';
import { Designer } from './ui/sound/designer.js';
import { SongView } from './ui/song/songview.js';
import { Piano } from './ui/piano.js';
import { Keys, openReference } from './ui/shortcuts.js';
import { Manual } from './ui/manual.js';
import { importRecording, importSamples } from './ui/sound/importer.js';
import { recordSound } from './ui/sound/recorder.js';
import { putSample, hasSample, zonesOf, encodeSample, decodeSample } from './dsp/samples.js';

const MANUAL = '__manual';

const clone = (o) => JSON.parse(JSON.stringify(o));

const app = {
  store,
  view: 'song',
  library: [],
  sound: null,
  song: null,
  editor: null,
  engine: new Engine(),
  midi: new Midi(),
  songHistory: new History(),
  soundHistory: new History(),
  prefs: {},
  testPitch: 57,
  playKeys: false,
  write: true, // playing a key writes a note at the cursor
  held: new Map(), // pitch -> { track, id }
  sounding: new Map(), // pitch -> true, for lighting keys
  take: null,
  recording: null,
  statusNote: '',
  saveTimers: {},

  // ---- start up ----
  async init() {
    this.transport = new Transport(this.engine, () => this.song);
    this.transport.onStop = () => this.transportChanged();
    this.prefs = await store.prefs();
    this.library = await store.sounds();
    // recordings are read when a sound that plays them is first used
    this.engine.loadSample = async (id) => {
      const text = await store.loadSample(id);
      return text ? decodeSample(text) : null;
    };
    let song = this.prefs.lastSong ? await store.loadSong(this.prefs.lastSong).catch(() => null) : null;
    if (!song) {
      song = newSong(await store.freeName('songs', 'Untitled song'));
      song.tracks = [this.trackFor(this.library.find((s) => s.name === 'Electric piano') || this.library[0])];
    }
    this.song = song;
    this.editor = new Editor(song);
    this.songHistory.reset(song);
    this.sound = this.library[0];
    this.soundHistory.reset(this.sound);

    this.designer = new Designer(this);
    this.songView = new SongView(this);
    this.manual = new Manual(this);
    this.piano = new Piano({ onDown: (p, v) => this.perfNote(true, p, v), onUp: (p) => this.perfNote(false, p) });
    this.buildTopBar();
    const root = document.getElementById('app');
    root.append(this.top);
    if (!store.onDisk) root.append(h('div', { class: 'banner', text: 'Browser preview: sounds and songs are kept in this browser only. Use the OVERTONE app to save them as files.' }));
    root.append(this.songView.el, this.designer.el, this.manual.el, this.piano.el);
    this.keys = new Keys(this);

    store.onAction((a) => this.menuAction(a));
    addEventListener('beforeunload', () => this.saveNow());
    document.addEventListener('visibilitychange', () => document.hidden && this.saveNow());

    this.songView.look = this.prefs.look === 'roll' ? 'roll' : 'staff';
    this.songView.staff.el.hidden = this.songView.look !== 'staff';
    this.songView.pianoRoll.el.hidden = this.songView.look !== 'roll';
    this.setView(['sound', 'manual'].includes(this.prefs.view) ? this.prefs.view : 'song');
    try {
      await this.engine.start();
      this.engine.setMaster(this.prefs.master ?? 0.8);
      this.syncTracks();
      this.pushPreview();
    } catch (e) {
      console.error('audio failed to start', e);
      toast('Audio could not start: ' + e.message);
    }
    this.midi.onNote = (on, p, v) => this.perfNote(on, p, v);
    this.midi.onChange = () => this.updateTop();
    this.midi.start().then(() => this.updateTop());
    // a fresh install has no orchestra: offer it once
    if (window.overtone && window.overtone.packInfo && !window.__phase && !this.prefs.packAsked && !this.library.some((s) => s.name.startsWith('Orch '))) {
      setTimeout(() => {
        this.prefs.packAsked = true;
        this.savePrefs();
        this.getPack(true);
      }, 1500);
    }
    const frame = () => {
      this.frame();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  },

  frame() {
    if (this.view === 'song') {
      const roll = this.songView.roll;
      if (roll.dirty || this.transport.playing) roll.draw();
    } else {
      this.designer.drawLive(this.engine.analyser);
    }
    if (this.voiceEl && this.engine.voices !== this.lastVoices) {
      this.lastVoices = this.engine.voices;
      this.voiceEl.textContent = this.engine.voices ? `${this.engine.voices} sounding` : '';
    }
  },

  // ---- top bar ----
  buildTopBar() {
    const b = (this.btn = {});
    b.song = button('Song', () => this.setView('song'));
    b.sound = button('Sounds', () => this.setView('sound'));
    b.manual = button('Manual', () => this.setView('manual'), { title: 'How sound design works here, with recipes you can play and keep' });
    b.title = button('', (e) => this.titleMenu(e.currentTarget), { class: 'ghost title-btn', title: 'Song menu' });
    b.start = button('⏮', () => this.goStart(), { class: 'icon', title: 'Go to the start (⌃Space)' });
    b.play = button('▶', () => this.space(), { class: 'icon', title: 'Play or stop from this measure (Space)' });
    b.click = button('', () => this.cycleMetronome(), { title: 'Metronome: count-in only, always on, or off' });
    b.loop = button('Loop', () => this.toggleLoop(), { title: 'Repeat the loop range, or the whole song if none is set (L)' });
    b.midi = button('MIDI', (e) => this.midiMenu(e.currentTarget), { title: 'MIDI keyboard' });
    b.rec = button(h('span', { class: 'rec-dot' }), () => this.toggleRecord(), { class: 'icon', title: 'Record what you play (⇧R). Space keeps the take, Esc throws it away.' });
    this.savedEl = h('span', { class: 'saved' });
    this.voiceEl = h('span', { class: 'saved' });
    this.top = h(
      'div',
      { class: 'topbar' },
      h('span', { class: 'brand', text: 'OVERTONE' }),
      h('div', { class: 'seg' }, b.song, b.sound, b.manual),
      h('span', { class: 'sep' }),
      b.title,
      h('span', { class: 'sep' }),
      h('div', { class: 'row transport' }, b.start, b.play, b.click, b.loop),
      h('span', { class: 'sep' }),
      b.midi,
      b.rec,
      h('span', { class: 'grow' }),
      this.voiceEl,
      this.savedEl,
      button('?', () => openReference(this), { class: 'icon', title: 'Keyboard shortcuts (⌥/). Press / to find any command.' })
    );
    this.updateTop();
  },

  updateTop() {
    const b = this.btn, t = this.transport;
    if (!b) return;
    b.song.classList.toggle('on', this.view === 'song');
    b.sound.classList.toggle('on', this.view === 'sound');
    b.manual.classList.toggle('on', this.view === 'manual');
    b.title.firstChild.textContent = this.song.title + ' ▾';
    b.play.firstChild.textContent = t.playing ? '■' : '▶';
    b.play.classList.toggle('on', t.playing && !this.recording);
    b.click.firstChild.textContent = { countin: 'Click: count-in', on: 'Click: on', off: 'Click: off' }[t.metronome];
    b.click.classList.toggle('on', t.metronome === 'on');
    b.loop.classList.toggle('on', t.loopOn);
    b.rec.classList.toggle('recording', !!this.recording);
    const n = this.midi.inputs.length;
    b.midi.firstChild.textContent = n ? `MIDI: ${n === 1 ? this.midi.inputs[0].name : n + ' devices'}` : 'MIDI: none';
  },

  titleMenu(anchor) {
    menu(anchor, [
      { label: 'Rename…', run: () => this.renameSong() },
      { label: 'New song', run: () => this.newSong() },
      { label: 'Open…', run: () => this.openSong() },
      { label: 'Duplicate', run: () => this.duplicateSong() },
      '-',
      { label: 'Export audio (WAV)…', run: () => this.exportWav() },
      { label: 'Export MIDI…', run: () => this.exportMidi() },
      '-',
      { label: 'Show in Finder', off: !store.onDisk, run: () => store.reveal('songs', this.song.title) },
      { label: 'Delete this song…', run: () => this.deleteSong() },
    ]);
  },

  midiMenu(anchor) {
    const m = this.midi;
    const items = [{ head: m.error || (m.inputs.length ? 'Listen to' : 'No MIDI keyboard connected') }];
    if (m.inputs.length > 1) items.push({ label: (m.inputId === 'all' ? '✓ ' : '   ') + 'All devices', run: () => (m.inputId = 'all') });
    for (const i of m.inputs) items.push({ label: (m.inputId === i.id || (m.inputId === 'all' && m.inputs.length === 1) ? '✓ ' : '   ') + i.name, run: () => (m.inputId = i.id) });
    items.push('-', { label: (this.write ? '✓ ' : '   ') + 'Write notes while playing', key: '⇧M', run: () => this.toggleWrite() }, { label: this.recording ? 'Stop recording' : 'Record live', key: '⇧R', run: () => this.toggleRecord() });
    menu(anchor, items);
  },

  // Fetch the orchestra sounds (real recordings, too big to ship inside the app).
  async getPack(firstRun = false) {
    const o = window.overtone;
    if (!o || !o.packGet) return toast('The orchestra sounds are fetched from inside the desktop app');
    const info = await o.packInfo();
    if (!info) {
      if (!firstRun) toast('The orchestra sounds could not be reached. Check the internet connection and try again.');
      return;
    }
    const mb = Math.round((info.bytes || 0) / 1e6), have = this.library.some((s) => s.name.startsWith('Orch '));
    const go = await confirmBox(
      'Get the orchestra sounds?',
      `${info.sounds || 'About 27'} orchestral instruments made from real recordings: strings, woodwinds, brass, harp, timpani, mallets and a percussion kit, with a demo song. It is a ${mb} MB download and takes about ${Math.round((info.unpacked || info.bytes * 1.4) / 1e6)} MB on disk.` + (have ? ' The Orch sounds you already have are replaced with the current ones.' : '') + (firstRun ? ' You can also get them later from the File menu.' : ''),
      'Download'
    );
    if (!go) return;
    let bar, note;
    const closed = dialog('Getting the orchestra sounds', () => {
      bar = h('div', { class: 'pack-bar' }, h('div', {}));
      note = h('div', { class: 'dim', text: 'Starting…' });
      return [bar, note, h('div', { class: 'dim', text: 'Keep OVERTONE open until it finishes.' })];
    });
    o.onProgress((p) => {
      if (!bar || !bar.isConnected) return;
      bar.firstChild.style.width = (p.total ? Math.min(100, (100 * p.got) / p.total) : 0) + '%';
      note.textContent = p.done ? 'Finishing…' : `${Math.round(p.got / 1e6)} of ${Math.round(p.total / 1e6)} MB`;
    });
    const r = await o.packGet();
    if (r && r.ok) {
      this.saveNow();
      setTimeout(() => location.reload(), 600); // read the library again with the new sounds in it
    } else {
      closeMenus();
      document.querySelectorAll('.scrim').forEach((s) => s.remove());
      toast('The download did not finish: ' + ((r && r.why) || 'unknown reason') + '. Nothing was lost; try again from the File menu.');
    }
    return closed;
  },

  menuAction(a) {
    const typingNow = document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName) && document.activeElement.type !== 'range';
    const map = {
      'song.new': () => this.newSong(),
      'song.open': () => this.openSong(),
      'song.duplicate': () => this.duplicateSong(),
      'export.wav': () => this.exportWav(),
      'export.midi': () => this.exportMidi(),
      'view.song': () => this.setView('song'),
      'view.sound': () => this.setView('sound'),
      'help.keys': () => openReference(this),
      'help.manual': () => this.setView('manual'),
      'view.manual': () => this.setView('manual'),
      'sound.import': () => this.importRecording(),
      'sound.record': () => this.recordSound(),
      'sound.delete': () => this.deleteSound(),
      'pack.get': () => this.getPack(),
      save: () => this.saveNow(),
      undo: () => (typingNow ? document.execCommand('undo') : this.undo()),
      redo: () => (typingNow ? document.execCommand('redo') : this.redo()),
      selectAll: () => {
        if (typingNow) document.activeElement.select();
        else if (this.view === 'song') {
          this.editor.selectTrack();
          this.afterEdit({ commit: false });
        }
      },
    };
    if (map[a]) map[a]();
  },

  setView(v) {
    this.view = v;
    this.releaseAll();
    this.songView.el.hidden = v !== 'song';
    this.designer.el.hidden = v !== 'sound';
    this.manual.el.hidden = v !== 'manual';
    this.piano.showKeys = v !== 'song' || this.playKeys;
    this.piano.draw();
    if (v === 'song') this.songView.refresh();
    else if (v === 'sound') this.designer.refresh();
    else this.manual.show();
    this.updateTop();
    this.prefs.view = v;
    this.savePrefs();
  },

  // ---- saving ----
  later(key, fn, ms = 500) {
    clearTimeout(this.saveTimers[key]);
    this.saveTimers[key] = setTimeout(() => {
      delete this.saveTimers[key];
      fn();
    }, ms);
    this.savedEl.textContent = 'Saving…';
  },

  async writeSong() {
    try {
      await store.saveSong(this.song);
      if (this.prefs.lastSong !== this.song.title) {
        this.prefs.lastSong = this.song.title;
        this.savePrefs();
      }
      this.savedEl.textContent = store.onDisk ? 'Saved' : 'Kept in browser';
    } catch (e) {
      this.savedEl.textContent = 'NOT SAVED';
      toast('Could not save the song: ' + e.message);
    }
  },

  async writeSound(s = this.sound) {
    try {
      await store.saveSound(s);
      this.savedEl.textContent = store.onDisk ? 'Saved' : 'Kept in browser';
    } catch (e) {
      this.savedEl.textContent = 'NOT SAVED';
      toast('Could not save the sound: ' + e.message);
    }
  },

  saveSongSoon() {
    this.later('song', () => this.writeSong());
  },

  saveNow() {
    for (const key of Object.keys(this.saveTimers)) {
      clearTimeout(this.saveTimers[key]);
      delete this.saveTimers[key];
      if (key === 'song') this.writeSong();
      else if (key === 'sound') this.writeSound();
      else if (key === 'prefs') store.savePrefs(this.prefs);
    }
  },

  savePrefs() {
    clearTimeout(this.saveTimers.prefs);
    this.saveTimers.prefs = setTimeout(() => {
      delete this.saveTimers.prefs;
      store.savePrefs(this.prefs);
    }, 800);
  },

  // ---- sounds ----
  trackFor(patch, name) {
    const t = newTrack(patch, name);
    t.soundName = patch.name;
    return t;
  },

  pushPreview() {
    if (this.previewQueued) return;
    this.previewQueued = true;
    requestAnimationFrame(() => {
      this.previewQueued = false;
      const s = this.sound;
      this.engine.setTrack(PREVIEW, { patch: clone(s), gain: 1 });
      // tracks in the open song that use this sound follow it
      let any = false;
      for (const t of this.song.tracks) {
        if (t.soundName !== s.name) continue;
        t.sound = clone(s);
        any = true;
      }
      if (any) {
        this.syncTracks();
        this.songHistory.last = JSON.stringify(this.song); // a sound edit is not a song undo step
        this.saveSongSoon();
      }
    });
  },

  soundChanged(tag, done = true) {
    this.pushPreview();
    if (done) {
      this.soundHistory.commit(this.sound, tag);
      this.later('sound', () => this.writeSound());
    }
  },

  selectSound(s) {
    this.saveNow();
    this.releaseAll();
    this.sound = s;
    this.soundHistory.reset(s);
    this.pushPreview();
    this.designer.refresh();
    // its recordings may still be on their way from disk: show them when they land
    if (s.sample && zonesOf(s.sample).some((z) => !hasSample(z.id))) this.engine.loading.then(() => this.sound === s && this.designer.refresh());
  },

  async addSound(patch, base) {
    const p = normalizePatch(clone(patch));
    p.name = await store.freeName('sounds', base || p.name);
    await store.saveSound(p);
    this.library.push(p);
    this.library.sort((a, b) => a.name.localeCompare(b.name));
    this.selectSound(p);
    return p;
  },

  newSound() {
    return this.addSound(defaultPatch(), 'New sound');
  },

  duplicateSound() {
    return this.addSound(this.sound, this.sound.name);
  },

  async deleteSound() {
    if (this.library.length <= 1) return toast('Keep at least one sound');
    const s = this.sound;
    const used = this.song.tracks.filter((t) => t.soundName === s.name).length;
    const ok = await confirmBox(`Delete “${s.name}”?`, used ? `The file goes to the Trash. ${used} track${used > 1 ? 's' : ''} in this song keep their own copy of it and will still play.` : 'The file goes to the Trash.', 'Delete');
    if (!ok) return;
    clearTimeout(this.saveTimers.sound);
    delete this.saveTimers.sound;
    await store.deleteSound(s.name);
    this.library = this.library.filter((x) => x !== s);
    this.selectSound(this.library[0]);
  },

  async renameSound(name) {
    const s = this.sound;
    if (!name || name === s.name) return this.designer.refresh();
    this.saveNow();
    const done = await store.renameSound(s.name, name);
    if (!done) {
      toast('There is already a sound called ' + name);
      return this.designer.refresh();
    }
    for (const t of this.song.tracks) if (t.soundName === s.name) t.soundName = done;
    s.name = done;
    await store.saveSound(s);
    this.library.sort((a, b) => a.name.localeCompare(b.name));
    this.pushPreview();
    this.designer.refresh();
  },

  audition() {
    this.engine.play(PREVIEW, this.testPitch, 0.85, null, 1.2);
  },

  // Play a sound that is not in the library (the manual's examples).
  hear(patch, pitch = 57, seconds = 1.2) {
    this.engine.setTrack(MANUAL, { patch: clone(patch), gain: 1 });
    this.engine.play(MANUAL, pitch, 0.85, null, seconds);
  },

  // Keep a recording that a sound plays back: in memory, on the audio thread and on disk.
  async keepSample(id, audio) {
    putSample(id, audio);
    this.engine.addSample(id, audio);
    await store.saveSample(id, encodeSample(audio));
  },

  hasSample(id) {
    return hasSample(id);
  },

  recordSound() {
    if (this.recorder) return null;
    return recordSound(this);
  },

  importRecording(file) {
    return importRecording(this, file);
  },

  importSamples(mono, sr, name) {
    return importSamples(this, mono, sr, name);
  },

  // ---- undo ----
  undo() {
    this.step('undo');
  },
  redo() {
    this.step('redo');
  },
  step(dir) {
    if (this.view === 'sound') {
      const s = this.soundHistory[dir]();
      if (!s) return toast(`Nothing to ${dir}`);
      const name = this.sound.name;
      Object.keys(this.sound).forEach((k) => delete this.sound[k]);
      Object.assign(this.sound, normalizePatch(s), { name });
      this.pushPreview();
      this.later('sound', () => this.writeSound());
      this.designer.refresh();
    } else {
      const s = this.songHistory[dir]();
      if (!s) return toast(`Nothing to ${dir}`);
      const title = this.song.title;
      this.song = normalizeSong(s);
      this.song.title = title;
      this.editor.setSong(this.song);
      this.syncTracks();
      this.saveSongSoon();
      this.songView.refresh();
    }
  },

  // ---- song edits ----
  // Call after anything that may have changed the song or the cursor.
  afterEdit({ commit = true } = {}) {
    const ed = this.editor;
    const pitch = ed.heard.length ? ed.heard[ed.heard.length - 1].pitch : null;
    this.playHeard();
    if (ed.message) {
      toast(ed.message);
      ed.message = null;
    }
    if (commit && this.songHistory.commit(this.song)) this.saveSongSoon();
    this.songView.light();
    this.songView.roll.reveal(ed.tick, pitch);
    if (this.songView.sideTab === 'instruments') this.refreshCounts();
  },

  refreshCounts() {
    // note counts in the instrument list
    const subs = this.songView.sideBody.querySelectorAll('.track .sub');
    this.song.tracks.forEach((t, i) => subs[i] && (subs[i].textContent = `${t.soundName} · ${t.notes.length} notes`));
  },

  playHeard() {
    const ed = this.editor;
    const list = ed.heard.splice(0);
    if (this.transport.playing || this.quiet) return;
    const spt = 60 / bpmAt(this.song, ed.tick) / PPQ;
    for (const n of list.slice(0, 8)) this.engine.play(n.track, n.pitch, n.vel, null, Math.min(1.5, Math.max(0.08, n.dur * spt)));
  },

  syncTracks() {
    this.engine.syncSong(this.song);
  },

  // Track list or track settings changed.
  tracksChanged(commit = true) {
    this.syncTracks();
    if (commit && this.songHistory.commit(this.song)) this.saveSongSoon();
    this.songView.refresh();
  },

  mixerChanged(done) {
    this.syncTracks();
    if (done && this.songHistory.commit(this.song, 'mix')) this.saveSongSoon();
  },

  setMaster(v) {
    this.prefs.master = v;
    this.engine.setMaster(v);
    this.savePrefs();
  },

  selectTrack(i) {
    this.editor.clearSel();
    this.editor.track = i;
    this.editor.last = null;
    this.songView.refresh();
  },

  pickSound(title) {
    return dialog(title, (close) => [
      h('div', { class: 'body' }, this.library.map((s) => h('div', { class: 'pick', onClick: () => close(s) }, h('span', { text: s.name }), h('span', { class: 'key', text: s.sample && s.sample.kit ? 'drum kit' : s.sample && s.tone === 0 ? 'recordings' : `${s.partials.filter((p) => p.level > 0).length} overtones${s.noise.level > 0 ? ' + noise' : ''}${s.sample ? ' + recording' : ''}` })))),
      h('div', { class: 'foot' }, h('span', { class: 'dim grow', text: 'Make more in Sounds.' }), button('Cancel', () => close(null))),
    ]);
  },

  async addTrack() {
    const s = await this.pickSound('New instrument: which sound?');
    if (!s) return;
    this.song.tracks.push(this.trackFor(s));
    this.editor.track = this.song.tracks.length - 1;
    this.tracksChanged();
  },

  async changeTrackSound(i) {
    const s = await this.pickSound('Change sound');
    if (!s) return;
    const t = this.song.tracks[i];
    if (t.name === t.soundName) t.name = s.name;
    t.sound = clone(s);
    t.soundName = s.name;
    this.tracksChanged();
  },

  async editTrackSound(i) {
    const t = this.song.tracks[i];
    let s = this.library.find((x) => x.name === t.soundName);
    if (!s) s = await this.addSound(t.sound, t.soundName); // the library copy is gone: put this one back
    if (s !== this.sound) this.selectSound(s);
    this.setView('sound');
  },

  async renameTrack(i) {
    const name = await ask('Rename track', this.song.tracks[i].name, 'Rename');
    if (!name) return;
    this.song.tracks[i].name = name;
    this.tracksChanged();
  },

  duplicateTrack(i) {
    const t = clone(this.song.tracks[i]);
    const copy = this.trackFor(t.sound, t.name + ' copy');
    Object.assign(copy, { soundName: t.soundName, gain: t.gain, pan: t.pan, reverb: t.reverb, notes: t.notes.map((n) => ({ ...n, id: copy.id + n.id })) });
    this.song.tracks.splice(i + 1, 0, copy);
    this.editor.track = i + 1;
    this.tracksChanged();
  },

  moveTrack(from, to) {
    const tr = this.song.tracks;
    const cur = tr[this.editor.track];
    tr.splice(to, 0, tr.splice(from, 1)[0]);
    this.editor.track = tr.indexOf(cur);
    this.tracksChanged();
  },

  async deleteTrack(i) {
    const t = this.song.tracks[i];
    if (this.song.tracks.length <= 1) return;
    if (t.notes.length && !(await confirmBox(`Delete “${t.name}”?`, `Its ${t.notes.length} notes go with it. You can undo this.`, 'Delete'))) return;
    this.song.tracks.splice(i, 1);
    this.editor.track = Math.min(this.editor.track, this.song.tracks.length - 1);
    this.editor.clearSel();
    this.tracksChanged();
  },

  setTimeSig(n, d) {
    this.song.timeSig = [n, d];
    this.afterEdit({ commit: true });
  },

  async gotoMeasure() {
    const v = await ask('Go to measure', String(this.editor.measure + 1), 'Go');
    if (!v || !(+v > 0)) return;
    this.editor.gotoMeasure(+v);
    this.afterEdit({ commit: false });
  },

  async addMarker() {
    const here = this.song.markers.find((m) => m.tick === this.editor.tick);
    const v = await ask('Marker text', here ? here.text : '', 'OK');
    if (v == null) return;
    this.editor.addMarker(v);
    this.afterEdit({ commit: true });
  },

  escape() {
    closeMenus();
    if (this.recording) return this.finishRecording(false);
    if (this.take) return this.discardTake();
    this.editor.clearSel();
  },

  // ---- song files ----
  async useSong(song) {
    this.saveNow();
    this.stop();
    this.take = null;
    this.song = song;
    this.editor = new Editor(song);
    this.songHistory.reset(song);
    this.syncTracks();
    this.prefs.lastSong = song.title;
    this.savePrefs();
    await this.writeSong();
    this.songView.staff.sx = this.songView.pianoRoll.sx = 0;
    this.setView('song');
  },

  async newSong() {
    const song = newSong(await store.freeName('songs', 'Untitled song'));
    const s = this.library.find((x) => x.name === 'Electric piano') || this.library[0];
    song.tracks = [this.trackFor(s)];
    await this.useSong(song);
  },

  async openSong() {
    const list = (await store.songList()).sort((a, b) => b.mtime - a.mtime);
    const name = await dialog('Open a song', (close) => [
      h('div', { class: 'body' }, list.length ? list.map((s) => h('div', { class: 'pick' + (s.name === this.song.title ? ' on' : ''), onClick: () => close(s.name) }, h('span', { text: s.name }), h('span', { class: 'key', text: s.mtime ? new Date(s.mtime).toLocaleDateString() : '' }))) : h('div', { class: 'dim', text: 'No songs yet.' })),
      h('div', { class: 'foot' }, button('Cancel', () => close(null))),
    ]);
    if (!name || name === this.song.title) return;
    const song = await store.loadSong(name);
    if (!song) return toast('That song could not be read');
    await this.useSong(song);
  },

  async duplicateSong() {
    const song = clone(this.song);
    song.title = await store.freeName('songs', this.song.title + ' copy');
    await this.useSong(normalizeSong(song));
  },

  async renameSong() {
    const name = await ask('Rename song', this.song.title, 'Rename');
    if (!name || name === this.song.title) return;
    this.saveNow();
    await this.writeSong();
    const done = await store.renameSong(this.song.title, name);
    if (!done) return toast('There is already a song called ' + name);
    this.song.title = done;
    this.prefs.lastSong = done;
    this.savePrefs();
    await this.writeSong();
    this.updateTop();
    this.songView.refresh();
  },

  async deleteSong() {
    if (!(await confirmBox(`Delete “${this.song.title}”?`, 'The file goes to the Trash.', 'Delete'))) return;
    clearTimeout(this.saveTimers.song);
    delete this.saveTimers.song;
    const gone = this.song.title;
    await store.deleteSong(gone);
    const rest = (await store.songList()).filter((s) => s.name !== gone).sort((a, b) => b.mtime - a.mtime);
    const next = rest.length ? await store.loadSong(rest[0].name) : null;
    if (next) await this.useSong(next);
    else await this.newSong();
  },

  async exportWav() {
    toast('Rendering…');
    await new Promise((r) => setTimeout(r, 30));
    await (this.engine.loading || null); // every recording the song plays must be in memory
    const { L, R, sr } = renderSong(this.song, { sr: 48000, to: Math.max(1, totalTicks(this.song) > 0 ? lastNoteEnd(this.song) : 1) });
    const file = await store.exportFile(this.song.title + '.wav', encodeWav(L, R, sr));
    if (file) toast('Exported ' + file.split('/').pop());
    return file;
  },

  async exportMidi() {
    const file = await store.exportFile(this.song.title + '.mid', encodeMidi(this.song));
    if (file) toast('Exported ' + file.split('/').pop());
    return file;
  },

  // ---- playback ----
  transportChanged() {
    this.updateTop();
    this.songView.staff.dirty = true;
    this.songView.pianoRoll.dirty = true;
  },

  space() {
    if (this.view === 'sound') return this.audition();
    if (this.view === 'manual') return;
    if (this.recording) return this.finishRecording(true);
    if (this.take) return this.keepTake();
    if (this.transport.playing) return this.stop();
    this.play(this.editor.measure * measureTicks(this.song));
  },

  play(tick, opts) {
    this.releaseAll();
    this.syncTracks();
    this.transport.play(tick, opts);
    this.transportChanged();
  },

  stop() {
    if (this.transport.playing) this.transport.stop();
    this.transportChanged();
  },

  resume() {
    if (!this.transport.playing) this.play(Math.max(0, this.transport.stoppedAt));
  },

  goStart() {
    this.stop();
    this.transport.stoppedAt = 0;
    this.editor.home();
    this.afterEdit({ commit: false });
  },

  toggleLoop() {
    this.transport.loopOn = !this.transport.loopOn;
    if (this.transport.loopOn && this.editor.loopFromSelection()) this.afterEdit({ commit: true });
    toast(this.transport.loopOn ? (this.song.loop ? 'Loop on' : 'Loop on: whole song. Use [ and ] to set a range.') : 'Loop off');
    this.transportChanged();
  },

  cycleMetronome() {
    const order = ['countin', 'on', 'off'];
    this.transport.metronome = order[(order.indexOf(this.transport.metronome) + 1) % 3];
    this.transport.clicks = this.transport.metronome === 'on';
    this.updateTop();
  },

  toggleWrite() {
    this.write = !this.write;
    toast(this.write ? 'Playing a key writes a note' : 'Playing a key only makes sound');
  },

  togglePlayKeys() {
    this.playKeys = !this.playKeys;
    this.keys.releaseAll();
    this.piano.showKeys = this.view !== 'song' || this.playKeys;
    this.piano.draw();
    toast(this.playKeys ? 'Letter keys play the piano (Z and X change octave)' : 'Letter keys A–G enter notes by name');
    if (this.view === 'song') this.songView.light();
  },

  shiftKeyOctave(dir) {
    this.piano.keyBase = Math.max(24, Math.min(84, this.piano.keyBase + dir * 12));
    this.piano.draw();
  },

  // ---- playing live: piano, letter keys, MIDI ----
  perfNote(on, pitch, vel = 0.8, { write = true } = {}) {
    const inSong = this.view === 'song';
    if (!on) {
      const hnd = this.held.get(pitch);
      if (!hnd) return;
      this.held.delete(pitch);
      this.engine.noteOff(hnd.track, hnd.id);
      this.sounding.delete(pitch);
      this.piano.light(pitch, false);
      if (this.recording) {
        const open = this.recording.open.get(pitch);
        if (open) {
          open.end = this.songSeconds();
          this.recording.open.delete(pitch);
        }
      }
      if (inSong) this.songView.staff.dirty = this.songView.pianoRoll.dirty = true;
      return;
    }
    if (this.held.has(pitch)) this.perfNote(false, pitch);
    const track = inSong ? this.editor.tr.id : PREVIEW;
    const chordWith = this.held.size;
    this.held.set(pitch, { track, id: this.engine.noteOn(track, pitch, vel) });
    this.sounding.set(pitch, true);
    this.piano.light(pitch, true);
    if (!inSong) return;
    this.songView.staff.dirty = true;
    this.songView.pianoRoll.dirty = true;
    if (this.recording) {
      const note = { pitch, vel, start: this.songSeconds(), end: null };
      this.recording.raw.push(note);
      this.recording.open.set(pitch, note);
    } else if (write && this.write && !this.transport.playing && !this.take) {
      const ed = this.editor;
      // keys pressed while others are still down make a chord
      if (chordWith > 0 && ed.lastNotes().length) ed.stack(ed.lastNotes(), pitch);
      else ed.enterPitch(pitch, vel);
      ed.heard.length = 0; // it is already sounding under the finger
      this.afterEdit({ commit: true });
    }
  },

  releaseAll() {
    for (const p of [...this.held.keys()]) this.perfNote(false, p);
    if (this.keys) this.keys.down.clear();
  },

  // Song time of "now", in seconds, while the transport runs.
  songSeconds() {
    const t = this.transport, e = this.engine;
    const lat = (e.ctx && e.ctx.outputLatency) || 0;
    return e.time - t.seg.t0 + t.seg.sec0 - lat;
  },

  // ---- recording a take ----
  toggleRecord() {
    if (this.recording) return this.finishRecording(true);
    if (this.view !== 'song') this.setView('song');
    if (this.take) this.discardTake();
    const from = this.editor.measure * measureTicks(this.song);
    this.recording = { raw: [], open: new Map(), from };
    const wasLoop = this.transport.loopOn;
    this.transport.loopOn = false;
    this.play(from, { countIn: this.transport.metronome === 'off' ? 0 : 1, clicks: this.transport.metronome !== 'off' });
    this.transport.loopOn = wasLoop;
    toast('Recording: play. Space keeps the take, Esc throws it away.');
    this.updateTop();
  },

  finishRecording(keep) {
    const rec = this.recording;
    if (!rec) return;
    const now = this.transport.playing ? this.songSeconds() : 0;
    for (const n of rec.open.values()) n.end = now;
    this.recording = null;
    this.stop();
    this.releaseAll();
    const raw = rec.raw.filter((n) => n.end != null && n.end > n.start && n.end > 0).map((n) => ({ ...n, start: Math.max(0, n.start) }));
    if (keep && raw.length) {
      this.take = { raw, grid: PPQ / 4, notes: quantizeTake(this.song, raw, PPQ / 4) };
      toast('Check the take, then Keep or Discard');
    } else if (keep) toast('Nothing was played');
    this.updateTop();
    this.songView.light();
  },

  requantize(grid) {
    if (!this.take) return;
    this.take.grid = grid;
    this.take.notes = quantizeTake(this.song, this.take.raw, grid);
    this.songView.light();
  },

  keepTake() {
    const take = this.take;
    if (!take) return;
    this.take = null;
    const ed = this.editor;
    ed.clearSel();
    for (const n of take.notes) ed.sel.add(ed.add(ed.tr, n.pitch, n.tick, n.dur, n.vel).id);
    ed.sortNotes();
    this.afterEdit({ commit: true });
  },

  discardTake() {
    this.take = null;
    this.songView.light();
  },
};

function lastNoteEnd(song) {
  let end = 0;
  for (const t of song.tracks) for (const n of t.notes) end = Math.max(end, n.tick + n.dur);
  return end || measureTicks(song);
}

window.app = app;
window.__ready = app.init().catch((e) => {
  console.error(e);
  document.getElementById('app').append(h('div', { class: 'banner', text: 'OVERTONE could not start: ' + (e && e.message) }));
  throw e;
});
