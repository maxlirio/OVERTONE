// Worked examples for the manual: each one is a real, playable sound built the
// way the published references describe the instrument. The numbers that come
// from a source carry its key (see SOURCES); settings with no key are starting
// points chosen by ear-free reasoning and are marked "to taste" in the text.

import { defaultPatch, normalizePatch, env, partial, harmonics, bodyPreset } from './sound.js';

export const SOURCES = {
  risset: ['Risset bell, as implemented in Pure Data example D07 (Miller Puckette)', 'https://raw.githubusercontent.com/pure-data/pure-data/master/doc/3.audio.examples/D07.additive.pd'],
  strike: ['Strike tone: partials of a church bell', 'https://en.wikipedia.org/wiki/Strike_tone'],
  hibberts: ['Hibberts: identifying bell partials (doublets)', 'https://www.hibberts.co.uk/identifying-bell-partials/'],
  sosBells: ['Sound On Sound, Synth Secrets: Synthesizing Bells (Gordon Reid)', 'https://www.soundonsound.com/techniques/synthesizing-bells'],
  bars: ['CCRMA Music 150: percussion (bars, membranes, tuned bars)', 'https://ccrma.stanford.edu/CCRMA/Courses/150/percussion.html'],
  membrane: ['Vibrations of a circular membrane', 'https://en.wikipedia.org/wiki/Vibrations_of_a_circular_membrane'],
  timpani: ['HyperPhysics: timpani modes (Benade measurements)', 'http://hyperphysics.gsu.edu/hbase/Music/timpani.html'],
  hammond: ['Hammond organ: drawbars', 'https://en.wikipedia.org/wiki/Hammond_organ'],
  drawbarDb: ['Hammond drawbar science (measured step sizes)', 'https://www.stefanv.com/electronics/hammond_drawbar_science.html'],
  sosOrgan: ['Sound On Sound, Synth Secrets: Synthesizing Tonewheel Organs', 'https://www.soundonsound.com/techniques/synthesizing-tonewheel-organs-part-2'],
  waves: ['Sawtooth, square, triangle and pulse waves as harmonic series', 'https://en.wikipedia.org/wiki/Sawtooth_wave'],
  sosPluck: ['Sound On Sound, Synth Secrets: Synthesizing Plucked Strings', 'https://www.soundonsound.com/techniques/synthesizing-plucked-strings'],
  guitarBody: ['UNSW: how a guitar works (air and top-plate resonances)', 'https://newt.phys.unsw.edu.au/music/guitar/guitarintro.html'],
  inharm: ['Inharmonicity of stiff strings', 'https://en.wikipedia.org/wiki/Inharmonicity'],
  pianoB: ['DAFx 2004: inharmonicity coefficients of piano strings', 'https://dafx.de/paper-archive/2004/P_212.PDF'],
  weinreich: ['Weinreich: the coupled motion of piano strings (two-stage decay)', 'https://www.speech.kth.se/music/5_lectures/weinreic/motion.html'],
  violinBody: ['UNSW: violin body resonances (A0, B1-, B1+)', 'https://newt.phys.unsw.edu.au/music/people/mclennan_monopole.html'],
  violinAc: ['Violin acoustics: bridge hill, vibrato', 'https://en.wikipedia.org/wiki/Violin_acoustics'],
  vibrato: ['Vibrato rates and extents', 'https://en.wikipedia.org/wiki/Vibrato'],
  attack: ['Luce and Clark: durations of attack transients of non-percussive instruments', 'https://aes2.org/publications/elibrary-page/?id=1205'],
  sosFlute: ['Sound On Sound, Synth Secrets: Practical Flute Synthesis', 'https://www.soundonsound.com/techniques/practical-flute-synthesis'],
  sosFlute2: ['Sound On Sound, Synth Secrets: Synthesizing Simple Flutes (chiff)', 'https://www.soundonsound.com/techniques/synthesizing-simple-flutes'],
  clarinet: ['UNSW: clarinet acoustics', 'https://newt.phys.unsw.edu.au/jw/clarinetacoustics.html'],
  formants: ['HyperPhysics: formants of orchestral instruments (Backus)', 'https://hyperphysics.gsu.edu/hbase/Music/orchins.html'],
  brass: ['UNSW: brass acoustics (louder is brighter)', 'https://newt.phys.unsw.edu.au/jw/brassacoustics.html'],
  sosBrass: ['Sound On Sound, Synth Secrets: Synthesizing Brass Instruments', 'https://www.soundonsound.com/techniques/synthesizing-brass-instruments'],
  fmBrass: ['CCRMA (Julius Smith): Risset and Chowning on brass tones', 'https://ccrma.stanford.edu/~jos/sasp/FM_Brass.html'],
  vowels: ['Csound manual: formant tables for sung vowels', 'https://csound.com/docs/manual/MiscFormants.html'],
  speech: ['Peterson and Barney vowel formants', 'https://www.cs.princeton.edu/courses/archive/spr99/cs325/formants.html'],
  rhodes: ['Rhodes piano', 'https://en.wikipedia.org/wiki/Rhodes_piano'],
  kick808: ['DAFx 2014: a physically-informed model of the TR-808 bass drum', 'https://dafx14.fau.de/papers/dafx14_kurt_james_werner_a_physically_informed,_ci.pdf'],
  sosKick: ['Sound On Sound, Synth Secrets: Synthesizing Drums, the Bass Drum', 'https://www.soundonsound.com/techniques/synthesizing-drums-bass-drum'],
  sosSnare: ['Sound On Sound, Synth Secrets: Practical Snare Drum Synthesis', 'https://www.soundonsound.com/techniques/practical-snare-drum-synthesis'],
  cymbal808: ['ICMC 2014: the TR-808 cymbal (six oscillators, band-pass filters)', 'https://speech.di.uoa.gr/ICMC-SMC-2014/images/VOL_2/1453.pdf'],
  sosCymbal: ['Sound On Sound, Synth Secrets: Analysing Metallic Percussion', 'https://www.soundonsound.com/techniques/analysing-metallic-percussion'],
  sosCowbell: ['Sound On Sound, Synth Secrets: Synthesizing Cowbells and Claves', 'https://www.soundonsound.com/techniques/synthesizing-cowbells-claves'],
  supersaw: ['JP-8000 supersaw detune amounts (Szabo analysis)', 'https://www.kvraudio.com/forum/viewtopic.php?p=8572590'],
  pad: ['MusicRadar: how to make an 80s synth pad', 'https://www.musicradar.com/how-to/make-80s-synth-pad'],
  beats: ['Beats between close frequencies', 'https://en.wikipedia.org/wiki/Beat_(acoustics)'],
  missing: ['Missing fundamental', 'https://en.wikipedia.org/wiki/Missing_fundamental'],
  loudness: ['Equal-loudness contours', 'https://en.wikipedia.org/wiki/Equal-loudness_contour'],
  jnd: ['Just-noticeable differences in level and pitch', 'https://en.wikipedia.org/wiki/Just-noticeable_difference'],
  timbre: ['Timbre and the role of the attack', 'https://en.wikipedia.org/wiki/Timbre'],
  noiseColors: ['Colours of noise: white, pink, brown, blue, violet', 'https://en.wikipedia.org/wiki/Colors_of_noise'],
  pulsedNoise: ['CCRMA (Julius Smith, after Chafe): pulsed noise in bowed strings', 'https://ccrma.stanford.edu/~jos/ncbs/Pulsed_Noise.html'],
  nesNoise: ['NESdev: the NES noise channel (stepped pseudo-random noise at 16 rates)', 'https://nesdev.org/wiki/APU_Noise'],
  sms: ['CCRMA (Julius Smith): sines + noise modelling', 'https://ccrma.stanford.edu/~jos/sasp/Sines_Noise_Synthesis.html'],
  smsLimits: ['CCRMA (Julius Smith): limits of additive analysis', 'https://ccrma.stanford.edu/~jos/sasp/Vocoder_Based_Additive_Synthesis_Limitations.html'],
};

const P = (o) => normalizePatch({ ...defaultPatch(), ...o });
const fx = (reverb = 0, delay = 0) => ({ reverb, delay, delayTime: 0.3, delayFeedback: 0.35 });
const fade = (seconds, bend = 0.6) => env([[0, 1], [seconds, 0, bend]], -1, Math.min(seconds, 1));
const db = (d) => Math.pow(10, d / 20);
const body = (name, amount = 1) => ({ on: true, amount, peaks: bodyPreset(name) });

// A Hammond registration: nine digits 0-8, one per drawbar, 3 dB a step.
export const DRAWBAR_RATIOS = [0.5, 1.5, 1, 2, 3, 4, 5, 6, 8];
export function drawbars(setting) {
  const digits = setting.replace(/\D/g, '');
  return DRAWBAR_RATIOS.map((r, i) => {
    const pos = +digits[i] || 0;
    return partial(r, pos ? db(-3 * (8 - pos)) : 0);
  });
}

// Strengths of a string plucked at `where` (0..0.5 of its length): the nth
// overtone gets sin(n pi where) / n^2, so those at multiples of 1/where vanish.
export function plucked(count, where) {
  const raw = Array.from({ length: count }, (_, i) => Math.abs(Math.sin((i + 1) * Math.PI * where)) / ((i + 1) * (i + 1)));
  const top = Math.max(...raw);
  return raw.map((v, i) => partial(i + 1, v / top < 0.004 ? 0 : v / top));
}

export function recipes() {
  const R = [];
  const add = (group, name, o) => R.push({ group, name, ...o, patch: () => ({ ...P(o.make()), name }) });

  // ---- organs ---------------------------------------------------------------
  add('Organs', 'Jazz organ (88 8000 000)', {
    play: 57,
    sources: ['hammond', 'drawbarDb', 'sosOrgan'],
    why: 'A tonewheel organ is additive synthesis in metal: nine drawbars, each a near-sine at a fixed multiple of the note. Pulled out in the pattern 88 8000 000 (first three bars full) it is the classic jazz setting. The short ping at the start is the organ’s “percussion”: the third harmonic, decaying fast.',
    steps: [
      'Nine overtones at 0.5, 1.5, 1, 2, 3, 4, 5, 6 and 8 × the note. These are the nine drawbars; nothing else exists on the instrument (no 7th harmonic, for instance).',
      'Each drawbar step is about 3 dB. Position 8 is a full bar; position 4 is 12 dB down, a bar about a quarter high.',
      'Loudness shape: straight on, held, straight off. An organ key is a switch.',
      'Percussion: an extra overtone at 3 × with its own fade of about 0.2 s.',
      'Key click: a few milliseconds of noise. It was a fault of the real instrument that players came to want.',
      'Touch: “Soft is quieter” at 0. Organ keys ignore how hard you press.',
    ],
    make: () => ({
      gain: 0.13,
      partials: [...drawbars('888000000'), partial(3, 0.5, { env: env([[0, 1], [0.2, 0, 0.6]], -1, 0.05) })],
      amp: env([[0, 0], [0.004, 1]], 1, 0.03),
      noise: { level: 0.12, color: 'white', filter: { type: 'bandpass', cutoff: 2500, q: 0.7 }, env: env([[0, 1], [0.006, 0]], -1, 0.01) },
      velocity: { amp: 0, bright: 0 },
      fx: fx(0.15),
    }),
  });
  add('Organs', 'Organ, four drawbars (88 8800 000)', {
    play: 57,
    sources: ['hammond', 'sosOrgan'],
    why: 'The same organ with the fourth drawbar (2 × the note) pulled out as well: brighter and more insistent. Change one bar and you have a different registration; that is all an organist does.',
    steps: ['Start from the jazz organ.', 'Raise the bar at 2 × to full.', 'Try other settings by hand: each bar is one drawbar, full height is “8”.'],
    make: () => ({
      gain: 0.11,
      partials: drawbars('888800000'),
      amp: env([[0, 0], [0.004, 1]], 1, 0.03),
      noise: { level: 0.12, color: 'white', filter: { type: 'bandpass', cutoff: 2500, q: 0.7 }, env: env([[0, 1], [0.006, 0]], -1, 0.01) },
      velocity: { amp: 0, bright: 0 },
      fx: fx(0.15),
    }),
  });

  // ---- bells and bars -------------------------------------------------------
  add('Bells and bars', 'Risset bell', {
    play: 69,
    sources: ['risset', 'beats'],
    why: 'Jean-Claude Risset’s bell from the 1960s is the most copied additive recipe there is. Eleven sine waves, none on a whole multiple, each fading at its own speed so the tone darkens as it rings. The two lowest are doubled with a copy a hair sharp, and each pair beats slowly, which is the shimmer.',
    steps: [
      'Overtones at 0.56, 0.56, 0.92, 0.92, 1.19, 1.7, 2, 2.74, 3, 3.76 and 4.07 × the note.',
      'Strengths 1, 0.67, 1, 1.8, 2.67, 1.67, 1.46, 1.33, 1.33, 1, 1.33 (scaled here so the tallest is full height).',
      'Every overtone has its own fade. The lowest lasts the whole note; the others last 0.9, 0.65, 0.55, 0.32, 0.35, 0.25, 0.2, 0.15, 0.1 and 0.075 of that.',
      'The second 0.56 and the second 0.92 are tuned 1 Hz and 1.7 Hz sharp, so they beat once and 1.7 times a second. Here that offset is exact at A4 and scales with the note.',
      'No hold point: a bell cannot be sustained.',
    ],
    make: () => {
      const rows = [
        [0.56, 1, 1, 0],
        [0.56, 0.67, 0.9, 1],
        [0.92, 1, 0.65, 0],
        [0.92, 1.8, 0.55, 1.7],
        [1.19, 2.67, 0.32, 0],
        [1.7, 1.67, 0.35, 0],
        [2, 1.46, 0.25, 0],
        [2.74, 1.33, 0.2, 0],
        [3, 1.33, 0.15, 0],
        [3.76, 1, 0.1, 0],
        [4.07, 1.33, 0.075, 0],
      ];
      const total = 9;
      return {
        gain: 0.16,
        partials: rows.map(([r, a, d, hz]) => partial(r + hz / 440, a / 2.67, { env: fade(total * d, 0.7) })),
        amp: env([[0, 0], [0.003, 1], [total, 1]], -1, 3),
        velocity: { amp: 0.8, bright: 0.4 },
        fx: fx(0.3),
      };
    },
  });
  add('Bells and bars', 'Church bell', {
    play: 57,
    sources: ['strike', 'hibberts', 'sosBells'],
    why: 'Bell founders tune five low partials by name: hum, prime, tierce, quint and nominal. The tierce is a minor third above the prime, which is why bells sound sad. The note you hear is not any one of them; the ear infers it from the nominal and the partials above. After the strike the bright partials go first and the hum, an octave below, is the last thing left.',
    steps: [
      'Hum 0.5, prime 1, tierce 1.2, quint 1.5, nominal 2, then 2.5, 2.667, 3, 4, 5.333, 6.667 and 8 × the note.',
      'Fades: the hum longest, each higher partial shorter. (The fade times here are to taste; real bells vary.)',
      'A real bell is never perfectly round, so each partial is two a fraction of a hertz apart and warbles. The hum is doubled here about 0.6 Hz apart.',
      'A touch of noise for the clapper.',
    ],
    make: () => {
      const rows = [
        [0.5, 0.55, 14],
        [0.5 + 0.6 / 440, 0.4, 13],
        [1, 0.8, 9],
        [1.2, 0.7, 7],
        [1.5, 0.35, 5],
        [2, 1, 4.5],
        [2.5, 0.4, 3],
        [2.667, 0.3, 2.6],
        [3, 0.5, 2.2],
        [4, 0.4, 1.5],
        [5.333, 0.25, 1],
        [6.667, 0.18, 0.7],
        [8, 0.12, 0.5],
      ];
      return {
        gain: 0.13,
        partials: rows.map(([r, a, d]) => partial(r, a, { env: fade(d, 0.7) })),
        amp: env([[0, 0], [0.002, 1], [14, 1]], -1, 4),
        noise: { level: 0.25, color: 'white', filter: { type: 'bandpass', cutoff: 3000, q: 0.8 }, env: env([[0, 1], [0.015, 0]], -1, 0.02) },
        velocity: { amp: 0.8, bright: 0.4 },
        fx: fx(0.35),
      };
    },
  });
  add('Bells and bars', 'Glockenspiel', {
    play: 84,
    sources: ['bars'],
    why: 'A plain metal bar free at both ends rings at 1, 2.76, 5.40 and 8.93 × its lowest frequency. That set of numbers is the sound of struck metal bars; nothing in it lines up, which is why it glitters. Glockenspiels play very high (from G5), where the upper partials are too high and too short-lived to matter much.',
    steps: ['Overtones at 1, 2.756, 5.404 and 8.933 ×.', 'Strong first partial; the rest much weaker and gone within a fraction of a second.', 'Instant attack, no hold, a long ring. Play it high.'],
    make: () => ({
      gain: 0.32,
      partials: [partial(1, 1), partial(2.756, 0.35, { env: fade(0.6) }), partial(5.404, 0.2, { env: fade(0.25) }), partial(8.933, 0.1, { env: fade(0.1) })],
      amp: env([[0, 0], [0.001, 1], [4, 0, 0.6]], -1, 1.5),
      noise: { level: 0.15, color: 'white', filter: { type: 'highpass', cutoff: 5000, q: 0.7 }, env: env([[0, 1], [0.008, 0]], -1, 0.01) },
      velocity: { amp: 0.8, bright: 0.3 },
      fx: fx(0.25),
    }),
  });
  add('Bells and bars', 'Vibraphone', {
    play: 65,
    sources: ['bars'],
    why: 'Makers carve an arch under each bar to pull the second partial from 2.76 down to exactly 4 × (two octaves), so a vibraphone sounds in tune with itself where a glockenspiel does not. The resonator tubes hold the fundamental for seconds; a motor turning discs in the tubes gives the slow loudness wobble the instrument is named after.',
    steps: ['Overtones at 1 and 4 ×, with a weak third near 10 ×.', 'The fundamental rings for seconds; the 4 × partial fades in about a second.', 'Tremolo for the motor (speed to taste).'],
    make: () => ({
      gain: 0.4,
      partials: [partial(1, 1), partial(4, 0.3, { env: fade(1.2) }), partial(10, 0.08, { env: fade(0.25) })],
      amp: env([[0, 0], [0.002, 1], [7, 0, 0.6]], -1, 0.4),
      tremolo: { rate: 5, depth: 0.25 },
      velocity: { amp: 0.8, bright: 0.3 },
      fx: fx(0.3),
    }),
  });
  add('Bells and bars', 'Marimba', {
    play: 60,
    sources: ['bars'],
    why: 'Wooden bars tuned like a vibraphone’s (second partial at 4 ×, third near 9.2 ×), but wood loses energy quickly, so the note is a short, warm knock. The difference between marimba and vibraphone is almost entirely in the fade times.',
    steps: ['Overtones at 1, 4 and 9.2 ×.', 'Everything short: the fundamental under a second, the upper two a tenth of that.', 'A soft thump of low noise for the mallet.'],
    make: () => ({
      gain: 0.43,
      partials: [partial(1, 1), partial(4, 0.25, { env: fade(0.12) }), partial(9.2, 0.08, { env: fade(0.05) })],
      amp: env([[0, 0], [0.002, 1], [0.9, 0, 0.6]], -1, 0.25),
      noise: { level: 0.2, color: 'pink', filter: { type: 'lowpass', cutoff: 900, q: 0.7 }, env: env([[0, 1], [0.02, 0]], -1, 0.02) },
      velocity: { amp: 0.8, bright: 0.3 },
      fx: fx(0.2),
    }),
  });

  // ---- strings --------------------------------------------------------------
  add('Strings', 'Nylon guitar', {
    play: 52,
    sources: ['sosPluck', 'guitarBody', 'inharm'],
    why: 'Where you pluck decides which overtones exist. Plucked one fifth of the way along, every fifth overtone is missing, because the string cannot move at a point where you are holding it. After the pluck the high overtones die first, so the note mellows over the first second. The wooden box then boosts its own frequencies, near 100 and 200 Hz, whatever note is played.',
    steps: [
      'Overtone n has strength sin(n × π × position) ÷ n². With the position at one fifth, overtones 5, 10, 15 and 20 are silent.',
      '“High fade” makes each overtone die faster the higher it is.',
      'Loudness: instant attack, no hold, a few seconds of fade.',
      'Noise: a 15 ms low click for the finger.',
      'Body: Acoustic guitar.',
    ],
    make: () => ({
      gain: 0.43,
      partials: plucked(24, 0.2),
      damping: 0.9,
      amp: env([[0, 0], [0.002, 1], [3.5, 0, 0.6]], -1, 0.18),
      noise: { level: 0.3, color: 'pink', filter: { type: 'lowpass', cutoff: 2500, q: 0.7 }, env: env([[0, 1], [0.015, 0]], -1, 0.02) },
      body: body('Acoustic guitar', 0.8),
      velocity: { amp: 0.8, bright: 0.5 },
      fx: fx(0.15),
    }),
  });
  add('Strings', 'Piano', {
    play: 48,
    sources: ['inharm', 'pianoB', 'weinreich'],
    why: 'Three things separate a piano from a plucked string. Its steel strings are stiff, so each overtone is a little sharper than the last (overtone n sits at n × √(1 + B n²), with B around 0.0001 to 0.001 in the low octaves). Its notes fade in two stages: quickly at first (about 8 dB a second) and then much more slowly, because the two or three strings of each note pass energy back and forth. And the hammer makes a thud.',
    steps: [
      'About 24 overtones falling off steadily, then “Stretch” to push them sharp. A setting of 0.4 is B = 0.0004.',
      'Loudness: instant attack, a fast drop over the first second and a half, then a long slow tail.',
      '“High fade” so the top dies first.',
      'Layers 2 with a tiny detune stands in for the note’s several strings (amount to taste).',
      'Noise: a short low thud.',
      '“Soft is duller” high: a piano played softly is much less bright.',
    ],
    make: () => {
      const B = 0.0004;
      return {
        gain: 0.27,
        partials: Array.from({ length: 24 }, (_, i) => partial((i + 1) * Math.sqrt(1 + B * (i + 1) * (i + 1)), Math.pow(i + 1, -1.15) * (i % 7 === 6 ? 0.5 : 1))),
        damping: 0.35,
        amp: env([[0, 0], [0.002, 1], [1.5, 0.25, 0.4], [8, 0.05, 0.3], [13, 0, 0.2]], -1, 0.25),
        noise: { level: 0.35, color: 'pink', filter: { type: 'lowpass', cutoff: 1200, q: 0.7 }, env: env([[0, 1], [0.03, 0]], -1, 0.03) },
        unison: { voices: 2, detune: 1.5, spread: 0.3 },
        velocity: { amp: 0.85, bright: 0.6 },
        fx: fx(0.18),
      };
    },
  });
  add('Strings', 'Violin', {
    play: 67,
    sources: ['waves', 'violinBody', 'violinAc', 'vibrato', 'attack', 'pulsedNoise'],
    why: 'A bow grips and slips the string once per cycle, which makes a sawtooth: every overtone, each 1/n as strong. That raw buzz then passes through the violin’s body, which has resonances near 280 Hz (the air inside), 460 and 560 Hz (the wood) and a broad lift at 2 to 3 kHz. Because those stay put while the note moves, vibrato sweeps the overtones across them and the tone shimmers. That, and the slow start of a bowed note, are what make it a violin.',
    steps: [
      'Recipe: Saw.',
      'Loudness: a slow attack (bowed notes take tens of milliseconds to speak, up to 100 to 200 ms), then hold.',
      'Vibrato about 6 Hz and 30 cents, starting a quarter of a second into the note. Players do not wobble from the first instant.',
      'Body: Violin.',
      'A little hissing noise for the bow hair, held with the note, with “Buzz with note” up: a bow only hisses while the string is slipping, once per cycle.',
    ],
    make: () => ({
      gain: 0.11,
      partials: harmonics(28, (n) => 1 / n),
      amp: env([[0, 0], [0.09, 1, 0.3], [0.25, 0.9]], 2, 0.18),
      vibrato: { rate: 6, depth: 30, delay: 0.25, fade: 0.35 },
      noise: { level: 0.05, color: 'pink', filter: { type: 'bandpass', cutoff: 3500, q: 0.8 }, env: env([[0, 1], [0.1, 0.6]], 1, 0.15), pulse: 0.7 },
      body: body('Violin'),
      velocity: { amp: 0.6, bright: 0.5 },
      fx: fx(0.3),
    }),
  });
  add('Strings', 'Cello', {
    play: 45,
    sources: ['waves', 'vibrato'],
    why: 'The same bowed sawtooth an octave and a half lower, through a bigger box whose resonances sit lower. Slower attack, slower and narrower vibrato.',
    steps: ['Start from the violin.', 'Body: Cello.', 'Attack about 120 ms; vibrato about 5.5 Hz and 20 cents.', 'Play it between C2 and C4.'],
    make: () => ({
      gain: 0.2,
      partials: harmonics(32, (n) => 1 / n),
      amp: env([[0, 0], [0.12, 1, 0.3], [0.3, 0.9]], 2, 0.25),
      vibrato: { rate: 5.5, depth: 20, delay: 0.3, fade: 0.4 },
      noise: { level: 0.05, color: 'pink', filter: { type: 'bandpass', cutoff: 2200, q: 0.8 }, env: env([[0, 1], [0.12, 0.6]], 1, 0.2) },
      body: body('Cello'),
      velocity: { amp: 0.6, bright: 0.5 },
      fx: fx(0.3),
    }),
  });
  add('Strings', 'String section', {
    play: 60,
    sources: ['beats', 'waves'],
    why: 'Twenty violinists never play at exactly the same pitch. Their overtones beat against each other at random, and that constant slow churning is the ensemble sound. “Layers” does the same thing: copies of the whole sound, each slightly out of tune.',
    steps: ['Start from the violin, without vibrato or with very little.', 'Layers 5, Detune about 12 cents, Width high.', 'A slower attack and a longer release, and more Room.'],
    make: () => ({
      gain: 0.09,
      partials: harmonics(24, (n) => 1 / n),
      amp: env([[0, 0], [0.3, 1, 0.3]], 1, 0.5),
      vibrato: { rate: 5.5, depth: 6, delay: 0.4, fade: 0.5 },
      unison: { voices: 5, detune: 12, spread: 0.85 },
      body: body('Violin', 0.7),
      velocity: { amp: 0.5, bright: 0.4 },
      fx: fx(0.4),
    }),
  });

  // ---- winds ----------------------------------------------------------------
  add('Winds', 'Concert flute', {
    play: 72,
    sources: ['sosFlute', 'sosFlute2'],
    why: 'A flute makes very little above about 2 kHz, whatever note it plays, so high notes are nearly pure sines and low notes have a handful of overtones. What makes it sound blown is the air: a hiss under the whole note, and a brief puff of it before the tone settles (the “chiff”). The player’s vibrato is mostly a wobble of breath pressure, so it is as much a loudness and brightness wobble as a pitch one.',
    steps: [
      'Six overtones, falling away quickly. Played softly a flute is close to a sine.',
      'Loudness: an attack that is neither instant nor slow, then hold.',
      'Noise: a band around 2 to 3 kHz. Its curve starts high (the chiff) and settles low (the breath).',
      'Filter: Keep lows, around 2 kHz, so the limit stays put on every note.',
      'Tremolo and a little vibrato near 5.5 Hz, both delayed.',
    ],
    make: () => ({
      gain: 0.23,
      partials: [partial(1, 1), partial(2, 0.5), partial(3, 0.28), partial(4, 0.14), partial(5, 0.06), partial(6, 0.03)],
      amp: env([[0, 0], [0.06, 1, 0.3], [0.2, 0.88]], 2, 0.12),
      noise: { level: 0.16, color: 'pink', filter: { type: 'bandpass', cutoff: 2600, q: 1.2 }, env: env([[0, 1], [0.09, 0.3]], 1, 0.1) },
      filter: { on: true, type: 'lowpass', cutoff: 2200, q: 0.7, env: null, envAmount: 0, keyTrack: 0 },
      vibrato: { rate: 5.5, depth: 8, delay: 0.3, fade: 0.4 },
      tremolo: { rate: 5.5, depth: 0.12 },
      velocity: { amp: 0.6, bright: 0.6 },
      fx: fx(0.3),
    }),
  });
  add('Winds', 'Clarinet', {
    play: 58,
    sources: ['clarinet', 'formants', 'waves'],
    why: 'A clarinet is a tube closed at one end, and such a tube supports only the odd overtones: 1, 3, 5, 7. That gap where the even ones should be is the hollow, woody colour. It is the same recipe as a square wave. (Higher up the instrument the even overtones creep back in.)',
    steps: ['Recipe: Square, which is odd overtones only, each 1/n.', 'Add the even overtones back at a twentieth of the height: no real clarinet is perfectly odd.', 'Loudness: about 40 ms attack, then hold.', 'Body peaks near 1.6 and 4 kHz, the instrument’s measured formants.', 'A trace of breath noise.'],
    make: () => ({
      gain: 0.37,
      partials: harmonics(21, (n) => (n % 2 ? 1 / n : 0.05 / n)),
      amp: env([[0, 0], [0.04, 1, 0.3]], 1, 0.08),
      noise: { level: 0.04, color: 'pink', filter: { type: 'bandpass', cutoff: 3000, q: 0.8 }, env: env([[0, 1], [0.06, 0.4]], 1, 0.08) },
      body: { on: true, amount: 0.8, peaks: [{ freq: 1600, gain: 8, q: 3 }, { freq: 4000, gain: 6, q: 3 }] },
      velocity: { amp: 0.6, bright: 0.6 },
      fx: fx(0.25),
    }),
  });
  add('Winds', 'Oboe', {
    play: 65,
    sources: ['formants', 'vibrato'],
    why: 'An oboe has every overtone, and strong ones high up: the fundamental is not the loudest. Its nasal quality is two fixed formants, measured near 1400 and 3000 Hz.',
    steps: ['About 20 overtones with the strength peaking around the third to fifth.', 'Body peaks at 1400 and 3000 Hz, fairly sharp.', 'Quick attack, hold, a narrow vibrato.'],
    make: () => ({
      gain: 0.09,
      partials: harmonics(22, (n) => Math.min(1, n / 3) / Math.pow(Math.max(n, 3) / 3, 1.2)),
      amp: env([[0, 0], [0.03, 1, 0.3]], 1, 0.08),
      vibrato: { rate: 5.5, depth: 10, delay: 0.3, fade: 0.4 },
      body: { on: true, amount: 1, peaks: [{ freq: 1400, gain: 12, q: 5 }, { freq: 3000, gain: 9, q: 5 }] },
      velocity: { amp: 0.6, bright: 0.5 },
      fx: fx(0.25),
    }),
  });
  add('Winds', 'Trumpet', {
    play: 65,
    sources: ['brass', 'sosBrass', 'fmBrass', 'formants'],
    why: 'Risset’s discovery about brass: the louder it plays, the brighter it gets, and during the attack the high overtones arrive after the low ones. A trombone crescendo raises the fundamental 8 dB and the ninth overtone more than 45 dB. A brass tone that is equally bright at every moment and every loudness is the classic fake.',
    steps: [
      'About 18 overtones, strong up to the sixth or so.',
      'Give each overtone its own fade with a hold point, and make the higher ones rise later. Here overtone n takes about 20 ms + 7 ms × n to arrive.',
      '“Soft is duller” near the top, so a gentle note is mellow and a hard one blares.',
      'A slight dip in pitch for the first 50 ms, while the lips find the note.',
      'Body peaks near 1300 and 2500 Hz (the trumpet’s measured formants).',
      'Vibrato late, slow and shallow, if at all.',
    ],
    make: () => ({
      gain: 0.08,
      partials: harmonics(18, (n) => (n <= 6 ? 1 - (n - 1) * 0.06 : 0.7 * Math.pow(6 / n, 1.6))).map((p, i) => ({ ...p, env: env([[0, 0], [0.02 + 0.007 * (i + 1), 1, 0.3]], 1, 0.3) })),
      amp: env([[0, 0], [0.025, 1, 0.3], [0.15, 0.85]], 2, 0.1),
      pitch: { env: env([[0, -0.35], [0.05, 0, 0.3]], -1, 0.1), glide: 0 },
      vibrato: { rate: 5, depth: 6, delay: 0.5, fade: 0.5 },
      body: { on: true, amount: 0.8, peaks: [{ freq: 1300, gain: 8, q: 3 }, { freq: 2500, gain: 6, q: 3 }] },
      velocity: { amp: 0.7, bright: 0.85 },
      fx: fx(0.25),
    }),
  });

  // ---- voices ---------------------------------------------------------------
  const voice = (vowel, layers) => ({
    gain: layers > 1 ? 0.25 : 0.22,
    partials: harmonics(40, (n) => Math.pow(n, -1.3)),
    amp: env([[0, 0], [layers > 1 ? 0.18 : 0.08, 1, 0.3]], 1, layers > 1 ? 0.4 : 0.15),
    vibrato: { rate: 5.5, depth: layers > 1 ? 10 : 35, delay: 0.3, fade: 0.4 },
    noise: { level: 0.04, color: 'pink', filter: { type: 'bandpass', cutoff: 2500, q: 0.6 }, env: env([[0, 1], [0.1, 0.5]], 1, 0.15) },
    unison: { voices: layers, detune: 12, spread: 0.9 },
    body: body('Voice: ' + vowel),
    velocity: { amp: 0.5, bright: 0.4 },
    fx: fx(layers > 1 ? 0.45 : 0.25),
  });
  add('Voices', 'Voice singing “ah”', {
    play: 50,
    sources: ['vowels', 'speech', 'vibrato'],
    why: 'The vocal folds make a buzz with every overtone in it. The mouth and throat then boost three to five fixed bands, the formants, and which bands they are is the vowel. “Ah” is about 650, 1080 and 2650 Hz for a tenor; “ee” is 290, 1870 and 2800. Change the note and the formants stay where they are. That is the whole trick, and it is why a voice cannot be made from overtone strengths alone.',
    steps: ['About 40 overtones, falling off a little faster than a saw.', 'Body: Voice: ah. Switch to the other vowels and listen to the same buzz become a different word.', 'Vibrato 5.5 Hz. Solo singers are wide (often more than 50 cents each way); this uses 35.', 'A slowish attack and a breath of noise.'],
    make: () => voice('ah', 1),
  });
  add('Voices', 'Choir “oo”', {
    play: 55,
    sources: ['vowels', 'vibrato', 'beats'],
    why: 'A choir is the voice recipe plus many singers. Layers supplies the singers. Choir singers use much less vibrato than soloists (around 10 cents), since wide vibrato from thirty people turns to mud.',
    steps: ['Start from the voice.', 'Body: Voice: oo.', 'Layers 5, Detune 12, Width high.', 'Vibrato down to 10 cents. Slower attack, longer release, more Room.'],
    make: () => voice('oo', 5),
  });

  // ---- keys -----------------------------------------------------------------
  add('Keys', 'Tine electric piano', {
    play: 57,
    sources: ['rhodes'],
    why: 'In a Rhodes a hammer strikes a thin metal rod, the tine, fixed to a heavier bar. You hear two things: a bell-like ping from the tine at a high, unrelated frequency that dies in a fraction of a second, and a nearly pure tone that rings for seconds. Hit harder and the ping gets much stronger. FM pianos imitate the ping with a component at 11 to 14 × the note.',
    steps: ['A strong overtone 1, weak 2 and 3 with their own fades.', 'The tine: an overtone at about 13 × with a fade of a tenth of a second.', 'No hold; a fade of several seconds.', 'Tremolo for the suitcase model’s wobble (on the real one it swings between two speakers).', '“Soft is duller” up, so a hard hit barks.'],
    make: () => ({
      gain: 0.38,
      partials: [partial(1, 1), partial(2, 0.28, { env: fade(1.4) }), partial(3, 0.1, { env: fade(0.7) }), partial(13, 0.3, { env: fade(0.11) }), partial(13.9, 0.1, { env: fade(0.06) })],
      amp: env([[0, 0], [0.003, 1], [5, 0, 0.6]], -1, 0.2),
      tremolo: { rate: 4.5, depth: 0.18 },
      velocity: { amp: 0.8, bright: 0.6 },
      fx: fx(0.15),
    }),
  });

  // ---- drums ----------------------------------------------------------------
  add('Drums', 'Kick, drum-machine style', {
    play: 31,
    sources: ['kick808'],
    why: 'The TR-808 kick is one ringing sine near 50 Hz. For the first 6 ms or so its pitch is more than an octave higher, too brief to hear as a pitch but it gives the punch; then a slower, smaller downward “sigh”. Its length is nothing but how long the sine is allowed to ring.',
    steps: ['One overtone.', 'Pitch swoop: start about 14 semitones up, drop to about 1 semitone up within 6 ms, then ease to the note over a tenth of a second.', 'Loudness: instant on, half a second of fade (longer for a boomy kick).', 'A 2 ms click of noise.', 'Play it around G1 (49 Hz).'],
    make: () => ({
      gain: 0.55,
      partials: [partial(1, 1)],
      amp: env([[0, 1], [0.55, 0, 0.6]], -1, 0.08),
      pitch: { env: env([[0, 14], [0.006, 1.2, 0.3], [0.12, 0, 0.4]], -1, 0.1), glide: 0 },
      noise: { level: 0.3, color: 'white', filter: { type: 'lowpass', cutoff: 4000, q: 0.7 }, env: env([[0, 1], [0.002, 0]], -1, 0.005) },
      velocity: { amp: 0.6, bright: 0 },
    }),
  });
  add('Drums', 'Kick, acoustic style', {
    play: 29,
    sources: ['sosKick', 'membrane'],
    why: 'A real bass drum is a membrane: its overtones sit at 1.59, 2.14, 2.30 × the lowest, not on multiples, and die within a tenth of a second. The pitch sags only a couple of semitones as the head relaxes. The beater adds a click: a dense burst between 250 Hz and 1 kHz lasting a few milliseconds.',
    steps: ['Overtones at 1, 1.593, 2.136 and 2.295 ×, the upper three short.', 'Pitch swoop: two semitones down over the note.', 'Noise: a band around 500 Hz for a few milliseconds.', 'Play it around C1 to G1.'],
    make: () => ({
      gain: 0.4,
      partials: [partial(1, 1), partial(1.593, 0.45, { env: fade(0.09) }), partial(2.136, 0.3, { env: fade(0.06) }), partial(2.295, 0.25, { env: fade(0.05) })],
      amp: env([[0, 1], [0.3, 0, 0.6]], -1, 0.06),
      pitch: { env: env([[0, 2], [0.15, 0, 0.4]], -1, 0.1), glide: 0 },
      noise: { level: 0.7, color: 'white', filter: { type: 'bandpass', cutoff: 500, q: 0.7 }, env: env([[0, 1], [0.006, 0.2], [0.03, 0]], -1, 0.01) },
      velocity: { amp: 0.6, bright: 0 },
    }),
  });
  add('Drums', 'Snare', {
    play: 54,
    sources: ['sosSnare'],
    why: 'A snare is two short tones plus noise. The tones are the two drum heads, near 180 and 330 Hz; they die faster than everything else. The noise is the wires rattling against the bottom head, and it is most of what you hear. Hit harder and you get more noise, not more tone.',
    steps: ['Two overtones, at 1 and 1.83 × (180 and 330 Hz when played at F#3), each with a fade under a tenth of a second.', 'Noise: lots, with the lows removed, fading over about 0.2 s.', 'A small, quick pitch drop.', 'Play it at F#3.'],
    make: () => ({
      gain: 0.26,
      partials: [partial(1, 0.9, { env: fade(0.09) }), partial(1.83, 0.6, { env: fade(0.07) })],
      amp: env([[0, 1], [0.3, 0]], -1, 0.05),
      pitch: { env: env([[0, 2], [0.02, 0]], -1, 0.1), glide: 0 },
      noise: { level: 0.9, color: 'white', filter: { type: 'highpass', cutoff: 1800, q: 0.7 }, env: env([[0, 1], [0.2, 0, 0.6]], -1, 0.05) },
      velocity: { amp: 0.7, bright: 0 },
    }),
  });
  add('Drums', 'Hi-hat, six-oscillator style', {
    play: 69,
    sources: ['cymbal808', 'sosCymbal'],
    why: 'A cymbal has hundreds of overtones with no pattern. The TR-808 fakes that with six square waves at unrelated frequencies (205.3, 304.4, 369.6, 522.7, 540 and 800 Hz), then filters away everything low so only the clashing upper overtones are left. This sound does it with sines: the odd overtones of those six frequencies between about 3 and 14 kHz.',
    steps: ['Sixty overtones: for each of the six frequencies, its odd multiples that land in the top of the range.', 'Filter: Keep highs, around 6 kHz.', 'Loudness: instant on, 60 ms of fade for a closed hat. Lengthen the fade to half a second and it is open.', 'Play it at A4; other notes shift the whole cluster.'],
    make: () => {
      const base = [205.3, 304.4, 369.6, 522.7, 540, 800];
      const parts = [];
      for (const f of base) {
        for (let n = 1; parts.length < 64 && n < 80; n += 2) {
          const hz = f * n;
          if (hz < 3000 || hz > 14500) continue;
          parts.push(partial(hz / 440, Math.min(1, 9 / n)));
        }
      }
      parts.sort((a, b) => a.ratio - b.ratio);
      return {
        gain: 0.045,
        partials: parts.slice(0, 64),
        amp: env([[0, 1], [0.06, 0, 0.6]], -1, 0.03),
        filter: { on: true, type: 'highpass', cutoff: 6000, q: 0.8, env: null, envAmount: 0, keyTrack: 0 },
        noise: { level: 0.25, color: 'white', filter: { type: 'highpass', cutoff: 8000, q: 0.7 }, env: env([[0, 1], [0.04, 0, 0.6]], -1, 0.03) },
        velocity: { amp: 0.7, bright: 0 },
      };
    },
  });
  add('Drums', 'Cowbell', {
    play: 73,
    sources: ['cymbal808', 'sosCowbell'],
    why: 'The drum-machine cowbell is two tones a little under a fifth apart, 540 and 800 Hz, pushed through a band-pass filter. The loudness has two stages: a hard, very short knock, then a quieter tail.',
    steps: ['Overtones at 1 and 1.48 × (540 and 800 Hz at C#5), each with a few odd multiples above it, since the original uses square waves.', 'Filter: Keep a band, around 2.6 kHz.', 'Loudness: full, down to a third within 15 ms, then a 0.3 s tail.', 'Play it at C#5.'],
    make: () => ({
      gain: 0.32,
      partials: [partial(1, 1), partial(1.481, 1), partial(3, 0.33), partial(4.444, 0.33), partial(5, 0.2), partial(7.407, 0.2)],
      amp: env([[0, 1], [0.015, 0.35, 0.4], [0.3, 0, 0.6]], -1, 0.05),
      filter: { on: true, type: 'bandpass', cutoff: 2640, q: 1.2, env: null, envAmount: 0, keyTrack: 0 },
      velocity: { amp: 0.7, bright: 0 },
    }),
  });
  add('Drums', 'Timpani', {
    play: 40,
    sources: ['timpani', 'membrane'],
    why: 'A plain drum head has no clear note. A kettledrum does, because the air trapped in the kettle drags its overtones to nearly 1, 1.5, 2 and 2.5 × (measured: 1, 1.504, 2.00, 2.494). Those are overtones 2, 3, 4 and 5 of a note an octave below that is not there at all; the ear fills it in.',
    steps: ['Overtones at 1, 1.504, 1.742, 2.0, 2.245 and 2.494 ×.', 'A second or two of fade, the higher ones shorter.', 'A low thump of noise for the mallet.', 'Play it between C2 and C3.'],
    make: () => ({
      gain: 0.2,
      partials: [partial(1, 1, { env: fade(2.2) }), partial(1.504, 0.7, { env: fade(1.6) }), partial(1.742, 0.25, { env: fade(0.5) }), partial(2.0, 0.5, { env: fade(1.1) }), partial(2.245, 0.15, { env: fade(0.4) }), partial(2.494, 0.3, { env: fade(0.8) })],
      amp: env([[0, 1], [2.5, 1]], -1, 0.6),
      noise: { level: 0.5, color: 'pink', filter: { type: 'lowpass', cutoff: 700, q: 0.7 }, env: env([[0, 1], [0.03, 0]], -1, 0.03) },
      velocity: { amp: 0.8, bright: 0.3 },
      fx: fx(0.3),
    }),
  });

  // ---- synth staples --------------------------------------------------------
  add('Synth sounds', 'Supersaw', {
    play: 57,
    sources: ['supersaw', 'waves'],
    why: 'The huge chord sound of trance and modern pop: one sawtooth, copied seven times and spread out of tune. The copies beat against each other at dozens of different speeds at once and the ear hears width and size. On the synth that made it famous the outermost copies are nearly two semitones out at maximum; in everyday use people stay within 10 to 25 cents.',
    steps: ['Recipe: Saw.', 'Layers 7. Detune 18 cents. Width high.', 'Filter: Keep lows around 6 kHz to take the fizz off.', 'A medium release and some Room.'],
    make: () => ({
      gain: 0.13,
      partials: harmonics(32, (n) => 1 / n),
      amp: env([[0, 0], [0.01, 1]], 1, 0.3),
      unison: { voices: 7, detune: 18, spread: 0.9 },
      filter: { on: true, type: 'lowpass', cutoff: 6000, q: 0.7, env: null, envAmount: 0, keyTrack: 0.3 },
      velocity: { amp: 0.4, bright: 0.2 },
      fx: fx(0.25),
    }),
  });
  add('Synth sounds', 'Warm pad', {
    play: 57,
    sources: ['pad'],
    why: 'A pad is a sound designed not to be noticed starting or stopping. Slow attack (about 0.3 s), slow release (about 0.7 s), dark, and gently detuned so it never sits still.',
    steps: ['Recipe: Saw, then Darker two or three times.', 'Loudness: 0.3 s attack, hold, 0.7 s release.', 'Layers 3, Detune 8.', 'Filter: Keep lows, around 2.5 kHz.', 'Plenty of Room.'],
    make: () => ({
      gain: 0.15,
      partials: harmonics(20, (n) => Math.pow(n, -1.5)),
      amp: env([[0, 0], [0.3, 1, 0.2]], 1, 0.73),
      unison: { voices: 3, detune: 8, spread: 0.8 },
      filter: { on: true, type: 'lowpass', cutoff: 2500, q: 0.7, env: null, envAmount: 0, keyTrack: 0.3 },
      velocity: { amp: 0.4, bright: 0.2 },
      fx: fx(0.5),
    }),
  });
  add('Synth sounds', 'Filter pluck', {
    play: 57,
    sources: ['waves'],
    why: 'The synthesizer’s way of copying what a plucked string does: start bright, end dull. A bright wave goes through a filter that snaps shut in a quarter of a second.',
    steps: ['Recipe: Saw.', 'Filter: Keep lows, around 300 Hz, with “Sweep it over time” on and a range of +4.5 octaves. The sweep curve drops from top to bottom in 0.25 s.', 'Sharpness up a little for a rounder “pew”.', 'Loudness: no hold, under a second of fade.'],
    make: () => ({
      gain: 0.18,
      partials: harmonics(32, (n) => 1 / n),
      amp: env([[0, 0], [0.002, 1], [0.8, 0, 0.6]], -1, 0.15),
      filter: { on: true, type: 'lowpass', cutoff: 300, q: 2, env: env([[0, 1], [0.25, 0, 0.6]], -1, 0.2), envAmount: 4.5, keyTrack: 0.5 },
      velocity: { amp: 0.6, bright: 0.4 },
      fx: { reverb: 0.15, delay: 0.25, delayTime: 0.3, delayFeedback: 0.35 },
    }),
  });
  add('Synth sounds', 'Synth bass', {
    play: 33,
    sources: ['waves', 'loudness'],
    why: 'Bass needs a strong fundamental (the ear is far less sensitive down there, so low notes need more level) plus enough overtones to be heard on small speakers, which cannot reproduce the fundamental at all. The ear rebuilds the missing note from the overtones.',
    steps: ['Square and saw mixed: odd overtones at 1/n, even ones at half that.', 'Filter: Keep lows around 400 Hz with a short sweep, for a “bow” at the start of each note.', 'No Room, no Layers: low notes turn to mud with either.', 'A little Glide to slide between notes.'],
    make: () => ({
      gain: 0.22,
      partials: harmonics(24, (n) => (n % 2 ? 1 / n : 0.5 / n)),
      amp: env([[0, 0], [0.004, 1], [0.3, 0.8]], 2, 0.08),
      filter: { on: true, type: 'lowpass', cutoff: 400, q: 1.5, env: env([[0, 1], [0.18, 0, 0.5]], -1, 0.1), envAmount: 2.5, keyTrack: 0.3 },
      pitch: { env: null, glide: 0.04 },
      velocity: { amp: 0.5, bright: 0.3 },
    }),
  });
  add('Synth sounds', 'Wow sweep', {
    play: 45,
    sources: ['waves'],
    why: 'A sharp filter peak moving up through a bright wave picks out the overtones one after another. Mouths do the same thing going from “oo” to “ah”, which is why it sounds like a word.',
    steps: ['Recipe: Saw.', 'Filter: Keep lows, around 250 Hz, Sharpness around 6.', '“Sweep it over time”: range +4 octaves, the curve rising over half a second and holding.'],
    make: () => ({
      gain: 0.07,
      partials: harmonics(32, (n) => 1 / n),
      amp: env([[0, 0], [0.01, 1]], 1, 0.2),
      filter: { on: true, type: 'lowpass', cutoff: 250, q: 6, env: env([[0, 0], [0.5, 1, -0.2]], 1, 0.2), envAmount: 4, keyTrack: 0.3 },
      velocity: { amp: 0.4, bright: 0.2 },
      fx: fx(0.2),
    }),
  });

  // ---- noise on its own -------------------------------------------------------
  const silent = [{ ratio: 1, level: 0 }];
  const hold = (attack, release) => env([[0, 0], [attack, 1]], 1, release);
  add('Noise and weather', 'Wind', {
    play: 60,
    sources: ['noiseColors'],
    why: 'Wind has no pitch of its own: it is air hissing past edges, which pick out a band of frequencies, and it comes in gusts. So: noise through a narrow band, with the loudness wandering slowly at random. Because the band follows the key, higher keys give a thinner, more whistling wind.',
    steps: ['No overtones at all (strength 0).', 'Noise: Pink, “Keep a band” around 500 Hz, Sharpness about 4.', 'Follows note: 1, so the keyboard moves the whistle.', 'Unsteady 0.8 at about 0.6 Hz: the gusts.', 'Stereo width up, slow attack and release.'],
    make: () => ({ gain: 0.5, partials: silent, amp: hold(0.6, 1.2), noise: { level: 0.7, color: 'pink', filter: { type: 'bandpass', cutoff: 500, q: 4 }, env: hold(0.8, 1.5), follow: 1, flutter: 0.8, flutterRate: 0.6, width: 0.8 }, fx: fx(0.35) }),
  });
  add('Noise and weather', 'Sea surf', {
    play: 48,
    sources: ['noiseColors'],
    why: 'A breaking wave is broadband noise that swells, brightens as it breaks, then hisses away up the sand. Brown noise gives the weight; a filter that opens over a couple of seconds gives the break.',
    steps: ['Noise: Brown, “Keep lows” around 2.5 kHz.', 'Starts away by −3 octaves, sliding over 2.5 s: dull at first, opening as the wave breaks.', 'Loudness over time: rise for 2.5 s, fall for 3 s.', 'Stereo width full. Hold a key for each wave.'],
    make: () => ({ gain: 0.5, partials: silent, amp: env([[0, 0], [0.3, 1]], 1, 3.5), noise: { level: 0.9, color: 'brown', filter: { type: 'lowpass', cutoff: 2500, q: 0.6 }, env: env([[0, 0.05], [2.5, 1, 0.4], [5.5, 0.15, -0.3]], -1, 3), sweep: -3, sweepTime: 2.5, width: 1, flutter: 0.25, flutterRate: 5 }, fx: fx(0.25) }),
  });
  add('Noise and weather', 'Rain', {
    play: 60,
    sources: ['noiseColors'],
    why: 'Rain is thousands of separate small impacts, not a hiss. Crackle at several hundred clicks a second, with the lows removed, gives the patter; a little steady blue noise underneath would add the distant wash.',
    steps: ['Noise: Crackle, about 600 clicks a second.', '“Keep highs” above 2.5 kHz.', 'Stereo width full, a little Room.', 'Fewer clicks a second: a light shower. More: a downpour.'],
    make: () => ({ gain: 0.5, partials: silent, amp: hold(0.4, 0.8), noise: { level: 0.6, color: 'crackle', rate: 600, filter: { type: 'highpass', cutoff: 2500, q: 0.6 }, env: hold(0.5, 1), width: 1 }, fx: fx(0.3) }),
  });
  add('Noise and weather', 'Record crackle', {
    play: 60,
    sources: ['noiseColors'],
    why: 'Dust in a record groove makes isolated ticks, a few a second, over a faint steady hiss. Layer it under another instrument to age it.',
    steps: ['Noise: Crackle, about 12 clicks a second.', '“Keep a band” around 3 kHz, low Sharpness.', 'Stereo width about half.'],
    make: () => ({ gain: 0.5, partials: silent, amp: hold(0.02, 0.1), noise: { level: 0.5, color: 'crackle', rate: 12, filter: { type: 'bandpass', cutoff: 3000, q: 0.5 }, env: hold(0.02, 0.1), width: 0.5 } }),
  });
  add('Noise and weather', 'Game console explosion', {
    play: 48,
    sources: ['nesNoise'],
    why: 'Early consoles had no real noise: a shift register produced a random on-off pattern, clocked at one of a few fixed rates. Slow clocking sounds like a rough rumble, fast like hiss. An explosion is that noise fading, with the tone falling.',
    steps: ['Noise: Stepped, about 900 steps a second.', '“Keep lows”, starting 3 octaves up and sliding down over 0.6 s.', 'Loudness over time: instant, then a 0.8 s fall.', 'Play lower keys for bigger explosions (Follows note 1).'],
    make: () => ({ gain: 0.5, partials: silent, amp: env([[0, 1], [1.2, 1]], -1, 0.1), noise: { level: 0.8, color: 'stepped', rate: 900, filter: { type: 'lowpass', cutoff: 900, q: 0.8 }, env: env([[0, 1], [0.8, 0, -0.4]], -1, 0.1), sweep: 3, sweepTime: 0.6, follow: 1 } }),
  });
  add('Noise and weather', 'Blown pipe', {
    play: 72,
    sources: ['pulsedNoise', 'sosFlute2'],
    why: 'Blow across a bottle and most of what you hear is breath, but breath with a pitch: the pipe only lets a narrow band through, and the band is the note. A very sharp band that follows the key makes noise you can play tunes on. A weak sine underneath firms up the pitch.',
    steps: ['One sine wave, quiet.', 'Noise: White, “Keep a band”, Sharpness 12, Around 262 Hz (middle C).', 'Follows note: 1. Now every key whistles at its own pitch.', 'Unsteady 0.3 for an uneven breath; Stereo width 0.4.'],
    make: () => ({ gain: 0.25, partials: [{ ratio: 1, level: 0.35 }, { ratio: 2, level: 0.05 }], amp: env([[0, 0], [0.08, 1, 0.3]], 1, 0.2), noise: { level: 1, color: 'white', filter: { type: 'bandpass', cutoff: 261.6, q: 12 }, env: env([[0, 1], [0.12, 0.7]], 1, 0.2), follow: 1, flutter: 0.3, flutterRate: 5, width: 0.4 }, vibrato: { rate: 4.5, depth: 8, delay: 0.3, fade: 0.4 }, fx: fx(0.3) }),
  });

  return R;
}
