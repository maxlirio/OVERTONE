// The sound designer: build an instrument out of sine waves.

import { h, clear, fit, css, knob, button, select, check, fmtNum, menu, ask, confirmBox, toast } from '../dom.js';
import { EnvEditor } from '../envelope-editor.js';
import { env, partial, presets, setPartialCount, applyTilt, applyStretch, applyShape, normalizeLevels, resetRatios, normalizePatch, defaultPatch, MAX_PARTIALS, BODIES, bodyPreset, NOISE_COLORS } from '../../model/sound.js';
import { bodyResponse, MAX_PEAKS } from '../../dsp/body.js';
import { pitchName } from '../../model/song.js';
import { midiToFreq } from '../../dsp/voice.js';
import { getSample, pickZone, zonesOf } from '../../dsp/samples.js';

const BAR_H = 220;
const TUNE_H = 40;
const BODY_H = 130;
const BODY_LO = 60, BODY_HI = 12000, BODY_TOP = 24, BODY_BOTTOM = -12;

export class Designer {
  constructor(app) {
    this.app = app;
    this.sel = 0; // selected overtone
    this.stretch = 0;
    this.envEditors = [];
    this.list = h('div', { class: 'list' });
    this.panels = h('div', { class: 'panels' });
    this.nameInput = h('input', { class: 'name', type: 'text', spellcheck: false, onChange: () => app.renameSound(this.nameInput.value.trim()), onKeydown: (e) => e.key === 'Enter' && this.nameInput.blur() });
    this.usedBy = h('span', { class: 'dim' });
    this.testSel = select(
      [33, 45, 57, 69, 81].map((p) => [p, pitchName(p)]),
      app.testPitch,
      (v) => {
        app.testPitch = +v;
        this.redraw();
      },
      { title: 'The note used by Play and by the frequency read-outs' }
    );
    this.el = h(
      'div',
      { class: 'view sound-view', hidden: true },
      h(
        'div',
        { class: 'library' },
        h(
          'div',
          { class: 'head' },
          button('New', () => app.newSound(), { title: 'Start a new sound from a pure sine wave' }),
          button('Copy', () => app.duplicateSound(), { title: 'Duplicate this sound' }),
          button('Starters', (e) => this.starterMenu(e.currentTarget), { title: 'Add one of the starter sounds again' })
        ),
        h('div', { class: 'head two' }, button('Record…', () => app.recordSound(), { title: 'Record one note with the microphone and rebuild it as a sound you can edit' }), button('From a file…', () => app.importRecording(), { title: 'Rebuild a sound from an audio file of one note: the app measures its overtones and how each one fades' })),
        this.list
      ),
      h(
        'div',
        { class: 'designer' },
        h(
          'div',
          { class: 'designer-head' },
          this.nameInput,
          button('▶ Play', () => app.audition(), { title: 'Play the test note' }),
          this.testSel,
          h('span', { class: 'dim', text: 'or play the piano below, the letter keys, or a MIDI keyboard' }),
          h('span', { class: 'grow' }),
          this.usedBy,
          button('Delete sound', () => app.deleteSound(), { class: 'danger', title: 'Delete this sound (the file goes to the Trash)' }),
          button('Undo', () => app.undo(), { title: 'Undo', key: '⌘Z' }),
          button('Redo', () => app.redo(), { title: 'Redo', key: '⌘Y' })
        ),
        this.panels
      )
    );
    // drop an audio file anywhere on this screen to rebuild it as a sound
    this.el.addEventListener('dragover', (e) => e.preventDefault());
    this.el.addEventListener('drop', (e) => {
      e.preventDefault();
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) app.importRecording(f);
    });
    this.raf = 0;
    new ResizeObserver(() => this.redraw()).observe(this.panels);
  }

  get p() {
    return this.app.sound;
  }

  changed(tag, done = true) {
    this.app.soundChanged(tag, done);
    this.redraw();
  }

  starterMenu(anchor) {
    menu(anchor, presets().map((p) => ({ label: p.name, run: () => this.app.addSound(p) })));
  }

  // ---- library ----
  renderLibrary() {
    const app = this.app;
    clear(this.list);
    for (const s of app.library) {
      const used = app.song.tracks.filter((t) => t.soundName === s.name).length;
      this.list.append(
        h('div', { class: 'snd' + (s === app.sound ? ' on' : ''), title: 'Right-click to copy or delete', onClick: () => app.selectSound(s), onContextmenu: (e) => {
          e.preventDefault();
          app.selectSound(s);
          menu(this.list.querySelector('.snd.on'), [{ label: 'Copy', run: () => app.duplicateSound() }, { label: 'Delete…', run: () => app.deleteSound() }]);
        } }, h('span', { text: s.name }), used ? h('span', { class: 'used', text: used === 1 ? 'in song' : `${used} tracks` }) : null)
      );
    }
  }

  refresh() {
    const p = this.p;
    this.renderLibrary();
    if (!p) return;
    this.sel = Math.min(this.sel, p.partials.length - 1);
    this.nameInput.value = p.name;
    this.stretch = 0;
    // rebuilding empties the panels, which would throw the view back to the top
    const top = this.shown === p ? this.panels.scrollTop : 0;
    this.shown = p;
    this.buildPanels();
    this.redraw();
    // the drawings get their height over the next frame or two, so put the view back until they have
    const back = () => this.shown === p && (this.panels.scrollTop = top);
    back();
    requestAnimationFrame(() => {
      this.redraw();
      back();
      requestAnimationFrame(back);
    });
  }

  // ---- panels ----
  card(title, hint, cls, ...kids) {
    return h('div', { class: 'card ' + (cls || '') }, h('h3', {}, title, hint ? h('span', { class: 'hint', text: hint }) : null), ...kids);
  }

  K(obj, key, o) {
    return knob({ value: obj[key], ...o, onInput: (v, done) => {
      obj[key] = v;
      this.changed(o.tag || key, done);
      if (o.after) o.after(v);
    } }).el;
  }

  envEd(getEnv, opts = {}) {
    const ed = new EnvEditor({ ...opts, onChange: (done) => this.changed('env', done) });
    this.envEditors.push({ ed, getEnv });
    return ed;
  }

  buildPanels() {
    const p = this.p;
    this.envEditors = [];
    clear(this.panels);

    // 1. overtones
    this.bars = h('canvas', { style: { cursor: 'crosshair' } });
    this.hover = h('span', { class: 'dim', text: 'Drag across the bars to set how strong each sine wave is. Drag in the strip underneath to tune one off its neat multiple.' });
    const count = knob({ label: 'How many', min: 1, max: MAX_PARTIALS, step: 1, value: p.partials.length, fmt: (v) => String(v), onInput: (v, done) => {
      setPartialCount(p, v);
      this.sel = Math.min(this.sel, v - 1);
      this.changed('count', done);
      if (done) this.buildSelected();
    } });
    const stretch = knob({ label: 'Stretch', min: 0, max: 0.02, step: 0.0002, value: 0, def: 0, fmt: (v) => (v * 1000).toFixed(1), title: 'Pushes every overtone sharp, more the higher it is, like a stiff piano string or a metal bar. Zero puts them back on exact multiples.', onInput: (v, done) => {
      applyStretch(p, v);
      this.changed('stretch', done);
      if (done) this.buildSelected();
    } });
    const recipe = (name, label) => button(label, () => {
      applyShape(p, name, Math.max(p.partials.length, name === 'sine' ? 1 : 16));
      count.set(p.partials.length);
      this.changed('recipe');
      this.buildSelected();
    }, { title: `Set the overtones to the recipe for a ${label.toLowerCase()} wave` });
    const bars = this.bars;
    bars.addEventListener('pointerdown', (e) => this.barDown(e));
    bars.addEventListener('pointermove', (e) => this.barMove(e));
    bars.addEventListener('pointerup', (e) => this.barUp(e));
    bars.addEventListener('pointerleave', () => (this.hover.textContent = ''));
    bars.addEventListener('dblclick', (e) => this.barDbl(e));
    this.panels.append(
      this.card(
        'Overtones',
        'each bar is one sine wave',
        'w8',
        bars,
        this.hover,
        h(
          'div',
          { class: 'row wrap' },
          h('span', { class: 'dim', text: 'Recipes' }),
          recipe('sine', 'Sine'),
          recipe('saw', 'Saw'),
          recipe('square', 'Square'),
          recipe('triangle', 'Triangle'),
          h('span', { class: 'sep' }),
          button('Brighter', () => (applyTilt(p, -3), this.changed('tilt')), { title: 'Lift the high overtones (3 dB per octave)' }),
          button('Darker', () => (applyTilt(p, 3), this.changed('tilt')), { title: 'Lower the high overtones (3 dB per octave)' }),
          button('Odd only', () => (p.partials.forEach((q, i) => i % 2 && (q.level = 0)), this.changed('odd')), { title: 'Silence the even overtones: hollow, like a clarinet' }),
          button('Fill up', () => (normalizeLevels(p), this.changed('norm')), { title: 'Scale the bars so the tallest is full height' }),
          button('Retune', () => (resetRatios(p), stretch.set(0), this.changed('retune'), this.buildSelected()), { title: 'Put every overtone back on its exact multiple' })
        ),
        h(
          'div',
          { style: { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '14px' } },
          count.el,
          stretch.el,
          this.K(p, 'damping', { label: 'High fade', min: 0, max: 8, step: 0.05, def: 0, title: 'Makes higher overtones die away faster than lower ones, as on a plucked string' })
        )
      )
    );

    // 2. picture of the sound
    this.wave = h('canvas', {});
    this.scope = h('canvas', {});
    this.spec = h('canvas', {});
    this.panels.append(
      this.card(
        'Picture',
        '',
        '',
        h('span', { class: 'dim', text: 'Wave shape the overtones add up to' }),
        this.wave,
        h('span', { class: 'dim', text: 'What is playing now' }),
        this.scope,
        h('span', { class: 'dim', text: 'Its frequencies, low to high' }),
        this.spec,
        this.K(p, 'gain', { label: 'Volume', min: 0, max: 1, step: 0.01, def: 0.5 })
      )
    );

    // 2b. the recording layer, on sounds made from a recording
    this.smpCv = null;
    if (p.sample) {
      const top = p.sample, many = zonesOf(top).length > 1;
      const sm = pickZone(top, this.app.testPitch || 57, 0.8), audio = getSample(sm.id);
      const roots = zonesOf(top).map((z) => z.root), keysN = new Set(roots.map((r) => Math.round(r))).size;
      this.smpCv = h('canvas', { class: 'smp-wave' });
      const secs = sm.seconds || 1;
      const sec = (v) => v.toFixed(2) + ' s';
      const loopKnobs = sm.loop && !many
        ? [
            this.K(sm, 'loopStart', { label: 'Loop from', min: 0, max: secs, step: 0.005, def: sm.loopStart, fmt: sec, tag: 'sls', title: 'Where the held part starts going round', after: (v) => { if (sm.loopEnd < v + 0.02) sm.loopEnd = Math.min(secs, v + 0.02); this.drawSample(); } }),
            this.K(sm, 'loopEnd', { label: 'Loop to', min: 0, max: secs, step: 0.005, def: sm.loopEnd, fmt: sec, tag: 'sle', title: 'Where it jumps back', after: (v) => { if (sm.loopStart > v - 0.02) sm.loopStart = Math.max(0, v - 0.02); this.drawSample(); } }),
            this.K(sm, 'fade', { label: 'Join blend', min: 0, max: 0.3, step: 0.005, def: 0.05, fmt: sec, tag: 'sfade', title: 'How long the end of the loop melts into its start. Longer hides a bump at the join' }),
          ]
        : [];
      this.panels.append(
        this.card(
          'Recording',
          top.kit
            ? `a drum kit: ${new Set(zonesOf(top).map((z) => z.lo)).size} instruments, each on its own key (${zonesOf(top).length} recordings). In a song it is shown as a grid with their names`
            : many
            ? `${zonesOf(top).length} recordings of ${keysN} notes from ${pitchName(Math.round(Math.min(...roots)))} to ${pitchName(Math.round(Math.max(...roots)))}; each key plays the nearest one`
            : audio ? 'the recording itself, played higher or lower for each key' : 'the recording file is missing, so this layer is silent',
          '',
          this.smpCv,
          top.about ? h('span', { class: 'dim', text: top.about }) : null,
          this.K(top, 'level', { label: 'Recording', min: 0, max: 1, step: 0.01, def: 1, tag: 'slevel', title: 'How loud the recording itself is. A change from zero is heard on the next note' }),
          this.K(p, 'tone', { label: 'Sine waves', min: 0, max: 1, step: 0.01, def: 1, tag: 'tone', title: 'How loud the sine-wave copy is. Turn the recording down and this up to hear only the overtones you can edit' }),
          this.K(top, 'tune', { label: 'Fine tune', min: -100, max: 100, step: 1, def: 0, fmt: (v) => v.toFixed(0) + ' ct', tag: 'stune' }),
          many ? null : this.K(sm, 'start', { label: 'Start at', min: 0, max: Math.max(0.01, secs - 0.02), step: 0.005, def: 0, fmt: sec, tag: 'sstart', title: 'Skip the beginning of the recording', after: () => this.drawSample() }),
          this.K(top, 'attack', { label: 'Fade in', min: 0, max: 0.5, step: 0.005, def: 0, fmt: sec, tag: 'satk', title: 'Brings the recording in over this long at the start of each note. A little takes the bite off a bow or a hard tongue; none plays the start as it was recorded' }),
          this.K(top, 'release', { label: 'Release', min: 0.01, max: 6, step: 0.01, log: true, def: 0.15, fmt: sec, tag: 'srel', title: 'How long it takes to die away after the key is let go' }),
          many ? null : check('Hold: go round a part of the recording while the key is down', sm.loop, (v) => {
            sm.loop = v;
            if (v && !(sm.loopEnd > sm.loopStart + 0.02)) {
              sm.loopStart = secs * 0.3;
              sm.loopEnd = secs * 0.9;
            }
            this.changed('sloop');
            this.refresh();
          }),
          ...loopKnobs
        )
      );
    }

    // 3. the selected overtone
    this.selCard = this.card('Selected overtone', '', '');
    this.panels.append(this.selCard);
    this.buildSelected();

    // 4. loudness over time
    const amp = this.envEd(() => p.amp, { height: 130 });
    this.panels.append(this.card('Loudness shape', 'attack, hold, fade', '', amp.el));

    // 5. noise
    const nz = p.noise;
    const nEnv = this.envEd(() => nz.env, { height: 90 });
    const timed = nz.color === 'crackle' || nz.color === 'stepped';
    const two = (...kids) => h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 18px' } }, ...kids);
    const sub = (t) => h('div', { class: 'dim', style: { marginTop: '6px', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.06em' }, text: t });
    this.panels.append(
      this.card(
        'Noise',
        'breath, scrape, snap, wind, crackle',
        'w8',
        two(
          this.K(nz, 'level', { label: 'Amount', min: 0, max: 1, step: 0.01, def: 0, tag: 'nlevel' }),
          h(
            'div',
            { class: 'row' },
            h('span', { class: 'dim', text: 'Kind' }),
            select(NOISE_COLORS, nz.color, (v) => {
              nz.color = v;
              this.changed('ncolor');
              this.refresh();
            }, { title: 'White has equal energy everywhere. Pink and brown lean low; blue and violet lean high. Crackle is separate clicks. Stepped is noise held in steps, as old game consoles made it.' }),
            timed ? this.K(nz, 'rate', { label: 'Per second', narrow: true, min: nz.color === 'crackle' ? 0.5 : 50, max: nz.color === 'crackle' ? 2000 : 20000, log: true, def: 40, fmt: (v) => (v < 10 ? v.toFixed(1) : String(Math.round(v))), tag: 'nrate', title: nz.color === 'crackle' ? 'Few: a record crackling or a fire. Hundreds: rain.' : 'Low: a rough digital growl. High: closer to plain hiss.' }) : null
          )
        ),
        sub('Which frequencies'),
        two(
          h('div', { class: 'row' }, h('span', { class: 'dim', text: 'Filter' }), select([['lowpass', 'Keep lows'], ['highpass', 'Keep highs'], ['bandpass', 'Keep a band']], nz.filter.type, (v) => ((nz.filter.type = v), this.changed('nftype')))),
          this.K(nz.filter, 'cutoff', { label: 'Around', min: 40, max: 16000, log: true, def: 8000, fmt: hz, tag: 'ncut' }),
          this.K(nz.filter, 'q', { label: 'Sharpness', min: 0.3, max: 12, log: true, def: 0.7, tag: 'nq', title: 'High with “Keep a band”: the hiss narrows into a whistle' }),
          this.K(nz, 'follow', { label: 'Follows note', min: 0, max: 1, step: 0.01, def: 0, tag: 'nfollow', title: 'At 1 the filter moves with the key you play, so the noise has a pitch: the breath of a flute, wind in a pipe. “Around” is then where it sits for middle C.' }),
          this.K(nz, 'sweep', { label: 'Starts away by', min: -6, max: 6, step: 0.1, def: 0, fmt: (v) => (v > 0 ? '+' : '') + v.toFixed(1) + ' oct', tag: 'nsweep', title: 'The filter starts this many octaves above (+) or below (−) “Around” and slides to it. Plus: a cymbal or snare going dull. Minus: a rising whoosh.' }),
          this.K(nz, 'sweepTime', { label: 'Slide takes', min: 0.005, max: 10, log: true, def: 0.3, fmt: (v) => fmtNum(v) + ' s', tag: 'nsweept' })
        ),
        sub('How it moves'),
        two(
          this.K(nz, 'pulse', { label: 'Buzz with note', min: 0, max: 1, step: 0.01, def: 0, tag: 'npulse', title: 'Chops the noise once per cycle of the note, so it fuses with the tone. A bow and a breathy voice do this: their noise comes in bursts in time with the vibration.' }),
          this.K(nz, 'width', { label: 'Stereo width', min: 0, max: 1, step: 0.01, def: 0, tag: 'nwidth', title: 'Different noise in each ear: wide and airy instead of dead centre' }),
          this.K(nz, 'flutter', { label: 'Unsteady', min: 0, max: 1, step: 0.01, def: 0, tag: 'nflut', title: 'The loudness of the noise wanders at random: gusts of wind, an uneven breath' }),
          this.K(nz, 'flutterRate', { label: 'Its speed', min: 0.05, max: 40, log: true, def: 3, fmt: (v) => v.toFixed(v < 1 ? 2 : 1) + ' Hz', tag: 'nflutr' })
        ),
        sub('Loudness over time'),
        nEnv.el
      )
    );

    // 6. pitch
    const vb = p.vibrato;
    const pitchCard = this.card(
      'Pitch',
      'wobble, slide, swoop',
      '',
      this.K(vb, 'depth', { label: 'Vibrato', min: 0, max: 100, step: 1, def: 0, fmt: (v) => v.toFixed(0) + ' ct', tag: 'vdepth', title: 'How far the pitch wobbles, in hundredths of a semitone' }),
      this.K(vb, 'rate', { label: 'Vibrato speed', min: 0.5, max: 12, step: 0.1, def: 5, fmt: (v) => v.toFixed(1) + ' Hz', tag: 'vrate' }),
      this.K(vb, 'delay', { label: 'Starts after', min: 0, max: 2, step: 0.01, def: 0.2, fmt: (v) => fmtNum(v) + ' s', tag: 'vdelay' }),
      this.K(vb, 'fade', { label: 'Fades in', min: 0, max: 2, step: 0.01, def: 0.3, fmt: (v) => fmtNum(v) + ' s', tag: 'vfade' }),
      this.K(p.pitch, 'glide', { label: 'Glide', min: 0, max: 1, step: 0.005, def: 0, fmt: (v) => fmtNum(v) + ' s', title: 'Slide from the previous note to the new one' }),
      check('Pitch swoop (semitones over time)', !!p.pitch.env, (on) => {
        p.pitch.env = on ? env([[0, 12], [0.1, 0, -0.5]], -1, 0.1) : null;
        this.changed('pitchenv');
        this.refresh();
      })
    );
    if (p.pitch.env) pitchCard.append(this.envEd(() => p.pitch.env, { height: 100, lo: -24, hi: 24, unit: ' st', hold: false }).el);
    this.panels.append(pitchCard);

    // 7. filter
    const fl = p.filter;
    const filterCard = this.card(
      'Filter',
      'carve the tone',
      '',
      h(
        'div',
        { class: 'row' },
        check('On', fl.on, (on) => ((fl.on = on), this.changed('fon'))),
        select([['lowpass', 'Keep lows'], ['highpass', 'Keep highs'], ['bandpass', 'Keep a band']], fl.type, (v) => ((fl.type = v), this.changed('ftype')))
      ),
      this.K(fl, 'cutoff', { label: 'Around', min: 40, max: 16000, log: true, def: 4000, fmt: hz, tag: 'fcut' }),
      this.K(fl, 'q', { label: 'Sharpness', min: 0.3, max: 20, log: true, def: 0.7, tag: 'fq', title: 'High values ring at the filter frequency' }),
      this.K(fl, 'keyTrack', { label: 'Follow pitch', min: 0, max: 1, step: 0.01, def: 0, title: 'Moves the filter up with higher notes so they do not go dull' }),
      check('Sweep it over time', !!fl.env, (on) => {
        fl.env = on ? env([[0, 1], [0.3, 0, -0.4]], -1, 0.2) : null;
        if (on && !fl.envAmount) fl.envAmount = 3;
        this.changed('fenv');
        this.refresh();
      })
    );
    if (fl.env) filterCard.append(this.K(fl, 'envAmount', { label: 'Sweep range', min: -6, max: 6, step: 0.1, def: 3, fmt: (v) => v.toFixed(1) + ' oct', tag: 'famt' }), this.envEd(() => fl.env, { height: 90 }).el);
    this.panels.append(filterCard);

    // 8. movement and thickness
    const tm = p.tremolo, un = p.unison;
    this.panels.append(
      this.card(
        'Movement and thickness',
        '',
        '',
        this.K(tm, 'depth', { label: 'Tremolo', min: 0, max: 1, step: 0.01, def: 0, tag: 'tdepth', title: 'Loudness wobble' }),
        this.K(tm, 'rate', { label: 'Tremolo speed', min: 0.5, max: 16, step: 0.1, def: 4, fmt: (v) => v.toFixed(1) + ' Hz', tag: 'trate' }),
        this.K(un, 'voices', { label: 'Layers', min: 1, max: 7, step: 1, def: 1, fmt: (v) => String(v), tag: 'uvoices', title: 'Copies of the whole sound, slightly out of tune with each other: one instrument becomes a section' }),
        this.K(un, 'detune', { label: 'Detune', min: 0, max: 50, step: 0.5, def: 10, fmt: (v) => v.toFixed(1) + ' ct', tag: 'udet' }),
        this.K(un, 'spread', { label: 'Width', min: 0, max: 1, step: 0.01, def: 0.5, tag: 'uspread' })
      )
    );

    // 9. touch and space
    const ve = p.velocity, fx = p.fx;
    this.panels.append(
      this.card(
        'Touch and space',
        '',
        '',
        this.K(ve, 'amp', { label: 'Soft is quieter', min: 0, max: 1, step: 0.01, def: 0.7, tag: 'vamp', title: 'How much a softly played note drops in volume' }),
        this.K(ve, 'bright', { label: 'Soft is duller', min: 0, max: 1, step: 0.01, def: 0.3, tag: 'vbright', title: 'How much a softly played note loses its high overtones' }),
        this.K(fx, 'reverb', { label: 'Room', min: 0, max: 1, step: 0.01, def: 0, tag: 'rev' }),
        this.K(fx, 'delay', { label: 'Echo', min: 0, max: 1, step: 0.01, def: 0, tag: 'dly' }),
        this.K(fx, 'delayTime', { label: 'Echo time', min: 0.03, max: 1.5, step: 0.005, def: 0.3, fmt: (v) => fmtNum(v) + ' s', tag: 'dtime' }),
        this.K(fx, 'delayFeedback', { label: 'Echo repeats', min: 0, max: 0.9, step: 0.01, def: 0.35, tag: 'dfb' })
      )
    );

    // 10. body
    const bd = p.body;
    this.bsel = Math.min(this.bsel || 0, Math.max(0, bd.peaks.length - 1));
    this.bodyCv = h('canvas', { style: { cursor: 'crosshair' } });
    this.bodyHover = h('span', { class: 'dim', text: 'Drag a dot: left-right is the frequency, up-down is how much it is boosted. Double-click to add or remove one.' });
    const cv = this.bodyCv;
    cv.addEventListener('pointerdown', (e) => this.bodyDown(e));
    cv.addEventListener('pointermove', (e) => this.bodyMove(e));
    cv.addEventListener('pointerup', () => this.bodyUp());
    cv.addEventListener('dblclick', (e) => this.bodyDbl(e));
    this.bodySharp = knob({ label: 'Sharpness', min: 0.5, max: 16, log: true, value: bd.peaks[this.bsel] ? bd.peaks[this.bsel].q : 4, def: 4, title: 'How narrow the selected peak is. Narrow peaks ring like a tuned box; wide ones just tilt the tone.', onInput: (v, done) => {
      const k = bd.peaks[this.bsel];
      if (!k) return;
      k.q = v;
      this.changed('bodyq', done);
    } });
    this.panels.append(
      this.card(
        'Body',
        'fixed resonances: a wooden box, a mouth',
        'w8',
        h(
          'div',
          { class: 'row wrap' },
          check('On', bd.on, (on) => ((bd.on = on), this.changed('bodyon'))),
          select([['', bd.peaks.length ? 'Your own shape' : 'Choose a body…'], ...Object.keys(BODIES)], Object.keys(BODIES).find((n) => JSON.stringify(bodyPreset(n)) === JSON.stringify(bd.peaks)) || '', (name) => {
            if (!name) return;
            bd.peaks = bodyPreset(name);
            bd.on = true;
            this.bsel = 0;
            this.changed('bodyset');
            this.refresh();
          }, { title: 'Resonances of real instruments and voices' }),
          button('Clear', () => {
            bd.peaks = [];
            this.changed('bodyclear');
            this.refresh();
          }, { title: 'Remove every peak' })
        ),
        cv,
        this.bodyHover,
        h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' } }, this.K(bd, 'amount', { label: 'Amount', min: 0, max: 1, step: 0.01, def: 1, tag: 'bodyamt', title: 'Scales every peak together: 0 is no body, 1 is the peaks as drawn' }), this.bodySharp.el)
      )
    );

    for (const { ed, getEnv } of this.envEditors) ed.set(getEnv());
  }

  // ---- body ----
  bodyXY(k) {
    const w = this.bodyCv.clientWidth;
    const amount = Math.max(0.05, this.p.body.amount);
    return { x: (Math.log(k.freq / BODY_LO) / Math.log(BODY_HI / BODY_LO)) * w, y: ((BODY_TOP - k.gain * amount) / (BODY_TOP - BODY_BOTTOM)) * BODY_H };
  }

  bodyAt(e) {
    const r = this.bodyCv.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const amount = Math.max(0.05, this.p.body.amount);
    const freq = BODY_LO * Math.pow(BODY_HI / BODY_LO, Math.max(0, Math.min(1, x / r.width)));
    const gain = Math.max(-24, Math.min(24, (BODY_TOP - (y / BODY_H) * (BODY_TOP - BODY_BOTTOM)) / amount));
    let hit = -1, best = 12;
    this.p.body.peaks.forEach((k, i) => {
      const q = this.bodyXY(k);
      const d = Math.hypot(q.x - x, q.y - y);
      if (d < best) {
        best = d;
        hit = i;
      }
    });
    return { freq, gain, hit };
  }

  bodyDown(e) {
    const a = this.bodyAt(e);
    if (a.hit < 0) return;
    try {
      this.bodyCv.setPointerCapture(e.pointerId);
    } catch {}
    this.bsel = a.hit;
    this.bodyDrag = true;
    this.bodySharp.set(this.p.body.peaks[a.hit].q);
    this.redraw();
  }

  bodyMove(e) {
    const a = this.bodyAt(e);
    const k = this.p.body.peaks[this.bodyDrag ? this.bsel : a.hit];
    if (this.bodyDrag && k) {
      k.freq = Math.round(a.freq);
      k.gain = Math.round(a.gain * 2) / 2;
      this.changed('bodydrag', false);
    }
    this.bodyHover.textContent = k ? `Peak at ${hz(k.freq)}: ${k.gain > 0 ? '+' : ''}${fmtNum(k.gain, 1)} dB, sharpness ${fmtNum(k.q, 1)}` : `${hz(a.freq)}: the body changes this by ${fmtNum(bodyResponse(this.p.body, a.freq), 1)} dB`;
  }

  bodyUp() {
    if (!this.bodyDrag) return;
    this.bodyDrag = false;
    this.changed('bodydrag-end', true);
  }

  bodyDbl(e) {
    const a = this.bodyAt(e);
    const bd = this.p.body;
    if (a.hit >= 0) {
      bd.peaks.splice(a.hit, 1);
      this.bsel = Math.max(0, Math.min(this.bsel, bd.peaks.length - 1));
    } else {
      if (bd.peaks.length >= MAX_PEAKS) return toast(`A body has at most ${MAX_PEAKS} peaks`);
      bd.peaks.push({ freq: Math.round(a.freq), gain: Math.max(3, Math.round(a.gain)), q: 4 });
      this.bsel = bd.peaks.length - 1;
      bd.on = true;
    }
    this.changed('bodypeak');
    this.refresh();
  }

  drawBody() {
    const bd = this.p.body;
    const { ctx, w } = fit(this.bodyCv, BODY_H);
    const acc = css('--accent'), line = css('--line'), dim = css('--faint');
    const X = (f) => (Math.log(f / BODY_LO) / Math.log(BODY_HI / BODY_LO)) * w;
    const Y = (d) => ((BODY_TOP - d) / (BODY_TOP - BODY_BOTTOM)) * BODY_H;
    ctx.clearRect(0, 0, w, BODY_H);
    ctx.font = '10px -apple-system, sans-serif';
    ctx.strokeStyle = line;
    ctx.fillStyle = dim;
    ctx.lineWidth = 1;
    for (const f of [100, 200, 500, 1000, 2000, 5000, 10000]) {
      const x = Math.round(X(f)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, BODY_H);
      ctx.stroke();
      ctx.fillText(f >= 1000 ? f / 1000 + 'k' : String(f), x + 3, BODY_H - 3);
    }
    for (const d of [0, 12]) {
      const y = Math.round(Y(d)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      ctx.fillText(d ? '+12 dB' : 'no change', 3, d ? y - 3 : y + 12);
    }
    ctx.strokeStyle = bd.on ? acc : dim;
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    for (let x = 0; x <= w; x += 2) {
      const y = Y(bodyResponse(bd, BODY_LO * Math.pow(BODY_HI / BODY_LO, x / w)));
      if (x) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.stroke();
    bd.peaks.forEach((k, i) => {
      const q = this.bodyXY(k);
      ctx.fillStyle = i === this.bsel ? '#fff' : bd.on ? acc : dim;
      ctx.beginPath();
      ctx.arc(q.x, q.y, i === this.bsel ? 5.5 : 4.5, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  buildSelected() {
    const p = this.p, i = this.sel, q = p.partials[i];
    const card = this.selCard;
    this.envEditors = this.envEditors.filter((e) => !e.partial);
    while (card.children.length > 1) card.lastChild.remove();
    if (!q) return;
    card.firstChild.textContent = `Overtone ${i + 1}`;
    const ratio = h('input', { type: 'number', step: 0.01, min: 0.01, max: 200, value: +q.ratio.toFixed(4), onChange: () => {
      q.ratio = Math.max(0.01, Math.min(200, +ratio.value || i + 1));
      this.changed('ratio');
    }, onKeydown: (e) => e.key === 'Enter' && ratio.blur() });
    card.append(
      h('div', { class: 'row' }, h('span', { class: 'dim', text: 'Frequency' }), ratio, h('span', { class: 'dim', text: '× the note' }), button('Snap', () => {
        q.ratio = i + 1;
        this.changed('ratio');
        this.buildSelected();
      }, { title: 'Back to the exact multiple' })),
      this.K(q, 'level', { label: 'Strength', min: 0, max: 1, step: 0.005, def: 0, tag: 'plevel' }),
      this.K(q, 'pan', { label: 'Left-right', min: -1, max: 1, step: 0.02, def: 0, tag: 'ppan' }),
      this.K(q, 'phase', { label: 'Starting point', min: 0, max: 1, step: 0.01, def: 0, tag: 'pphase', title: 'Where in its cycle this sine wave starts. Changes the wave shape, hardly the sound.' }),
      check('Its own fade over time', !!q.env, (on) => {
        q.env = on ? env([[0, 1], [1, 0, -0.5]], -1, 0.2) : null;
        this.changed('penv');
        this.buildSelected();
      })
    );
    if (q.env) {
      const ed = new EnvEditor({ height: 100, onChange: (done) => this.changed('penv', done) });
      this.envEditors.push({ ed, getEnv: () => q.env, partial: true });
      card.append(ed.el);
      ed.set(q.env);
    }
  }

  // ---- overtone bars ----
  slot(e) {
    const r = this.bars.getBoundingClientRect();
    const n = this.p.partials.length;
    const x = e.clientX - r.left, y = e.clientY - r.top;
    return { i: Math.max(0, Math.min(n - 1, Math.floor((x / r.width) * n))), y, tune: y > BAR_H - TUNE_H };
  }

  barDown(e) {
    const s = this.slot(e);
    this.bars.setPointerCapture(e.pointerId);
    this.dragMode = s.tune ? 'tune' : 'level';
    this.dragY = s.y;
    this.dragI = s.i;
    this.dragRatio = this.p.partials[s.i].ratio;
    const was = this.sel;
    this.sel = s.i;
    if (!s.tune) this.paint(s);
    if (was !== s.i) this.buildSelected();
    this.redraw();
  }

  paint(s) {
    const level = Math.max(0, Math.min(1, 1 - (s.y - 8) / (BAR_H - TUNE_H - 16)));
    this.p.partials[s.i].level = level < 0.012 ? 0 : level;
    this.changed('bars', false);
  }

  barMove(e) {
    const s = this.slot(e);
    const q = this.p.partials[s.i];
    const f = midiToFreq(this.app.testPitch) * q.ratio;
    this.hover.textContent = `Overtone ${s.i + 1}: ${fmtNum(q.ratio, 3)}× the note = ${f.toFixed(1)} Hz at ${pitchName(this.app.testPitch)}, strength ${fmtNum(q.level)}${q.env ? ', own fade' : ''}`;
    if (!this.dragMode) return;
    if (this.dragMode === 'level') this.paint(s);
    else {
      const r = this.dragRatio * Math.pow(2, ((this.dragY - s.y) * 4) / 1200); // 4 cents per pixel
      this.p.partials[this.dragI].ratio = Math.max(0.01, r);
      this.changed('tune', false);
    }
  }

  barUp() {
    if (!this.dragMode) return;
    this.dragMode = null;
    this.changed('bars-end', true);
    this.buildSelected();
  }

  barDbl(e) {
    const s = this.slot(e);
    if (!s.tune) return;
    this.p.partials[s.i].ratio = s.i + 1;
    this.changed('ratio');
    this.buildSelected();
  }

  // ---- drawing ----
  redraw() {
    if (this.el.hidden || !this.p || !this.bars || !this.bars.clientWidth) return;
    this.drawBars();
    this.drawWave();
    if (this.bodyCv) this.drawBody();
    if (this.smpCv) this.drawSample();
    for (const { ed } of this.envEditors) ed.draw();
    this.usedBy.textContent = '';
  }

  // the recording, with the part it goes round while a key is held
  drawSample() {
    const cv = this.smpCv, sm = pickZone(this.p.sample, this.app.testPitch || 57, 0.8);
    if (!cv || !sm || !cv.clientWidth) return;
    const { ctx: g, w, h: hh } = fit(cv, 70);
    g.clearRect(0, 0, w, hh);
    const audio = getSample(sm.id);
    if (!audio) return;
    const d = audio.data, per = d.length / w, sc = audio.scale || 1;
    g.fillStyle = css('--accent');
    for (let x = 0; x < w; x++) {
      let lo = 0, hi = 0;
      const a = Math.floor(x * per), b = Math.min(d.length, Math.floor((x + 1) * per) + 1);
      for (let i = a; i < b; i += Math.max(1, (b - a) >> 6)) {
        if (d[i] < lo) lo = d[i];
        if (d[i] > hi) hi = d[i];
      }
      g.fillRect(x, hh / 2 - hi * sc * (hh / 2 - 2), 1, Math.max(1, (hi - lo) * sc * (hh / 2 - 2)));
    }
    const X = (t) => (t / (d.length / (audio.ch === 2 ? 2 : 1) / audio.sr)) * w;
    g.fillStyle = 'rgba(0,0,0,0.5)';
    g.fillRect(0, 0, X(sm.start || 0), hh);
    if (sm.loop) {
      g.fillStyle = 'rgba(255,255,255,0.12)';
      g.fillRect(X(sm.loopStart), 0, X(sm.loopEnd) - X(sm.loopStart), hh);
      g.fillStyle = css('--text') || '#fff';
      g.fillRect(X(sm.loopStart), 0, 1, hh);
      g.fillRect(X(sm.loopEnd) - 1, 0, 1, hh);
    }
  }

  drawBars() {
    const p = this.p;
    const { ctx, w } = fit(this.bars, BAR_H);
    const n = p.partials.length;
    const sw = w / n;
    const top = 8, base = BAR_H - TUNE_H - 8;
    const acc = css('--accent'), teal = css('--teal'), line = css('--line'), dim = css('--faint');
    ctx.clearRect(0, 0, w, BAR_H);
    ctx.strokeStyle = line;
    ctx.lineWidth = 1;
    for (const v of [0.25, 0.5, 0.75, 1]) {
      const y = Math.round(base - v * (base - top)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.font = '10px -apple-system, sans-serif';
    ctx.textAlign = 'center';
    const nyq = 24000 / midiToFreq(this.app.testPitch);
    p.partials.forEach((q, i) => {
      const x = i * sw;
      const gap = sw > 6 ? 2 : 0.5;
      if (i === this.sel) {
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.fillRect(x, 0, sw, BAR_H);
      }
      const hgt = q.level * (base - top);
      ctx.fillStyle = q.ratio > nyq ? line : i === this.sel ? '#ffd089' : acc;
      ctx.fillRect(x + gap / 2, base - hgt, sw - gap, Math.max(hgt, q.level > 0 ? 1.5 : 0));
      if (q.env) {
        // a dot under the bar: this overtone has its own fade
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(x + sw / 2, base + 5, Math.min(2.5, sw / 3), 0, Math.PI * 2);
        ctx.fill();
      }
      // tuning strip: how far this overtone is from its neat multiple
      const cents = 1200 * Math.log2(q.ratio / (i + 1));
      const cy = BAR_H - TUNE_H + 16;
      const off = Math.max(-7, Math.min(7, -cents / 8));
      ctx.fillStyle = Math.abs(cents) < 0.5 ? dim : teal;
      ctx.fillRect(x + gap / 2, cy + off - 1.5, sw - gap, 3);
      if (sw >= 26) {
        ctx.fillStyle = dim;
        ctx.fillText(Math.abs(cents) < 0.5 ? String(i + 1) : fmtNum(q.ratio, 2), x + sw / 2, BAR_H - 2);
      } else if ((i + 1) % 8 === 0 || i === 0) {
        ctx.fillStyle = dim;
        ctx.fillText(String(i + 1), x + sw / 2, BAR_H - 2);
      }
    });
    ctx.strokeStyle = line;
    ctx.beginPath();
    ctx.moveTo(0, BAR_H - TUNE_H + 16.5);
    ctx.lineTo(w, BAR_H - TUNE_H + 16.5);
    ctx.stroke();
  }

  drawWave() {
    const p = this.p;
    const { ctx, w, h: hh } = fit(this.wave, 84);
    ctx.clearRect(0, 0, w, hh);
    const N = Math.round(w);
    const ys = new Float32Array(N);
    let peak = 1e-6;
    for (let x = 0; x < N; x++) {
      const t = (x / N) * 2; // two cycles of the fundamental
      let y = 0;
      for (const q of p.partials) if (q.level > 0) y += q.level * Math.sin(2 * Math.PI * (q.ratio * t + q.phase));
      ys[x] = y;
      if (Math.abs(y) > peak) peak = Math.abs(y);
    }
    ctx.strokeStyle = css('--line');
    ctx.beginPath();
    ctx.moveTo(0, hh / 2 + 0.5);
    ctx.lineTo(w, hh / 2 + 0.5);
    ctx.stroke();
    ctx.strokeStyle = css('--accent');
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = 0; x < N; x++) {
      const y = hh / 2 - (ys[x] / peak) * (hh / 2 - 6);
      if (x) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.stroke();
  }

  // Live scope and spectrum, driven by the app's animation frame.
  drawLive(analyser) {
    if (this.el.hidden || !this.scope || !this.scope.clientWidth) return;
    const teal = css('--teal'), line = css('--line');
    {
      const { ctx, w, h: hh } = fit(this.scope, 64);
      ctx.clearRect(0, 0, w, hh);
      ctx.strokeStyle = line;
      ctx.beginPath();
      ctx.moveTo(0, hh / 2 + 0.5);
      ctx.lineTo(w, hh / 2 + 0.5);
      ctx.stroke();
      if (analyser) {
        const buf = (this.tbuf = this.tbuf || new Float32Array(analyser.fftSize));
        analyser.getFloatTimeDomainData(buf);
        // start at a rising zero crossing so the picture stands still
        let s = 0;
        for (let i = 1; i < buf.length / 2; i++) if (buf[i - 1] < 0 && buf[i] >= 0) {
          s = i;
          break;
        }
        const span = 1600;
        let peak = 0.05;
        for (let i = s; i < s + span; i++) peak = Math.max(peak, Math.abs(buf[i]));
        ctx.strokeStyle = teal;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let x = 0; x < w; x++) {
          const v = buf[s + Math.floor((x / w) * span)] / peak;
          const y = hh / 2 - v * (hh / 2 - 4);
          if (x) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        ctx.stroke();
      }
    }
    {
      const { ctx, w, h: hh } = fit(this.spec, 64);
      ctx.clearRect(0, 0, w, hh);
      if (analyser) {
        const buf = (this.fbuf = this.fbuf || new Float32Array(analyser.frequencyBinCount));
        analyser.getFloatFrequencyData(buf);
        const binHz = analyser.context.sampleRate / analyser.fftSize;
        ctx.fillStyle = teal;
        for (let x = 0; x < w; x++) {
          const f0 = 30 * Math.pow(20000 / 30, x / w), f1 = 30 * Math.pow(20000 / 30, (x + 1) / w);
          let m = -200;
          for (let b = Math.floor(f0 / binHz); b <= Math.ceil(f1 / binHz) && b < buf.length; b++) m = Math.max(m, buf[b]);
          const v = Math.max(0, Math.min(1, (m + 100) / 90));
          ctx.fillRect(x, hh - v * hh, 1, v * hh);
        }
      }
      ctx.fillStyle = css('--faint');
      ctx.font = '10px -apple-system, sans-serif';
      for (const f of [100, 1000, 10000]) ctx.fillText(f >= 1000 ? f / 1000 + 'k' : String(f), (Math.log(f / 30) / Math.log(20000 / 30)) * w + 2, 10);
    }
  }
}

function hz(v) {
  return v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 1 : 2) + ' kHz' : v.toFixed(0) + ' Hz';
}

export { defaultPatch, normalizePatch, partial };
