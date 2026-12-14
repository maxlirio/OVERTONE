// Runs on the audio thread. A thin shell around the pure-JS Synth.

import { Synth } from '../dsp/synth.js';
import { putSample } from '../dsp/samples.js';

class OvertoneProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.synth = new Synth(sampleRate);
    this.sinceReport = 0;
    this.port.onmessage = (e) => this.message(e.data);
  }

  // Context time in seconds -> the synth's own sample clock.
  when(at) {
    if (at == null) return this.synth.now;
    return Math.round(at * sampleRate) - currentFrame + this.synth.now;
  }

  message(m) {
    const s = this.synth;
    switch (m.t) {
      case 'track':
        s.setTrack(m.id, m.o);
        break;
      case 'sample':
        putSample(m.id, { sr: m.sr, data: m.data, ch: m.ch });
        break;
      case 'rm':
        s.removeTrack(m.id);
        break;
      case 'on':
        s.noteOn(m.track, m.pitch, m.vel, this.when(m.at), m.id);
        break;
      case 'off':
        s.noteOff(m.track, m.key, this.when(m.at), !!m.byId);
        break;
      case 'alloff':
        s.allOff(!!m.hard);
        break;
      case 'master':
        s.master = m.v;
        break;
      case 'a4':
        s.a4 = m.v;
        break;
    }
  }

  process(_inputs, outputs) {
    const o = outputs[0];
    if (!o || o.length < 2) return true;
    this.synth.process(o[0], o[1], o[0].length);
    this.sinceReport += o[0].length;
    if (this.sinceReport >= sampleRate / 10) {
      this.sinceReport = 0;
      this.port.postMessage({ voices: this.synth.activeVoices() });
    }
    return true;
  }
}

registerProcessor('overtone', OvertoneProcessor);
