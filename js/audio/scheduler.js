// Song playback. Notes are handed to the audio thread a little ahead of time
// with exact timestamps, so timing does not depend on the screen or the mouse.

import { tickToSec, secToTick, measureTicks, beatTicks, totalTicks, soundingTicks } from '../model/song.js';
import { CLICK } from './engine.js';

const AHEAD = 0.15; // seconds of notes kept queued
const LEAD = 0.06; // delay between pressing play and the first note

export class Transport {
  constructor(engine, getSong) {
    this.engine = engine;
    this.getSong = getSong;
    this.playing = false;
    this.metronome = 'countin'; // 'countin' | 'on' | 'off'
    this.loopOn = false;
    this.stoppedAt = 0;
    this.onStop = null;
    this.timer = null;
    this.seg = null; // { t0, sec0 } maps context time to song time
    this.prevSeg = null;
  }

  // countIn: measures of clicks before the song starts moving.
  play(fromTick = 0, { countIn = 0, clicks = null } = {}) {
    if (this.playing) this.stop(true);
    const song = this.getSong();
    const e = this.engine;
    this.playing = true;
    this.clicks = clicks != null ? clicks : this.metronome === 'on';
    let t0 = e.time + LEAD;
    if (countIn > 0) {
      const bt = beatTicks(song), mt = measureTicks(song);
      const spb = tickToSec(song, fromTick + bt) - tickToSec(song, fromTick) || 0.5;
      const beats = Math.round((mt / bt) * countIn);
      for (let i = 0; i < beats; i++) e.play(CLICK, i % (mt / bt) === 0 ? 96 : 89, 0.9, t0 + i * spb, 0.05);
      t0 += beats * spb;
    }
    this.seg = { t0, sec0: tickToSec(song, fromTick) };
    this.prevSeg = null;
    this.startTime = t0;
    this.nextTick = fromTick;
    this.timer = setInterval(() => this.pump(), 25);
    this.pump();
  }

  stop(silent = false) {
    if (!this.playing) return;
    this.stoppedAt = this.positionTick();
    this.playing = false;
    clearInterval(this.timer);
    this.timer = null;
    this.engine.allOff();
    if (!silent && this.onStop) this.onStop();
  }

  // Where the playhead is now, in ticks (negative during a count-in).
  positionTick() {
    if (!this.playing) return this.stoppedAt;
    const song = this.getSong();
    const now = this.engine.time;
    const s = this.prevSeg && now < this.seg.t0 ? this.prevSeg : this.seg;
    const sec = now - s.t0 + s.sec0;
    if (sec < 0) return sec * 1000; // count-in: just "before zero"
    return secToTick(song, sec);
  }

  loopRange(song) {
    if (!this.loopOn) return null;
    return song.loop && song.loop.to > song.loop.from ? song.loop : { from: 0, to: totalTicks(song) };
  }

  pump() {
    if (!this.playing) return;
    const song = this.getSong();
    const e = this.engine;
    const loop = this.loopRange(song);
    const endTick = totalTicks(song);
    let guard = 0;
    while (guard++ < 8) {
      const horizonSec = e.time - this.seg.t0 + this.seg.sec0 + AHEAD;
      if (horizonSec <= 0) return;
      let horizon = secToTick(song, horizonSec);
      const limit = loop ? loop.to : endTick;
      const wrap = horizon >= limit;
      if (wrap) horizon = limit;
      if (horizon > this.nextTick) this.schedule(song, this.nextTick, horizon);
      this.nextTick = Math.max(this.nextTick, horizon);
      if (!wrap) return;
      if (!loop) {
        // let the last notes ring, then stop
        if (e.time - this.seg.t0 + this.seg.sec0 >= tickToSec(song, endTick)) this.stop();
        return;
      }
      const reach = this.seg.t0 + (tickToSec(song, loop.to) - this.seg.sec0);
      this.prevSeg = this.seg;
      this.seg = { t0: reach, sec0: tickToSec(song, loop.from) };
      this.nextTick = loop.from;
    }
  }

  ctxTime(song, tick) {
    return this.seg.t0 + (tickToSec(song, tick) - this.seg.sec0);
  }

  schedule(song, from, to) {
    const e = this.engine;
    for (const t of song.tracks) {
      for (const n of t.notes) {
        if (n.tick < from || n.tick >= to) continue;
        const a = this.ctxTime(song, n.tick);
        const b = this.ctxTime(song, n.tick + soundingTicks(n));
        e.play(t.id, n.pitch, n.vel, a, b - a);
      }
    }
    if (this.clicks) {
      const bt = beatTicks(song), mt = measureTicks(song);
      for (let k = Math.ceil(from / bt) * bt; k < to; k += bt) e.play(CLICK, k % mt === 0 ? 96 : 89, 0.9, this.ctxTime(song, k), 0.05);
    }
  }
}
