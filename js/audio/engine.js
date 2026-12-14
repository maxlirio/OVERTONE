// Live audio: one AudioContext, one worklet node running the Synth, an analyser
// for the scope and spectrum.

import { audibleTracks } from '../model/song.js';
import { clickPatch } from '../model/sound.js';
import { zonesOf, hasSample, getSample, putSample } from '../dsp/samples.js';

export const PREVIEW = '__preview';
export const CLICK = '__click';

export class Engine {
  constructor() {
    this.ctx = null;
    this.sampleAsked = new Set(); // recordings already sent to (or being fetched for) the audio thread
    this.loading = Promise.resolve();
    this.loadSample = null; // set by the app: id -> { sr, data }
    this.node = null;
    this.analyser = null;
    this.ready = false;
    this.voices = 0;
    this.pending = [];
    this.nextId = 1;
    this.trackIds = new Set();
  }

  async start() {
    if (this.ctx) return;
    const ctx = (this.ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 }));
    await ctx.audioWorklet.addModule(new URL('./worklet.js', import.meta.url));
    this.node = new AudioWorkletNode(ctx, 'overtone', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    this.node.port.onmessage = (e) => {
      if (e.data.voices != null) this.voices = e.data.voices;
    };
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 8192;
    this.analyser.smoothingTimeConstant = 0.6;
    this.node.connect(this.analyser);
    this.node.connect(ctx.destination);
    this.ready = true;
    this.post({ t: 'track', id: CLICK, o: { patch: clickPatch(), gain: 0.7 } });
    for (const m of this.pending) this.node.port.postMessage(m);
    this.pending.length = 0;
    // browsers hold audio until the first click or key
    const wake = () => ctx.state !== 'running' && ctx.resume();
    addEventListener('pointerdown', wake, true);
    addEventListener('keydown', wake, true);
  }

  post(m) {
    if (this.ready) this.node.port.postMessage(m);
    else this.pending.push(m);
  }

  get time() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  // Hand a recording to the audio thread (once; patches name it by id).
  addSample(id, s) {
    this.sampleAsked.add(id);
    this.post({ t: 'sample', id, sr: s.sr, data: s.data, ch: s.ch });
  }

  // Recordings are read from disk the first time a sound that uses them is sent.
  needSamples(patch) {
    const all = [];
    for (const z of zonesOf(patch && patch.sample)) {
      if (!z.id || this.sampleAsked.has(z.id)) continue;
      this.sampleAsked.add(z.id);
      if (hasSample(z.id)) {
        this.addSample(z.id, getSample(z.id));
        continue;
      }
      if (!this.loadSample) continue;
      all.push(
        Promise.resolve(this.loadSample(z.id))
          .then((audio) => {
            if (!audio) return this.sampleAsked.delete(z.id);
            putSample(z.id, audio);
            this.addSample(z.id, audio);
          })
          .catch(() => this.sampleAsked.delete(z.id))
      );
    }
    if (all.length) {
      this.loading = this.loading.then(() => Promise.all(all));
    }
    return this.loading;
  }

  setTrack(id, o) {
    if (o && o.patch && o.patch.sample) this.needSamples(o.patch);
    this.post({ t: 'track', id, o });
  }

  // Push every track of the song to the audio thread, drop ones that are gone.
  syncSong(song) {
    const audible = new Set(audibleTracks(song).map((t) => t.id));
    const seen = new Set();
    for (const t of song.tracks) {
      seen.add(t.id);
      this.setTrack(t.id, { patch: t.sound, gain: t.gain, pan: t.pan, reverb: t.reverb, audible: audible.has(t.id) });
    }
    for (const id of this.trackIds) if (!seen.has(id)) this.post({ t: 'rm', id });
    this.trackIds = seen;
  }

  // at: context time in seconds (omit for "now"). Returns the id to pass to noteOff.
  noteOn(track, pitch, vel = 0.8, at = null) {
    const id = this.nextId++;
    this.post({ t: 'on', track, pitch, vel, at, id });
    return id;
  }

  noteOff(track, id, at = null) {
    this.post({ t: 'off', track, key: id, byId: true, at });
  }

  // One finished note in a single call (used by playback and auditioning).
  play(track, pitch, vel, at, seconds) {
    const start = at == null ? this.time : at;
    const id = this.noteOn(track, pitch, vel, at);
    this.noteOff(track, id, start + seconds);
    return id;
  }

  allOff(hard = false) {
    this.post({ t: 'alloff', hard });
  }

  setMaster(v) {
    this.post({ t: 'master', v });
  }
}
