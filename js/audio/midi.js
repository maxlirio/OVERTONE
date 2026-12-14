// MIDI keyboard input (Web MIDI). Calls back with plain note events.

export class Midi {
  constructor() {
    this.access = null;
    this.inputs = [];
    this.inputId = 'all';
    this.onNote = null; // (on: boolean, pitch, velocity 0..1)
    this.onPedal = null; // (down: boolean)
    this.onChange = null; // device list changed
    this.error = null;
  }

  async start() {
    if (!navigator.requestMIDIAccess) {
      this.error = 'This build has no MIDI support.';
      return false;
    }
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
    } catch (e) {
      this.error = 'MIDI access was refused.';
      return false;
    }
    this.access.onstatechange = () => this.refresh();
    this.refresh();
    return true;
  }

  refresh() {
    this.inputs = [...this.access.inputs.values()].filter((i) => i.state === 'connected');
    for (const i of this.access.inputs.values()) i.onmidimessage = (e) => this.handle(i, e.data);
    if (this.onChange) this.onChange(this.inputs);
  }

  handle(input, d) {
    if (this.inputId !== 'all' && input.id !== this.inputId) return;
    const st = d[0] & 0xf0;
    if (st === 0x90 && d[2] > 0) this.onNote && this.onNote(true, d[1], d[2] / 127);
    else if (st === 0x80 || (st === 0x90 && d[2] === 0)) this.onNote && this.onNote(false, d[1], 0);
    else if (st === 0xb0 && d[1] === 64) this.onPedal && this.onPedal(d[2] >= 64);
  }
}
