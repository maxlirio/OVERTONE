// "Record…": take one note from the microphone and hand it to the rebuild
// dialog, the same as a recording opened from a file.

import { h, button, select, dialog, css, IS_MAC } from '../dom.js';
import { findSound, trimTake } from '../../dsp/trim.js';
import { importSamples } from './importer.js';

const MAX_SECONDS = 20;

// Opens the microphone with everything that would reshape the sound turned off
// (the computer's echo removal and automatic volume ruin an instrument's tone).
function openMic(deviceId) {
  const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 };
  if (deviceId) audio.deviceId = { exact: deviceId };
  return navigator.mediaDevices.getUserMedia({ audio });
}

export async function recordSound(app) {
  await app.engine.start();
  const ctx = app.engine.ctx;
  if (ctx.state !== 'running') await ctx.resume().catch(() => {});
  if (!app.engine.tapReady) {
    await ctx.audioWorklet.addModule(new URL('../../audio/tap-worklet.js', import.meta.url));
    app.engine.tapReady = true;
  }
  const sr = ctx.sampleRate;
  let stream = null, source = null, tap = null, sink = null;
  let level = 0, hold = 0; // meter
  let recording = false, chunks = [], got = 0, raf = 0;
  let take = null; // { raw, found, mono }
  let player = null;

  const shut = () => {
    cancelAnimationFrame(raf);
    stopPlay();
    try { source && source.disconnect(); } catch {}
    try { tap && tap.disconnect(); } catch {}
    try { sink && sink.disconnect(); } catch {}
    if (tap) tap.port.onmessage = null;
    if (stream) for (const t of stream.getTracks()) t.stop();
    stream = source = tap = sink = null;
  };
  const stopPlay = () => {
    if (player) {
      try { player.stop(); } catch {}
      player = null;
    }
  };

  const picked = await dialog('Record a sound', (close) => {
    const status = h('div', { class: 'import-heard', text: 'Opening the microphone…' });
    const hint = h('div', { class: 'dim', text: 'Play or sing one note, at one pitch. Stay quiet for a moment before you start and after it ends; the quiet is cut off for you.' });
    const meter = h('canvas', { class: 'rec-meter' });
    const wave = h('canvas', { class: 'rec-wave' });
    const mics = select([['', 'Default microphone']], '', (v) => connect(v), { title: 'Which microphone or audio input to record from' });
    const name = h('input', { type: 'text', value: 'Recording', spellcheck: false, onKeydown: (e) => e.stopPropagation() });
    const recBtn = button('● Record', () => (recording ? finish() : begin()), { class: 'on primary rec-go', title: 'Start recording; press again to stop' });
    const listen = button('▶ Listen', () => play(), { title: 'Hear what was kept' });
    const use = button('Use this recording', () => close({ mono: take.mono, name: name.value.trim() || 'Recording' }), { class: 'on primary' });
    const settings = button('Open Microphone settings', () => window.overtone && window.overtone.micSettings && window.overtone.micSettings());
    settings.hidden = true;
    listen.disabled = use.disabled = recBtn.disabled = true;

    const fail = (text, denied) => {
      status.textContent = text;
      settings.hidden = !denied || !(window.overtone && window.overtone.micSettings);
      recBtn.disabled = true;
    };

    const connect = async (deviceId) => {
      shut();
      recording = false;
      try {
        if (window.overtone && window.overtone.mic && !(await window.overtone.mic())) throw Object.assign(new Error('denied'), { name: 'NotAllowedError' });
        stream = await openMic(deviceId);
      } catch (e) {
        if (e.name === 'NotAllowedError' || e.name === 'SecurityError') fail(IS_MAC ? 'OVERTONE is not allowed to use the microphone. Turn it on in System Settings › Privacy & Security › Microphone, then open this window again.' : 'OVERTONE is not allowed to use the microphone. Allow microphone access for desktop apps in your system’s privacy settings, then open this window again.', true);
        else if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') fail('No microphone was found. Plug one in, or pick another input.');
        else fail('The microphone could not be opened: ' + e.message);
        return;
      }
      if (!scrimAlive()) return shut();
      source = ctx.createMediaStreamSource(stream);
      tap = new AudioWorkletNode(ctx, 'overtone-tap', { numberOfInputs: 1, numberOfOutputs: 1, channelCountMode: 'max' });
      sink = ctx.createGain();
      sink.gain.value = 0; // nothing from the microphone reaches the speakers
      source.connect(tap).connect(sink).connect(ctx.destination);
      tap.port.onmessage = (e) => {
        const b = e.data;
        let p = 0;
        for (let i = 0; i < b.length; i++) if (Math.abs(b[i]) > p) p = Math.abs(b[i]);
        level = Math.max(p, level * 0.9);
        if (p >= hold) hold = p;
        if (recording) {
          chunks.push(b);
          got += b.length;
          if (got >= MAX_SECONDS * sr) finish();
        }
      };
      // names of the inputs are only given once the microphone is allowed
      try {
        const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications');
        const cur = stream.getAudioTracks()[0].getSettings().deviceId;
        mics.replaceChildren(h('option', { value: '', text: 'Default microphone' }), ...list.map((d) => h('option', { value: d.deviceId, text: d.label || 'Microphone' })));
        mics.value = deviceId && list.some((d) => d.deviceId === deviceId) ? deviceId : '';
        mics.title = list.find((d) => d.deviceId === cur)?.label || mics.title;
      } catch {}
      settings.hidden = true;
      recBtn.disabled = false;
      if (!take) status.textContent = 'Ready. Watch the level while you play: it should move well up the bar without reaching the red end.';
      tick();
    };

    const scrimAlive = () => meter.isConnected;

    const begin = () => {
      stopPlay();
      chunks = [];
      got = 0;
      hold = 0;
      take = null;
      recording = true;
      recBtn.textContent = '■ Stop';
      recBtn.classList.add('live');
      listen.disabled = use.disabled = true;
      mics.disabled = true;
      drawWave();
    };

    const finish = () => {
      if (!recording) return;
      recording = false;
      recBtn.textContent = '● Record again';
      recBtn.classList.remove('live');
      mics.disabled = false;
      const raw = new Float32Array(got);
      let o = 0;
      for (const c of chunks) {
        raw.set(c, o);
        o += c.length;
      }
      chunks = [];
      const found = findSound(raw, sr);
      const secs = (found.end - found.start) / sr;
      if (found.end <= found.start) {
        status.textContent = raw.length < sr * 0.2 ? 'That was too short. Press Record, play the note, then press Stop.' : 'Nothing was heard. Check that the right microphone is chosen and that the level bar moves when you make a sound.';
        take = { raw, found, mono: null };
      } else if (secs < 0.08) {
        status.textContent = 'Only a click was heard. Try again, a little louder or closer.';
        take = { raw, found, mono: null };
      } else {
        take = { raw, found, mono: trimTake(raw, sr, found) };
        const notes = [`Kept ${secs.toFixed(1)} s of sound out of ${(raw.length / sr).toFixed(1)} s recorded.`];
        if (found.peak >= 0.98) notes.push('It was too loud and has been clipped, which adds harshness that is not in the real sound: move back or turn the input down and record again.');
        else if (found.peak < 0.05) notes.push('It is very quiet, so hiss will be a large part of it: move closer or turn the input up if you can.');
        else if (found.floor > found.peak * 0.05) notes.push('The room is noisy compared with the note; the copy may come out with more noise than the instrument has.');
        if (got >= MAX_SECONDS * sr) notes.push(`Recording stops by itself at ${MAX_SECONDS} seconds.`);
        status.textContent = notes.join(' ');
        listen.disabled = use.disabled = false;
        use.focus();
      }
      drawWave();
    };

    const play = () => {
      stopPlay();
      if (!take || !take.mono) return;
      const buf = ctx.createBuffer(1, take.mono.length, sr);
      buf.getChannelData(0).set(take.mono);
      player = ctx.createBufferSource();
      player.buffer = buf;
      player.connect(ctx.destination);
      player.start();
    };

    const size = (c, hh) => {
      const dpr = devicePixelRatio || 1, w = c.clientWidth || 600;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hh * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(hh * dpr);
      }
      const g = c.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, hh);
      return [g, w];
    };
    // level on a dB scale: the left end is -60 dB, the right end is full
    const pos = (v) => Math.max(0, Math.min(1, 1 + (20 * Math.log10(Math.max(v, 1e-6))) / 60));
    const drawMeter = () => {
      const [g, w] = size(meter, 14);
      g.fillStyle = css('--line') || '#333';
      g.fillRect(w * pos(0.9), 0, w, 14);
      g.fillStyle = level >= 0.9 ? '#e5484d' : css('--accent');
      g.fillRect(0, 0, w * pos(level), 14);
      if (hold > 0) {
        g.fillStyle = hold >= 0.98 ? '#e5484d' : css('--text') || '#fff';
        g.fillRect(w * pos(hold) - 1, 0, 2, 14);
      }
    };
    const drawWave = () => {
      const hh = 80, [g, w] = size(wave, hh);
      const src = recording ? null : take && take.raw;
      const total = recording ? Math.max(got, sr * 3) : src ? src.length : 0;
      if (!total) return;
      g.fillStyle = css('--accent');
      const col = (x, lo, hi) => g.fillRect(x, hh / 2 - hi * (hh / 2 - 2), 1, Math.max(1, (hi - lo) * (hh / 2 - 2)));
      if (recording) {
        // one column per chunk group while it is coming in
        const per = total / w;
        let x = 0, lo = 0, hi = 0, seen = 0;
        for (const c of chunks) {
          for (let i = 0; i < c.length; i += 8) {
            if (c[i] < lo) lo = c[i];
            if (c[i] > hi) hi = c[i];
          }
          seen += c.length;
          while (seen >= (x + 1) * per) {
            col(x, lo, hi);
            x++;
            lo = hi = 0;
          }
        }
      } else {
        const per = total / w;
        for (let x = 0; x < w; x++) {
          let lo = 0, hi = 0;
          const a = Math.floor(x * per), b = Math.min(total, Math.floor((x + 1) * per) + 1);
          for (let i = a; i < b; i += Math.max(1, (b - a) >> 6)) {
            if (src[i] < lo) lo = src[i];
            if (src[i] > hi) hi = src[i];
          }
          col(x, lo, hi);
        }
        // what was cut away is dimmed
        const f = take.found;
        g.fillStyle = 'rgba(0,0,0,0.55)';
        if (f.end > f.start) {
          g.fillRect(0, 0, (f.start / total) * w, hh);
          g.fillRect((f.end / total) * w, 0, w, hh);
        } else g.fillRect(0, 0, w, hh);
      }
    };
    const tick = () => {
      cancelAnimationFrame(raf);
      if (!scrimAlive()) return shut();
      drawMeter();
      if (recording) {
        status.textContent = `Recording…  ${(got / sr).toFixed(1)} s`;
        drawWave();
      }
      raf = requestAnimationFrame(tick);
    };

    // test hook and the page itself can reach the buttons
    app.recorder = { begin, finish, get take() { return take; }, get ready() { return !recBtn.disabled; } };
    setTimeout(() => connect(''), 0);

    return [
      status,
      h('div', { class: 'rec-row' }, h('label', { text: 'Level' }), meter),
      wave,
      hint,
      h('div', { class: 'import-grid' }, h('label', { text: 'Microphone' }), mics, h('label', { text: 'Name' }), name),
      h('div', { class: 'foot' }, recBtn, listen, settings, h('span', { class: 'grow' }), button('Cancel', () => close(null)), use),
    ];
  }, { wide: true });

  shut();
  app.recorder = null;
  if (!picked) return null;
  return importSamples(app, picked.mono, sr, picked.name);
}
