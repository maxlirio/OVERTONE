// Standard MIDI file (format 1) export of a song. Returns a Uint8Array.

import { PPQ, soundingTicks } from './song.js';

function varLen(n) {
  const out = [n & 0x7f];
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
}

function chunk(tag, bytes) {
  const n = bytes.length;
  return [...tag].map((c) => c.charCodeAt(0)).concat([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], bytes);
}

function text(type, s) {
  const b = [...new TextEncoder().encode(s)];
  return [0xff, type, ...varLen(b.length), ...b];
}

export function encodeMidi(song) {
  const tracks = [];
  // conductor track: tempo and metre
  let ev = [];
  let last = 0;
  ev.push(0, ...text(0x03, song.title));
  ev.push(0, 0xff, 0x58, 4, song.timeSig[0], Math.log2(song.timeSig[1]), 24, 8);
  for (const t of song.tempos) {
    const us = Math.round(60000000 / t.bpm);
    ev.push(...varLen(t.tick - last), 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255);
    last = t.tick;
  }
  ev.push(0, 0xff, 0x2f, 0);
  tracks.push(chunk('MTrk', ev));

  song.tracks.forEach((t, i) => {
    const ch = i % 16;
    const list = [];
    for (const n of t.notes) {
      const v = Math.max(1, Math.min(127, Math.round(n.vel * 127)));
      list.push([n.tick, 1, n.pitch, v]);
      list.push([n.tick + soundingTicks(n), 0, n.pitch, 0]);
    }
    list.sort((a, b) => a[0] - b[0] || a[1] - b[1]); // offs before ons at the same tick
    ev = [0, ...text(0x03, t.name)];
    last = 0;
    for (const [tick, on, pitch, v] of list) {
      ev.push(...varLen(tick - last), (on ? 0x90 : 0x80) | ch, pitch, v);
      last = tick;
    }
    ev.push(0, 0xff, 0x2f, 0);
    tracks.push(chunk('MTrk', ev));
  });

  const head = chunk('MThd', [0, 1, (tracks.length >> 8) & 255, tracks.length & 255, (PPQ >> 8) & 255, PPQ & 255]);
  return new Uint8Array(head.concat(...tracks));
}
