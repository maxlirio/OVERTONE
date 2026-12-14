// Offline rendering through the same Synth the live engine uses.

import { Synth } from './synth.js';
import { tickToSec, audibleTracks, songEndTick, soundingTicks } from '../model/song.js';

function run(synth, seconds, sr, block) {
  const n = Math.max(1, Math.round(seconds * sr));
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const bl = new Float32Array(block);
  const br = new Float32Array(block);
  for (let i = 0; i < n; i += block) {
    const m = Math.min(block, n - i);
    synth.process(bl, br, m);
    L.set(m === block ? bl : bl.subarray(0, m), i);
    R.set(m === block ? br : br.subarray(0, m), i);
  }
  return { L, R, sr };
}

function patchTail(patch) {
  const fx = patch.fx || {};
  let t = Math.max((patch.amp && patch.amp.release) || 0.1, (patch.sample && patch.sample.level > 0 && patch.sample.release) || 0);
  if (fx.reverb > 0) t += 4;
  if (fx.delay > 0) t += Math.min(8, (fx.delayTime || 0.3) * 12);
  return t + 0.1;
}

// One note. dur = how long the key is held; tail = extra time after release.
export function renderNote(patch, { pitch = 69, vel = 1, dur = 1, tail = null, sr = 48000, block = 128, master = 0.8 } = {}) {
  const synth = new Synth(sr);
  synth.master = master;
  synth.setTrack('t', { patch });
  synth.noteOn('t', pitch, vel, 0, 1);
  synth.noteOff('t', 1, Math.round(dur * sr), true);
  return run(synth, dur + (tail != null ? tail : patchTail(patch)), sr, block);
}

// How much louder the recording layer must be played to match the sine copy of
// the same patch (both measured over the same note).
export function matchSampleGain(patch, pitch, dur, sr = 48000) {
  if (!patch.sample) return 1;
  const rms = (p) => {
    const { L } = renderNote(p, { pitch, vel: 0.9, dur, tail: 0.05, sr });
    let s = 0;
    for (let i = 0; i < L.length; i++) s += L[i] * L[i];
    return Math.sqrt(s / L.length);
  };
  const fx = { ...(patch.fx || {}), reverb: 0, delay: 0 };
  const sines = rms({ ...patch, fx, tone: 1, sample: null });
  const rec = rms({ ...patch, fx, tone: 0, noise: { ...patch.noise, level: 0 }, sample: { ...patch.sample, level: 1, gain: 1 } });
  return rec > 1e-9 && sines > 1e-9 ? Math.min(1000, sines / rec) : 1;
}

// A list of { track, pitch, vel, start, dur } in seconds against a set of tracks.
export function renderEvents(tracks, notes, seconds, { sr = 48000, block = 128, master = 0.8 } = {}) {
  const synth = new Synth(sr);
  synth.master = master;
  for (const t of tracks) synth.setTrack(t.id, { patch: t.patch, gain: t.gain ?? 1, pan: t.pan ?? 0, reverb: t.reverb ?? 0 });
  let id = 1;
  for (const n of notes) {
    synth.noteOn(n.track, n.pitch, n.vel ?? 0.8, Math.round(n.start * sr), id);
    synth.noteOff(n.track, id, Math.round((n.start + n.dur) * sr), true);
    id++;
  }
  return run(synth, seconds, sr, block);
}

// A whole song (or the tick range from..to).
export function renderSong(song, { sr = 48000, block = 128, tail = null, from = 0, to = null, master = 0.8 } = {}) {
  const end = to != null ? to : songEndTick(song);
  const t0 = tickToSec(song, from);
  const tracks = audibleTracks(song);
  const notes = [];
  let maxTail = 0.3;
  for (const t of tracks) {
    maxTail = Math.max(maxTail, patchTail(t.sound) + (t.reverb > 0 ? 4 : 0));
    for (const n of t.notes) {
      if (n.tick < from || n.tick >= end) continue;
      const a = tickToSec(song, n.tick) - t0;
      const b = tickToSec(song, n.tick + soundingTicks(n)) - t0;
      notes.push({ track: t.id, pitch: n.pitch, vel: n.vel, start: a, dur: b - a });
    }
  }
  notes.sort((a, b) => a.start - b.start);
  const seconds = tickToSec(song, end) - t0 + (tail != null ? tail : maxTail);
  return renderEvents(
    tracks.map((t) => ({ id: t.id, patch: t.sound, gain: t.gain, pan: t.pan, reverb: t.reverb })),
    notes,
    seconds,
    { sr, block, master }
  );
}
