// "From a recording": measure a recorded note and turn it into an editable sound.

import { h, button, select, dialog, toast } from '../dom.js';
import { analyze, toMono } from '../../dsp/analyze.js';
import { parseAiff } from '../../dsp/aiff.js';
import { renderNote, matchSampleGain } from '../../dsp/render.js';
import { pitchName } from '../../model/song.js';
import { makeSample, putSample, newSampleId } from '../../dsp/samples.js';
import { findSound, trimTake } from '../../dsp/trim.js';

function pickFile() {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: 'audio/*,.wav,.aif,.aiff,.aifc,.mp3,.m4a,.flac,.ogg,.caf' });
    input.addEventListener('change', () => resolve(input.files[0] || null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

export async function importRecording(app, file) {
  if (!file) file = await pickFile();
  if (!file) return null;
  const bytes = await file.arrayBuffer();
  let channels, sr;
  const aiff = parseAiff(bytes);
  if (aiff) {
    channels = aiff.channels;
    sr = aiff.sampleRate;
  } else {
    try {
      const audio = await app.engine.ctx.decodeAudioData(bytes.slice(0));
      channels = Array.from({ length: audio.numberOfChannels }, (_, c) => audio.getChannelData(c));
      sr = audio.sampleRate;
    } catch {
      toast('That file could not be read as sound');
      return null;
    }
  }
  return importSamples(app, toMono(channels), sr, file.name.replace(/\.[^.]+$/, ''));
}

// The dialog: shows what was heard, lets the choices be overruled, and plays the
// recording and the rebuilt sound side by side before anything is kept.
export function importSamples(app, mono, sr, name) {
  const ctx = app.engine.ctx;
  let result = null;
  let playing = null;
  const opts = { count: 48, kind: 'auto', tuning: 'auto', pitch: null };
  // what the new sound is made from: the recording itself (as a sampler plays
  // it), the sine-wave copy, or both
  let made = 'rec';
  const sampleId = newSampleId();
  let sample = null;
  const found = findSound(mono, sr);
  const take = found.end > found.start ? trimTake(mono, sr, found) : mono;
  // the patch as it will be kept, for the chosen way of making it
  const finalPatch = () => {
    const p = JSON.parse(JSON.stringify(result.patch));
    if (sample) {
      p.sample = { ...sample.layer, level: made === 'sines' ? 0 : made === 'both' ? 0.7 : 1 };
      p.tone = made === 'rec' ? 0 : made === 'both' ? 0.7 : 1;
      if (made === 'rec') p.noise.level = 0;
    }
    return p;
  };
  const stop = () => {
    if (playing) {
      try {
        playing.stop();
      } catch {}
      playing = null;
    }
  };
  const play = (data, rate) => {
    stop();
    if (!ctx) return;
    const buf = ctx.createBuffer(1, data.length, rate);
    buf.getChannelData(0).set(data);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start();
    playing = src;
  };
  const rebuilt = () => {
    const i = result.info;
    const held = i.hold ? Math.min(2, Math.max(0.6, i.seconds * 0.7)) : Math.min(i.seconds, 8);
    return renderNote(finalPatch(), { pitch: i.midi, vel: 0.9, dur: held, sr: ctx ? ctx.sampleRate : 48000 }).L;
  };

  return dialog(
    `New sound from “${name}”`,
    (close) => {
      const heard = h('div', { class: 'import-heard', text: 'Measuring…' });
      const advice = h('div', { class: 'dim' });
      const bars = h('canvas', { class: 'import-bars' });
      const noteSel = select([['', 'As heard']], '', (v) => {
        opts.pitch = v === '' ? null : +v;
        run();
      }, { title: 'If the note was heard wrong (often an octave out), say which note was played' });
      for (let m = 21; m <= 108; m++) noteSel.append(h('option', { value: String(m), text: pitchName(m) }));
      const kindSel = select([['auto', 'Decide for me'], ['ring', 'Rings out by itself (struck, plucked)'], ['hold', 'Holds while the key is down (blown, bowed, sung)']], 'auto', (v) => {
        opts.kind = v;
        run();
      });
      const tuneSel = select([['auto', 'Decide for me'], ['multiples', 'On multiples of the note (strings, winds, voices)'], ['free', 'Wherever they are (bells, bars, drums)']], 'auto', (v) => {
        opts.tuning = v;
        run();
      });
      const madeSel = select([['rec', 'The recording itself (closest to the real thing)'], ['both', 'The recording and the sine waves together'], ['sines', 'Sine waves only (every overtone can be edited)']], made, (v) => {
        made = v;
        stop();
      }, { title: 'The recording itself is played higher or lower for each key, the way a sampler does it. The sine-wave copy is kept in the sound either way, so you can blend the two later' });
      const countSel = select([[16, 'Up to 16'], [32, 'Up to 32'], [48, 'Up to 48'], [64, 'Up to 64']], 48, (v) => {
        opts.count = +v;
        run();
      });
      const keep = button('Keep this sound', () => {
        stop();
        close({ patch: finalPatch(), info: result.info, sample });
      }, { class: 'on primary' });
      const draw = () => {
        const dpr = devicePixelRatio || 1;
        const w = bars.clientWidth || 600, hh = 70;
        bars.width = w * dpr;
        bars.height = hh * dpr;
        const c = bars.getContext('2d');
        c.setTransform(dpr, 0, 0, dpr, 0, 0);
        c.clearRect(0, 0, w, hh);
        if (!result) return;
        const ps = result.patch.partials;
        const top = Math.max(...ps.map((p) => p.ratio), 2);
        c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent');
        for (const p of ps) {
          if (!(p.level > 0)) continue;
          // height in dB (60 dB range) so quiet overtones still show
          const v = Math.max(0, 1 + (20 * Math.log10(p.level / Math.max(...ps.map((q) => q.level)))) / 60);
          c.fillRect((p.ratio / (top * 1.03)) * w - 1.5, hh - v * (hh - 4), 3, v * (hh - 4));
        }
      };
      const run = () => {
        stop();
        heard.textContent = 'Measuring…';
        keep.disabled = true;
        setTimeout(() => {
          try {
            result = analyze(mono, sr, { ...opts, name });
          } catch (e) {
            result = null;
            heard.textContent = e.message;
            advice.textContent = '';
            draw();
            return;
          }
          const i = result.info;
          sample = makeSample(take, sr, { f0: i.overtones ? i.f0 : 0, hold: !!i.hold, id: sampleId });
          putSample(sampleId, sample.audio);
          sample.layer.gain = matchSampleGain({ ...result.patch, sample: sample.layer }, i.midi, i.hold ? 1 : Math.min(i.seconds, 3), sr);
          const off = Math.round(i.cents);
          heard.textContent = [
            i.overtones ? `Heard ${pitchName(i.midi)} (${i.f0.toFixed(1)} Hz${Math.abs(off) >= 5 ? `, ${Math.abs(off)} cents ${off > 0 ? 'sharp' : 'flat'}` : ''})` : 'No clear note: all noise',
            `${i.seconds.toFixed(1)} s`,
            i.overtones ? `${i.overtones} overtone${i.overtones === 1 ? '' : 's'} ${i.onMultiples ? 'on multiples of the note' : 'off the multiples'}` : null,
            i.hold ? 'holds' : 'rings out',
            i.noise > 0 ? 'with a noise layer' : null,
            i.vibrato ? `vibrato ${Math.round(i.vibrato)} cents` : null,
            i.slides ? 'pitch slides' : null,
          ].filter(Boolean).join('  ·  ');
          const share = Math.round(i.explained * 100);
          advice.textContent =
            (i.overtones === 0
              ? 'Nothing here holds a steady pitch, so the copy is shaped noise.'
              : share >= 90
                ? `The overtones account for ${share}% of the recording. The copy should be close.`
                : share >= 60
                  ? `The overtones account for ${share}% of the recording; the rest becomes the noise layer. Expect the character but not an exact copy.`
                  : `The overtones account for only ${share}% of the recording. It may be more than one note, very noisy, or have reverb on it; the copy will be rough.`) + (i.cut ? ' Only the first 12 seconds were used.' : '');
          keep.disabled = false;
          draw();
        }, 30);
      };
      run();
      return [
        heard,
        bars,
        advice,
        h(
          'div',
          { class: 'import-grid' },
          h('label', { text: 'Made from' }),
          madeSel,
          h('label', { text: 'Note' }),
          noteSel,
          h('label', { text: 'It' }),
          kindSel,
          h('label', { text: 'Overtones sit' }),
          tuneSel,
          h('label', { text: 'How many' }),
          countSel
        ),
        h(
          'div',
          { class: 'foot' },
          button('▶ Recording', () => play(mono, sr), { title: 'Play the recording' }),
          button('▶ Rebuilt', () => result && play(rebuilt(), ctx ? ctx.sampleRate : 48000), { title: 'Play the sound made from it, at the same note' }),
          h('span', { class: 'grow' }),
          button('Cancel', () => {
            stop();
            close(null);
          }),
          keep
        ),
      ];
    },
    { wide: true }
  ).then(async (r) => {
    stop();
    if (!r) return null;
    if (r.sample && r.patch.sample) await app.keepSample(r.patch.sample.id, r.sample.audio);
    const p = await app.addSound(r.patch, name);
    // test at the note that was recorded
    const near = [33, 45, 57, 69, 81].reduce((a, b) => (Math.abs(b - r.info.midi) < Math.abs(a - r.info.midi) ? b : a));
    app.testPitch = near;
    if (app.view !== 'sound') app.setView('sound');
    else app.designer.refresh();
    app.designer.testSel.value = String(near);
    toast(`Added “${p.name}”`);
    return p;
  });
}
