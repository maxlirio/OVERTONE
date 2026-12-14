// The sound patch: everything that defines one instrument, as plain JSON.

export const SOUND_VERSION = 1;
export const MAX_PARTIALS = 64;

// env([[t, v, curve?], ...], sustainIndex, release)
export function env(points, sustain = -1, release = 0.1) {
  return { points: points.map(([t, v, c = 0]) => ({ t, v, c })), sustain, release };
}

export function partial(ratio, level, o = {}) {
  return { ratio, level, phase: o.phase || 0, pan: o.pan || 0, env: o.env || null };
}

// n harmonics (1x, 2x, 3x ...) with level given by fn(harmonicNumber).
export function harmonics(n, fn) {
  return Array.from({ length: n }, (_, i) => partial(i + 1, fn(i + 1)));
}

export function defaultPatch() {
  return {
    version: SOUND_VERSION,
    name: 'Pure sine',
    gain: 0.5,
    partials: harmonics(1, () => 1),
    damping: 0, // higher partials fade faster: per second, per ratio above 1
    amp: env([[0, 0], [0.01, 1]], 1, 0.15),
    noise: {
      level: 0,
      color: 'white',
      filter: { type: 'lowpass', cutoff: 8000, q: 0.7 },
      env: env([[0, 1], [0.08, 0]], -1, 0.05),
      rate: 40,
      follow: 0,
      sweep: 0,
      sweepTime: 0.3,
      pulse: 0,
      flutter: 0,
      flutterRate: 3,
      width: 0,
    },
    pitch: { env: null, glide: 0 }, // env values are semitones
    vibrato: { rate: 5, depth: 0, delay: 0.2, fade: 0.3 }, // depth in cents
    tremolo: { rate: 4, depth: 0 },
    filter: { on: false, type: 'lowpass', cutoff: 4000, q: 0.7, env: null, envAmount: 0, keyTrack: 0 },
    unison: { voices: 1, detune: 10, spread: 0.5 },
    velocity: { amp: 0.7, bright: 0.3 },
    fx: { reverb: 0, delay: 0, delayTime: 0.3, delayFeedback: 0.35 },
    // fixed resonances: the same frequencies are boosted whatever note is played
    body: { on: false, amount: 1, peaks: [] }, // peaks: { freq Hz, gain dB, q }
  };
}

const num = (v, d, lo, hi) => {
  v = typeof v === 'number' && isFinite(v) ? v : d;
  return v < lo ? lo : v > hi ? hi : v;
};

function normEnv(e, d) {
  if (!e || !Array.isArray(e.points) || !e.points.length) return d ? structuredClone(d) : null;
  const pts = e.points
    .map((p) => ({ t: num(p.t, 0, 0, 60), v: num(p.v, 0, -96, 96), c: num(p.c, 0, -1, 1) }))
    .sort((a, b) => a.t - b.t);
  const s = Number.isInteger(e.sustain) && e.sustain >= 0 && e.sustain < pts.length ? e.sustain : -1;
  return { points: pts, sustain: s, release: num(e.release, 0.1, 0.002, 30) };
}

// Fill in anything missing and clamp everything to a safe range. Any patch that
// comes off disk or out of the editor goes through here before it is played.
// The kinds of noise, with what each is like.
export const NOISE_COLORS = [
  ['white', 'White (bright hiss)'],
  ['pink', 'Pink (softer)'],
  ['brown', 'Brown (deep rumble)'],
  ['blue', 'Blue (airy)'],
  ['violet', 'Violet (thin sizzle)'],
  ['crackle', 'Crackle (separate clicks)'],
  ['stepped', 'Stepped (old game console)'],
];

export function normalizePatch(p) {
  const d = defaultPatch();
  p = p && typeof p === 'object' ? p : {};
  const out = { version: SOUND_VERSION, name: typeof p.name === 'string' ? p.name : 'Untitled' };
  out.gain = num(p.gain, d.gain, 0, 2);
  out.partials = (Array.isArray(p.partials) ? p.partials : d.partials).slice(0, MAX_PARTIALS).map((q) => ({
    ratio: num(q.ratio, 1, 0.01, 200),
    level: num(q.level, 0, 0, 1),
    phase: num(q.phase, 0, 0, 1),
    pan: num(q.pan, 0, -1, 1),
    env: normEnv(q.env, null),
  }));
  out.tone = num(p.tone, 1, 0, 1); // level of all the sine waves together
  out.damping = num(p.damping, 0, 0, 20);
  out.amp = normEnv(p.amp, d.amp);
  for (const pt of out.amp.points) pt.v = num(pt.v, 0, 0, 1);
  const n = p.noise || {};
  const nf = n.filter || {};
  out.noise = {
    level: num(n.level, 0, 0, 1),
    color: NOISE_COLORS.some((c) => c[0] === n.color) ? n.color : 'white',
    filter: { type: ftype(nf.type), cutoff: num(nf.cutoff, 8000, 20, 20000), q: num(nf.q, 0.7, 0.1, 30) },
    env: normEnv(n.env, d.noise.env),
    rate: num(n.rate, 40, 0.5, 20000), // crackle: clicks a second; stepped: steps a second
    follow: num(n.follow, 0, 0, 1), // the filter moves with the note played
    sweep: num(n.sweep, 0, -6, 6), // octaves the filter starts away from "Around"
    sweepTime: num(n.sweepTime, 0.3, 0.005, 10),
    pulse: num(n.pulse, 0, 0, 1), // chopped once per cycle of the note (bow, breath)
    flutter: num(n.flutter, 0, 0, 1), // unsteady loudness (wind, breath)
    flutterRate: num(n.flutterRate, 3, 0.05, 40),
    width: num(n.width, 0, 0, 1), // different noise in each ear
  };
  const pi = p.pitch || {};
  out.pitch = { env: normEnv(pi.env, null), glide: num(pi.glide, 0, 0, 5) };
  const vb = p.vibrato || {};
  out.vibrato = { rate: num(vb.rate, 5, 0.05, 40), depth: num(vb.depth, 0, 0, 1200), delay: num(vb.delay, 0.2, 0, 5), fade: num(vb.fade, 0.3, 0, 5) };
  const tm = p.tremolo || {};
  out.tremolo = { rate: num(tm.rate, 4, 0.05, 40), depth: num(tm.depth, 0, 0, 1) };
  const f = p.filter || {};
  out.filter = {
    on: !!f.on,
    type: ftype(f.type),
    cutoff: num(f.cutoff, 4000, 20, 20000),
    q: num(f.q, 0.7, 0.1, 30),
    env: normEnv(f.env, null),
    envAmount: num(f.envAmount, 0, -8, 8),
    keyTrack: num(f.keyTrack, 0, 0, 1),
  };
  const u = p.unison || {};
  out.unison = { voices: Math.round(num(u.voices, 1, 1, 7)), detune: num(u.detune, 10, 0, 100), spread: num(u.spread, 0.5, 0, 1) };
  const v = p.velocity || {};
  out.velocity = { amp: num(v.amp, 0.7, 0, 1), bright: num(v.bright, 0.3, 0, 1) };
  const x = p.fx || {};
  out.fx = {
    reverb: num(x.reverb, 0, 0, 1),
    delay: num(x.delay, 0, 0, 1),
    delayTime: num(x.delayTime, 0.3, 0.01, 2),
    delayFeedback: num(x.delayFeedback, 0.35, 0, 0.95),
  };
  const b = p.body || {};
  out.body = {
    on: !!b.on,
    amount: num(b.amount, 1, 0, 1),
    peaks: (Array.isArray(b.peaks) ? b.peaks : []).slice(0, 5).map((k) => ({ freq: num(k.freq, 1000, 30, 16000), gain: num(k.gain, 12, -24, 24), q: num(k.q, 4, 0.3, 30) })),
  };
  // the recording layer: the audio is kept apart, under each recording's id.
  // One recording, or several (zones) spread over the keys and the strength.
  const s = p.sample;
  const zone = (z) => {
    const secs = num(z.seconds, 1, 0.01, 60);
    return {
      id: z.id,
      gain: num(z.gain, 1, 0, 1000), // set once, so every recording is as loud as it should be
      root: num(z.root, 60, 0, 127),
      start: num(z.start, 0, 0, secs),
      loop: !!z.loop,
      loopStart: num(z.loopStart, 0, 0, secs),
      loopEnd: num(z.loopEnd, secs, 0, secs),
      fade: num(z.fade, 0.02, 0, 4),
      eq: !!z.eq,
      seconds: secs,
      ...(z.once ? { once: true } : {}), // plays to its end whatever the key does (a drum)
      ...(typeof z.name === 'string' && z.name ? { name: z.name.slice(0, 40) } : {}),
    };
  };
  const okId = (z) => z && typeof z.id === 'string' && z.id;
  if (s && Array.isArray(s.zones) && s.zones.some(okId)) {
    out.sample = {
      level: num(s.level, 1, 0, 1),
      tune: num(s.tune, 0, -100, 100),
      release: num(s.release, 0.15, 0.005, 8),
      attack: num(s.attack, 0, 0, 2),
      zones: s.zones.filter(okId).slice(0, 400).map((z) => ({ ...zone(z), lo: num(z.lo, 0, 0, 127), hi: num(z.hi, 127, 0, 127), vlo: num(z.vlo, 0, 0, 1), vhi: num(z.vhi, 1, 0, 1) })),
    };
    if (typeof s.about === 'string') out.sample.about = s.about.slice(0, 400);
    if (s.once) out.sample.once = true;
    if (s.kit) out.sample.kit = true; // a drum kit: each key is its own instrument
  } else if (okId(s)) {
    out.sample = { ...zone(s), level: num(s.level, 1, 0, 1), tune: num(s.tune, 0, -100, 100), release: num(s.release, 0.15, 0.005, 8), attack: num(s.attack, 0, 0, 2) };
  }
  return out;
}

function ftype(t) {
  return t === 'highpass' || t === 'bandpass' ? t : 'lowpass';
}

// ---- macros: reshape all the partials at once -----------------------------

// Replace the partial list with n harmonics, keeping levels where they exist.
export function setPartialCount(patch, n) {
  n = Math.max(1, Math.min(MAX_PARTIALS, n));
  const ps = patch.partials;
  while (ps.length < n) ps.push(partial(ps.length + 1, 0));
  ps.length = n;
}

// Brightness: each octave up is `db` decibels quieter (negative = louder).
export function applyTilt(patch, db) {
  for (const p of patch.partials) p.level = Math.min(1, p.level * Math.pow(10, (-db * Math.log2(Math.max(p.ratio, 1e-3))) / 20));
}

// Stretch the overtones away from neat multiples, the way stiff strings and
// bars do: ratio = n * sqrt(1 + b * n^2).
export function applyStretch(patch, b) {
  patch.partials.forEach((p, i) => {
    const n = i + 1;
    p.ratio = n * Math.sqrt(1 + b * n * n);
  });
}

export function resetRatios(patch) {
  patch.partials.forEach((p, i) => (p.ratio = i + 1));
}

export function normalizeLevels(patch) {
  const m = Math.max(...patch.partials.map((p) => p.level), 0);
  if (m > 0) for (const p of patch.partials) p.level /= m;
}

// Classic shapes, as overtone recipes.
export const SHAPES = {
  sine: (n) => (n === 1 ? 1 : 0),
  saw: (n) => 1 / n,
  square: (n) => (n % 2 ? 1 / n : 0),
  triangle: (n) => (n % 2 ? 1 / (n * n) : 0),
  all: () => 1,
};

export function applyShape(patch, name, count = 32) {
  const fn = SHAPES[name];
  if (!fn) return;
  patch.partials = harmonics(count, fn);
}

// ---- bodies ----------------------------------------------------------------

// Fixed resonances of real instruments and voices: [Hz, dB of boost, sharpness].
// Frequencies are from the acoustics literature (see the manual's sources):
// violin air mode near 280 Hz, wood modes near 450 and 565 Hz, bridge hill at
// 2-3 kHz; guitar air mode near 100 Hz and top plate near 200 Hz; cello wood
// mode at 173 Hz (its other peaks are the violin's scaled down, an estimate).
// Vowels are the tenor formants and bandwidths from the Csound formant table.
// The boosts are set by judgement: sources give where the peaks are, not how
// tall to make them on this instrument.
const vowel = (f, bw) => f.map((hz, i) => [hz, [16, 14, 12, 8, 4][i], Math.min(12, +(hz / bw[i]).toFixed(1))]);
export const BODIES = {
  // heights fitted to two recorded notes (University of Iowa samples, A4 and G3): see tools/video/fit-body.mjs
  'Violin': [[280, 6, 9], [450, 6.5, 5], [570, 8, 5], [2050, 12, 0.8], [4300, 6, 2]],
  'Cello': [[100, 10, 7], [173, 12, 8], [220, 8, 7], [1200, 7, 1.6]],
  'Acoustic guitar': [[100, 12, 8], [200, 11, 7], [400, 5, 4]],
  'Small wooden box': [[320, 12, 6], [640, 8, 5], [1300, 5, 3]],
  'Voice: ah': vowel([650, 1080, 2650, 2900, 3250], [80, 90, 120, 130, 140]),
  'Voice: eh': vowel([400, 1700, 2600, 3200, 3580], [70, 80, 100, 120, 120]),
  'Voice: ee': vowel([290, 1870, 2800, 3250, 3540], [40, 90, 100, 120, 120]),
  'Voice: oh': vowel([400, 800, 2600, 2800, 3000], [70, 80, 100, 130, 135]),
  'Voice: oo': vowel([350, 600, 2700, 2900, 3300], [40, 60, 100, 120, 120]),
  'Nasal tube': [[500, 10, 6], [1500, 12, 7], [2500, 8, 6]],
  'Presence (brighter)': [[3000, 9, 1.2]],
};

export function bodyPreset(name) {
  const b = BODIES[name];
  return b ? b.map(([freq, gain, q]) => ({ freq, gain, q })) : [];
}

// ---- starter sounds --------------------------------------------------------

export function presets() {
  const P = (name, o) => normalizePatch({ ...defaultPatch(), name, ...o });
  const list = [];

  list.push(P('Pure sine', {}));

  list.push(
    P('Organ', {
      gain: 0.3,
      partials: [1, 2, 3, 4, 6, 8, 10, 12, 16].map((r, i) => partial(r, [1, 0.8, 0.6, 0.5, 0.3, 0.3, 0.15, 0.1, 0.1][i])),
      amp: env([[0, 0], [0.008, 1]], 1, 0.06),
      velocity: { amp: 0.2, bright: 0 },
      fx: { reverb: 0.2, delay: 0, delayTime: 0.3, delayFeedback: 0.35 },
    })
  );

  list.push(
    P('Pluck', {
      gain: 0.4,
      partials: harmonics(24, (n) => 1 / n),
      damping: 1.6,
      amp: env([[0, 0], [0.002, 1], [2.5, 0, -0.5]], -1, 0.12),
      noise: { level: 0.25, color: 'white', filter: { type: 'lowpass', cutoff: 5000, q: 0.7 }, env: env([[0, 1], [0.02, 0]], -1, 0.02) },
    })
  );

  list.push(
    P('Bell', {
      gain: 0.3,
      // measured-style bell overtones: nowhere near whole multiples
      partials: [
        [0.5, 0.5, 6],
        [1, 1, 5],
        [1.19, 0.6, 4],
        [1.5, 0.45, 3.2],
        [2, 0.7, 2.6],
        [2.51, 0.35, 2],
        [2.66, 0.3, 1.8],
        [3.01, 0.25, 1.4],
        [4.1, 0.2, 1],
        [5.43, 0.12, 0.7],
        [6.8, 0.08, 0.5],
      ].map(([r, l, d]) => partial(r, l, { env: env([[0, 1], [d, 0, -0.6]], -1, d) })),
      amp: env([[0, 0], [0.002, 1], [6, 1]], -1, 2),
      velocity: { amp: 0.8, bright: 0.5 },
      fx: { reverb: 0.3, delay: 0, delayTime: 0.3, delayFeedback: 0.35 },
    })
  );

  list.push(
    P('Flute', {
      gain: 0.4,
      partials: [partial(1, 1), partial(2, 0.35), partial(3, 0.12), partial(4, 0.05), partial(5, 0.02)],
      amp: env([[0, 0], [0.07, 1, 0.4], [0.2, 0.85]], 2, 0.12),
      noise: { level: 0.12, color: 'pink', filter: { type: 'bandpass', cutoff: 2600, q: 1.2 }, env: env([[0, 1], [0.1, 0.35]], 1, 0.1) },
      vibrato: { rate: 5, depth: 12, delay: 0.25, fade: 0.4 },
      fx: { reverb: 0.25, delay: 0, delayTime: 0.3, delayFeedback: 0.35 },
    })
  );

  list.push(
    P('Strings', {
      gain: 0.22,
      partials: harmonics(20, (n) => 1 / n),
      amp: env([[0, 0], [0.25, 1, 0.3]], 1, 0.4),
      filter: { on: true, type: 'lowpass', cutoff: 3200, q: 0.7, env: null, envAmount: 0, keyTrack: 0.4 },
      unison: { voices: 3, detune: 14, spread: 0.7 },
      vibrato: { rate: 5.5, depth: 8, delay: 0.3, fade: 0.5 },
      fx: { reverb: 0.3, delay: 0, delayTime: 0.3, delayFeedback: 0.35 },
    })
  );

  list.push(
    P('Electric piano', {
      gain: 0.4,
      partials: [
        partial(1, 1),
        partial(2, 0.3, { env: env([[0, 1], [1.2, 0, -0.5]], -1, 0.2) }),
        partial(3, 0.12, { env: env([[0, 1], [0.6, 0, -0.5]], -1, 0.2) }),
        partial(14, 0.25, { env: env([[0, 1], [0.12, 0, -0.6]], -1, 0.05) }),
      ],
      amp: env([[0, 0], [0.003, 1], [4, 0, -0.5]], -1, 0.2),
      tremolo: { rate: 4.5, depth: 0.15 },
      velocity: { amp: 0.8, bright: 0.2 },
    })
  );

  list.push(
    P('Kick', {
      gain: 0.9,
      partials: [partial(1, 1), partial(1.6, 0.25, { env: env([[0, 1], [0.05, 0]], -1, 0.03) })],
      amp: env([[0, 1], [0.35, 0, -0.5]], -1, 0.05),
      pitch: { env: env([[0, 26], [0.07, 0, -0.6]], -1, 0.1), glide: 0 },
      noise: { level: 0.3, color: 'white', filter: { type: 'lowpass', cutoff: 3000, q: 0.7 }, env: env([[0, 1], [0.012, 0]], -1, 0.01) },
      velocity: { amp: 0.6, bright: 0 },
    })
  );

  list.push(
    P('Snare', {
      gain: 0.6,
      partials: [
        partial(1, 0.8, { env: env([[0, 1], [0.12, 0, -0.5]], -1, 0.05) }),
        partial(1.59, 0.5, { env: env([[0, 1], [0.09, 0, -0.5]], -1, 0.05) }),
        partial(2.14, 0.3, { env: env([[0, 1], [0.06, 0, -0.5]], -1, 0.05) }),
      ],
      amp: env([[0, 1], [0.3, 0]], -1, 0.05),
      pitch: { env: env([[0, 5], [0.03, 0]], -1, 0.1), glide: 0 },
      noise: { level: 0.8, color: 'white', filter: { type: 'bandpass', cutoff: 4200, q: 0.6 }, env: env([[0, 1], [0.2, 0, -0.5]], -1, 0.05) },
      velocity: { amp: 0.7, bright: 0 },
    })
  );

  list.push(
    P('Hi-hat', {
      gain: 0.4,
      partials: [partial(1, 0)],
      amp: env([[0, 1], [0.08, 0, -0.4]], -1, 0.03),
      noise: { level: 0.9, color: 'white', filter: { type: 'highpass', cutoff: 7500, q: 0.8 }, env: env([[0, 1], [0.07, 0, -0.5]], -1, 0.03) },
      velocity: { amp: 0.7, bright: 0 },
    })
  );

  return list;
}

// The metronome's own sound (never saved with a song).
export function clickPatch() {
  return normalizePatch({
    ...defaultPatch(),
    name: 'Click',
    gain: 0.5,
    partials: [partial(1, 1), partial(2.4, 0.4)],
    amp: env([[0, 1], [0.04, 0, -0.5]], -1, 0.02),
    velocity: { amp: 0.5, bright: 0 },
  });
}
