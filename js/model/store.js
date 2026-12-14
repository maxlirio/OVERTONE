// Saving and loading. In the desktop app everything is a real file under
// ~/Documents/OVERTONE. In a plain browser (development only) it falls back to
// that browser's storage and says so.

import { normalizePatch, presets } from './sound.js';
import { normalizeSong } from './song.js';

const bridge = typeof window !== 'undefined' ? window.overtone : null;

// Browser-only stand-in with the same calls.
const local = {
  key: (kind, name) => `overtone/${kind}/${name}`,
  async info() {
    return { dir: null };
  },
  async list(kind) {
    const pre = `overtone/${kind}/`;
    return Object.keys(localStorage)
      .filter((k) => k.startsWith(pre))
      .map((k) => ({ name: k.slice(pre.length), mtime: 0 }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
  async read(kind, name) {
    return localStorage.getItem(this.key(kind, name));
  },
  async write(kind, name, text) {
    localStorage.setItem(this.key(kind, name), text);
    return name;
  },
  async remove(kind, name) {
    localStorage.removeItem(this.key(kind, name));
    return true;
  },
  async rename(kind, from, to) {
    if (from === to) return to;
    if (localStorage.getItem(this.key(kind, to)) != null) return null;
    localStorage.setItem(this.key(kind, to), localStorage.getItem(this.key(kind, from)));
    localStorage.removeItem(this.key(kind, from));
    return to;
  },
  async exists(kind, name) {
    return localStorage.getItem(this.key(kind, name)) != null;
  },
  async export(name, bytes) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes]));
    a.download = name;
    a.click();
    return name;
  },
  async reveal() {
    return false;
  },
};

const io = bridge || local;

export const store = {
  onDisk: !!bridge,
  info: () => io.info(),
  reveal: (kind, name) => io.reveal(kind, name),
  exportFile: (name, bytes) => io.export(name, bytes),
  onAction: (fn) => bridge && bridge.onAction(fn),

  // ---- sounds ----
  async sounds() {
    let names = await io.list('sounds');
    if (!names.length) {
      for (const p of presets()) await io.write('sounds', p.name, JSON.stringify(p, null, 1));
      names = await io.list('sounds');
    }
    const out = [];
    for (const { name } of names) {
      try {
        const p = normalizePatch(JSON.parse(await io.read('sounds', name)));
        p.name = name;
        out.push(p);
      } catch {
        // an unreadable file is skipped, never deleted
      }
    }
    return out;
  },
  // ---- recordings that sounds play back ----
  async samples() {
    const out = [];
    for (const { name } of await io.list('samples')) {
      try {
        out.push({ id: name, text: await io.read('samples', name) });
      } catch {}
    }
    return out;
  },
  async loadSample(id) {
    return io.read('samples', id);
  },
  async saveSample(id, text) {
    return io.write('samples', id, text);
  },

  async saveSound(patch) {
    patch.name = await io.write('sounds', patch.name, JSON.stringify(patch, null, 1));
    return patch.name;
  },
  async renameSound(from, to) {
    return io.rename('sounds', from, to);
  },
  async deleteSound(name) {
    return io.remove('sounds', name);
  },
  soundExists: (name) => io.exists('sounds', name),

  // ---- songs ----
  async songList() {
    return io.list('songs');
  },
  async loadSong(name) {
    const text = await io.read('songs', name);
    if (text == null) return null;
    const s = normalizeSong(JSON.parse(text));
    s.title = name;
    return s;
  },
  async saveSong(song) {
    song.title = await io.write('songs', song.title, JSON.stringify(song));
    return song.title;
  },
  async renameSong(from, to) {
    return io.rename('songs', from, to);
  },
  async deleteSong(name) {
    return io.remove('songs', name);
  },
  songExists: (name) => io.exists('songs', name),

  // ---- small preferences (window layout, last song) ----
  async prefs() {
    try {
      return JSON.parse((await io.read('settings', 'prefs')) || '{}');
    } catch {
      return {};
    }
  },
  async savePrefs(p) {
    return io.write('settings', 'prefs', JSON.stringify(p, null, 1));
  },

  // A name that is not taken yet: "Bell", "Bell 2", "Bell 3" ...
  async freeName(kind, base) {
    base = base.replace(/ \d+$/, '');
    let name = base;
    for (let i = 2; await io.exists(kind, name); i++) name = `${base} ${i}`;
    return name;
  },
};
