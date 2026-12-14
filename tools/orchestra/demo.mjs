// A short original piece for the orchestra sounds, written as an OVERTONE song
// and rendered to a WAV so the instruments can be heard together.
//
//   node tools/orchestra/demo.mjs <pack folder> <out.song.json> <out.wav>

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeSample, putSample } from '../../js/dsp/samples.js';
import { normalizePatch } from '../../js/model/sound.js';
import { newSong, newTrack, normalizeSong, PPQ } from '../../js/model/song.js';
import { renderSong } from '../../js/dsp/render.js';
import { encodeWav } from '../../js/dsp/wav.js';

const [PACK, SONG_OUT, WAV_OUT] = process.argv.slice(2);
const load = (name) => {
  const p = normalizePatch(JSON.parse(readFileSync(join(PACK, 'sounds', name + '.sound.json'), 'utf8')));
  for (const z of p.sample.zones) putSample(z.id, decodeSample(readFileSync(join(PACK, 'samples', z.id + '.sample.json'), 'utf8')));
  return p;
};
const Q = PPQ, BAR = Q * 4;
const song = newSong('Orchestra demo');
song.tempos = [{ tick: 0, bpm: 76 }];
song.key = { tonic: 2, mode: 'minor' };
song.measures = 11;
song.tracks = [];
const track = (sound, gain, pan, staff) => {
  const t = newTrack(load(sound), sound.replace('Orch ', ''));
  t.soundName = sound;
  t.gain = gain;
  t.pan = pan;
  t.staff = staff || 'auto';
  song.tracks.push(t);
  return (bar, beat, beats, pitch, vel = 0.7) => t.notes.push({ pitch, tick: Math.round(bar * BAR + beat * Q), dur: Math.round(beats * Q), vel });
};
// D minor: Dm | Bb | F | C | Gm | Dm/A | A | Dm | Dm
const chords = [
  [38, [62, 65, 69]], [34, [62, 65, 70]], [41, [60, 65, 69]], [36, [60, 64, 67]],
  [43, [62, 67, 70]], [45, [62, 65, 69]], [45, [61, 64, 69]], [38, [62, 65, 69]], [38, [62, 66, 69]],
];
const strings = track('Orch Full strings', 0.75, 0, 'grand');
const basses = track('Orch Double bass', 0.7, 0.25, 'bass');
const horn = track('Orch French horn', 0.75, -0.2);
const flute = track('Orch Flute', 0.6, -0.1);
const oboe = track('Orch Oboe', 0.5, 0.1);
const pizz = track('Orch Strings pizzicato', 0.8, 0.1, 'grand');
const harp = track('Orch Harp', 0.6, -0.35, 'grand');
const trumpet = track('Orch Trumpet', 0.55, 0.2);
const trombone = track('Orch Trombone', 0.6, 0.3, 'bass');
const timp = track('Orch Timpani', 0.9, 0, 'bass');
const glock = track('Orch Glockenspiel', 0.4, -0.3);
const troll = track('Orch Timpani roll', 0.7, 0, 'bass');
const bells = track('Orch Tubular bells', 0.5, 0.25);
const kit = track('Orch Percussion', 0.8, 0);
const BASS_DRUM = 36, SNARE = 38, SNARE_ROLL = 40, TAM_TAM = 45, CRASH = 49, SUS_CYMBAL = 51, TAMBOURINE = 54, TRIANGLE = 81;

chords.forEach(([root, tones], b) => {
  const loud = b < 4 ? 0.5 : b < 6 ? 0.7 : 0.9;
  const len = b === 8 ? 8 : 4;
  for (const p of tones) strings(b, 0, len - 0.1, p, loud);
  strings(b, 0, len - 0.1, root + 12, loud);
  if (b >= 4) strings(b, 0, len - 0.1, tones[0] + 12, loud);
  basses(b, 0, len - 0.1, root - (root > 40 ? 12 : 0), loud);
  if (b < 4) for (let q = 0; q < 4; q++) pizz(b, q, 0.5, q === 0 ? root + 12 : tones[(q - 1) % 3], 0.55 + (q === 0 ? 0.15 : 0));
});
// the tune: horn first, then flute and oboe an octave up
const tune = [
  [0, 0, 2, 62], [0, 2, 1, 65], [0, 3, 1, 69], [1, 0, 3, 70], [1, 3, 1, 69],
  [2, 0, 2, 69], [2, 2, 1, 65], [2, 3, 1, 67], [3, 0, 4, 64],
];
for (const [b, q, l, p] of tune) horn(b, q, l - 0.08, p - 12 + 12, 0.75);
const tune2 = [
  [4, 0, 1.5, 74], [4, 1.5, 0.5, 75], [4, 2, 1, 77], [4, 3, 1, 79], [5, 0, 2, 81], [5, 2, 1, 77], [5, 3, 1, 74],
  [6, 0, 1.5, 76], [6, 1.5, 0.5, 74], [6, 2, 1, 73], [6, 3, 1, 76], [7, 0, 4, 74],
];
for (const [b, q, l, p] of tune2) {
  flute(b, q, l - 0.06, p, 0.8);
  oboe(b, q, l - 0.06, p - 12, 0.65);
}
// harp arpeggios under the second half
for (let b = 4; b < 8; b++) {
  const [root, tones] = chords[b];
  const up = [root, root + 7, tones[0], tones[1], tones[2], tones[0] + 12, tones[1] + 12, tones[2] + 12];
  up.forEach((p, i) => harp(b, i * 0.5, 1.5, p, 0.6 + 0.03 * i));
}
// brass and drums for the close
for (const b of [6, 7]) {
  const [root, tones] = chords[b];
  trumpet(b, 0, 3.8, tones[2], 0.85);
  trumpet(b, 0, 3.8, tones[1], 0.8);
  trombone(b, 0, 3.8, root + 12, 0.85);
  trombone(b, 0, 3.8, tones[0] - 12, 0.8);
  horn(b, 0, 3.8, tones[0], 0.85);
}
for (const [b, q, p, v] of [[3, 3, 45, 0.5], [4, 0, 43, 0.8], [5, 3.5, 45, 0.5], [6, 0, 45, 0.9], [6, 2, 45, 0.7], [6, 3, 45, 0.8], [6, 3.5, 45, 0.85], [7, 0, 38, 1], [8, 0, 38, 0.9]]) timp(b, q, 2, p, v);
for (const [b, q, p] of [[4, 0, 86], [5, 0, 93], [7, 0, 86], [8, 0, 90], [8, 0.5, 93], [8, 1, 98]]) glock(b, q, 2, p, 0.6);
// percussion: a triangle over the opening, a tambourine under the second tune,
// rolls into the brass entry, cymbals and bass drum on the big chords
for (const b of [0, 1, 2, 3]) kit(b, 2, 0.25, TRIANGLE, 0.35);
for (let b = 4; b < 6; b++) for (const q of [1, 3]) kit(b, q, 0.25, TAMBOURINE, 0.45);
kit(5, 2, 2, SNARE_ROLL, 0.5);
troll(5, 2, 2, 45, 0.75);
kit(5, 2, 0.25, SUS_CYMBAL, 0.4);
for (const b of [6, 7]) {
  kit(b, 0, 0.25, CRASH, b === 6 ? 0.85 : 1);
  kit(b, 0, 0.25, BASS_DRUM, 0.9);
  for (const [q, v] of [[1, 0.5], [2, 0.7], [2.5, 0.45], [2.75, 0.45], [3, 0.75], [3.5, 0.6]]) kit(b, q, 0.25, SNARE, v);
}
kit(7, 2, 2, SNARE_ROLL, 0.8);
kit(8, 0, 0.25, BASS_DRUM, 1);
kit(8, 0, 0.25, CRASH, 0.9);
kit(8, 0, 0.25, TAM_TAM, 0.5);
for (const [q, p] of [[0, 62], [2, 69], [4, 74]]) bells(8, q, 2, p, 0.7);
// the last chord, D major, everyone
for (const p of [62, 66, 69]) {
  horn(8, 0, 7.5, p - 12, 0.7);
  flute(8, 0, 7.5, p + 12, 0.6);
}
harp(8, 0, 4, 38, 0.8);
[50, 57, 62, 66, 69, 74, 78].forEach((p, i) => harp(8, 0.12 * i, 4, p, 0.7));

for (const t of song.tracks) t.gain *= 0.78; // headroom: the loudest chord stays clear of the limiter
const out = normalizeSong(song);
writeFileSync(SONG_OUT, JSON.stringify(out));
const t0 = Date.now();
const { L, R, sr } = renderSong(out, { sr: 48000 });
let peak = 0;
for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
writeFileSync(WAV_OUT, Buffer.from(encodeWav(L, R, sr)));
console.log(`${out.tracks.length} instruments, ${out.tracks.reduce((a, t) => a + t.notes.length, 0)} notes, ${(L.length / sr).toFixed(1)} s, peak ${peak.toFixed(2)}, rendered in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
