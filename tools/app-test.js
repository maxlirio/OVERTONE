// Runs INSIDE the app (see tools/app-test.sh). Drives the real screens with
// real key and pointer events and reports what happened.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const app = window.app;
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) });
const CODES = { Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight', '-': 'Minus', '=': 'Equal', ',': 'Comma', '.': 'Period', '/': 'Slash', '[': 'BracketLeft', ']': 'BracketRight', '`': 'Backquote', ';': 'Semicolon' };
function press(combo) {
  const parts = combo.split('+');
  const k = parts.pop();
  const code = CODES[k] || (/^[A-Z]$/.test(k) ? 'Key' + k : /^[0-9]$/.test(k) ? 'Digit' + k : k);
  const init = { key: /^[A-Z]$/.test(k) ? k.toLowerCase() : k === 'Space' ? ' ' : CODES[k] && k.length > 1 ? CODES[k] : k, code, bubbles: true, cancelable: true, metaKey: parts.includes('Cmd'), ctrlKey: parts.includes('Ctrl'), altKey: parts.includes('Alt'), shiftKey: parts.includes('Shift') };
  const ev = new KeyboardEvent('keydown', init);
  window.dispatchEvent(ev);
  window.dispatchEvent(new KeyboardEvent('keyup', init));
  return ev.defaultPrevented;
}
const closeDialog = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
const notes = () => app.editor.tr.notes.map((n) => n.pitch + '@' + n.tick + 'x' + n.dur).join(' ');
const errors = [];
addEventListener('error', (e) => errors.push(e.message));
addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));

const phase = window.__phase || 1;
if (phase === 2) {
  // second launch: the song from the first launch must be back
  const t = app.song.tracks;
  check('reopened: the song is the one saved before quitting', app.song.title === 'Test song' && t.length === 2, `${app.song.title}, ${t.length} tracks`);
  check('reopened: notes are intact', t[0].notes.length === 8 && t[0].notes[0].pitch === 60 && t[1].notes.length === 3, `${t[0].notes.length} / ${t[1].notes.length}`);
  check('reopened: the edited sound was saved', app.library.find((s) => s.name === 'Test bell') && Math.abs(app.library.find((s) => s.name === 'Test bell').partials[1].level - 0.33) < 1e-9);
  check('reopened: the track kept its copy of the sound', t[1].soundName === 'Test bell' && Math.abs(t[1].sound.partials[1].level - 0.33) < 1e-9);
  {
    const tn = app.library.find((s) => s.name === 'Test note');
    const lazy = !!(tn && tn.sample) && !app.hasSample(tn.sample.id);
    if (tn) await app.selectSound(tn);
    await wait(600);
    check('reopened: the recording of the rebuilt sound is read from disk when the sound is opened', !!(tn && tn.sample && app.hasSample(tn.sample.id)) && lazy, tn ? JSON.stringify(tn.sample) + ' lazy ' + lazy : 'no Test note');
  }
  check('reopened: tempo, key and loop', app.song.tempos[0].bpm === 150 && app.song.key.tonic === 7 && app.song.loop && app.song.loop.to === 1920);
  return { results, errors };
}

// ---- 1. every shortcut in the table reaches a command ----
app.quiet = true;
let unhandled = [], threw = [];
for (const a of app.keys.actions) {
  for (const k of a.keys) {
    if (a.view === 'song' && app.view !== 'song') app.setView('song');
    const before = errors.length;
    let handled = false;
    try {
      handled = press(k);
    } catch (e) {
      threw.push(k + ': ' + e.message);
    }
    await wait(0);
    if (document.querySelector('.scrim')) closeDialog();
    if (app.transport.playing) app.stop();
    if (app.recording) app.finishRecording(false);
    if (!handled) unhandled.push(k);
    if (errors.length > before) threw.push(k + ': ' + errors[errors.length - 1]);
  }
}
await wait(100);
check('every shortcut is picked up by the app', unhandled.length === 0, unhandled.join(' '));
check('no shortcut throws', threw.length === 0, threw.join(' | '));
check(`${app.keys.actions.reduce((n, a) => n + a.keys.length, 0)} key combinations are bound`, app.keys.map.size > 110, app.keys.map.size);
if (app.playKeys) app.togglePlayKeys();
if (!app.write) app.toggleWrite();
app.transport.loopOn = false;
app.transport.metronome = 'countin';

// ---- 2. a clean song typed with the keys ----
await app.newSong();
await app.renameSong; // (dialog-driven; set the name directly below)
app.editor.setNumMode('compose');
app.editor.mode = 'melody';
for (const k of 'CDEFGABC') press(k);
check('typing C D E F G A B C writes eight quarter notes', notes() === '60@0x480 62@480x480 64@960x480 65@1440x480 67@1920x480 69@2400x480 71@2880x480 72@3360x480', notes());
press('Left'); press('Left');
check('left arrow walks back note by note', app.editor.tick === 2880);
press('Up');
check('up arrow moves that note a scale step', app.editor.tr.notes[6].pitch === 72);
press('Cmd+Z');
check('Cmd+Z undoes it', app.editor.tr.notes[6].pitch === 71);
press('Cmd+Y');
press('Cmd+Z');
check('Cmd+Y then Cmd+Z round trip', app.editor.tr.notes[6].pitch === 71);
check('typing a letter inside a text box does not write a note', (() => {
  const inp = document.createElement('input');
  document.body.append(inp);
  inp.focus();
  const n = app.editor.tr.notes.length;
  inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', bubbles: true, cancelable: true }));
  inp.remove();
  return app.editor.tr.notes.length === n;
})());

// ---- 3. toolbar tabs and panels all render ----
const tabNames = [];
for (let i = 1; i <= 7; i++) {
  press('Cmd+' + i);
  tabNames.push(`${app.songView.tab}:${app.songView.toolEl.querySelectorAll('.btn, select, input').length}`);
}
check('Cmd+1..7 open the seven toolbars, each with controls', tabNames.every((t) => +t.split(':')[1] >= 1) && tabNames.map((t) => t.split(':')[0]).join() === 'document,note,artic,ornament,dynamic,measure,text', tabNames.join(' '));
check('Cmd+5 switches the number keys to dynamics', (press('Cmd+5'), app.editor.numMode === 'dynamic'));
press('Cmd+2');
check('Cmd+2 switches them back to lengths', app.editor.numMode === 'compose');
// a toolbar button does what its key does
press('Home');
[...app.songView.toolEl.querySelectorAll('.btn')].find((b) => b.textContent.startsWith('1/8')).click();
check('clicking the 1/8 button sets the length (and changes the note under the cursor)', app.editor.base === 240 && app.editor.tr.notes[0].dur === 240);
press('3');
app.songView.sideTab = 'audio';
app.songView.refresh();
check('Audio panel shows a strip per track plus the master', app.songView.sideBody.querySelectorAll('.strip').length === app.song.tracks.length + 1);
app.songView.sideTab = 'instruments';
app.songView.refresh();

// ---- 4. sounds: edit one, use it on a second track ----
app.setView('sound');
await app.addSound(app.library.find((s) => s.name === 'Bell'), 'Test bell');
check('a new sound appears in the library and is selected', app.sound.name === 'Test bell' && app.designer.list.querySelector('.snd.on').textContent.includes('Test bell'));
app.sound.partials[1].level = 0.33;
app.designer.changed('test');
await wait(50);
app.setView('song');
app.song.tracks.push(app.trackFor(app.sound));
app.editor.track = 1;
app.tracksChanged();
check('the song has a second track playing that sound', app.song.tracks[1].soundName === 'Test bell' && app.song.tracks[1].sound.partials[1].level === 0.33);
// editing the library sound updates the track's copy
app.setView('sound');
app.sound.partials[2].level = 0.77;
app.designer.changed('test2');
await wait(80);
check('editing the sound updates the track that uses it', app.song.tracks[1].sound.partials[2].level === 0.77);
app.sound.partials[2].level = 0.6;
app.designer.changed('test3');
await wait(80);
// letter keys are a piano on the Sounds screen
const heldBefore = app.held.size;
window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', bubbles: true, cancelable: true }));
await wait(150);
const buf = new Float32Array(2048);
const peak = () => (app.engine.analyser.getFloatTimeDomainData(buf), Math.max(...buf.map(Math.abs)));
check('on the Sounds screen the A key plays the piano', app.held.size === heldBefore + 1 && peak() > 0.01, peak());
window.dispatchEvent(new KeyboardEvent('keyup', { key: 'a', code: 'KeyA', bubbles: true }));
check('and releasing it lets go', app.held.size === heldBefore);
app.setView('song');

// ---- 5. MIDI keyboard: step entry and chords ----
app.editor.track = 1;
app.songView.refresh();
press('Home');
const dev = { id: 'test' };
app.midi.handle(dev, [0x90, 64, 100]);
app.midi.handle(dev, [0x80, 64, 0]);
app.midi.handle(dev, [0x90, 67, 90]);
app.midi.handle(dev, [0x90, 71, 90]); // while 67 is still down: a chord
app.midi.handle(dev, [0x80, 67, 0]);
app.midi.handle(dev, [0x90, 71, 0]); // note-on with velocity 0 = off
check('MIDI keys write notes at the cursor; keys held together make a chord', notes() === '64@0x480 67@480x480 71@480x480' && app.held.size === 0, notes());
press('Shift+M');
app.midi.handle(dev, [0x90, 60, 100]);
app.midi.handle(dev, [0x80, 60, 0]);
check('with write-while-playing off, MIDI only makes sound', app.editor.tr.notes.length === 3);
press('Shift+M');

// ---- 6. playback, loop, end of song ----
app.quiet = false;
app.editor.track = 0;
press('Home');
app.song.tempos[0].bpm = 150;
app.song.key.tonic = 7;
app.editor.loopStart();
app.editor.loopEnd();
app.afterEdit({ commit: true });
press('L');
press('Space');
await wait(2600); // one measure at 150 bpm is 1.6 s
const pos = app.transport.positionTick();
check('loop: the playhead wraps back inside the looped measure', app.transport.playing && pos >= 0 && pos < 1920, pos);
check('sound is coming out during playback', peak() > 0.01, peak());
press('Space');
check('Space stops', !app.transport.playing);
press('L');
app.song.measures = 2;
app.editor.gotoMeasure(2);
press('Space');
await wait(2300);
check('playback stops by itself at the end of the song', !app.transport.playing);
app.song.measures = 8;

// ---- 7. record a take ----
app.transport.metronome = 'off'; // no count-in, to keep the test short
app.editor.track = 1;
app.songView.refresh();
app.editor.gotoMeasure(3);
const before = app.editor.tr.notes.length;
press('Shift+R');
check('Shift+R starts recording', !!app.recording && app.transport.playing);
await wait(350);
app.midi.handle(dev, [0x90, 72, 100]);
await wait(180);
app.midi.handle(dev, [0x80, 72, 0]);
await wait(220);
app.midi.handle(dev, [0x90, 74, 100]);
await wait(180);
app.midi.handle(dev, [0x80, 74, 0]);
await wait(150);
press('Space');
check('Space ends the take and shows it for review', !app.recording && app.take && app.take.notes.length === 2 && !app.songView.reviewEl.hidden, app.take && app.take.notes.length);
const t16 = app.take.notes.map((n) => n.tick);
app.requantize(480);
check('changing the snap re-places the notes on the new grid', app.take.notes.every((n) => n.tick % 480 === 0), app.take.notes.map((n) => n.tick));
app.requantize(120);
check('the take sits where it was played (measure 3), a 16th-note grid', t16[0] >= 3840 && t16[0] <= 3840 + 480 && t16[1] > t16[0] && t16.every((t) => t % 120 === 0), t16.join(','));
check('nothing is written until the take is kept', app.editor.tr.notes.length === before);
press('Space');
check('Space keeps it', !app.take && app.editor.tr.notes.length === before + 2);
press('Cmd+Z');
check('and one undo removes the whole take', app.editor.tr.notes.length === before);
press('Shift+R');
await wait(300);
app.midi.handle(dev, [0x90, 60, 100]);
await wait(100);
press('Escape');
check('Esc throws a recording away', !app.recording && !app.take && app.held.size === 0);
app.transport.metronome = 'countin';

// ---- 7a. sheet music ----
{
  app.setView('song');
  await wait(200);
  const sv = app.songView, st = sv.staff;
  check('the song opens as sheet music, with a switch to the piano roll', sv.look === 'staff' && !st.el.hidden && sv.pianoRoll.el.hidden && [...document.querySelectorAll('.seg.look .btn')].map((b) => b.textContent.trim()).join('|') === 'Staff|Piano roll');
  [...document.querySelectorAll('.seg.look .btn')][1].click();
  await wait(150);
  check('Piano roll shows the roll instead', sv.look === 'roll' && st.el.hidden && !sv.pianoRoll.el.hidden && app.prefs.look === 'roll');
  [...document.querySelectorAll('.seg.look .btn')][0].click();
  await wait(250);
  const pick = document.querySelector('.track .staff-pick');
  check('each instrument has a staff choice', !!pick && pick.options.length === 8, pick && [...pick.options].map((o) => o.textContent).join(', '));
  pick.value = 'bass';
  pick.dispatchEvent(new Event('change'));
  await wait(200);
  check('choosing Bass writes that instrument on a bass staff', app.song.tracks[0].staff === 'bass' && st.rows()[0].clef === 'bass');
  const pick2 = document.querySelector('.track .staff-pick');
  pick2.value = 'grand';
  pick2.dispatchEvent(new Event('change'));
  await wait(200);
  check('Grand gives it two staves', st.rows().filter((r) => r.index === 0).map((r) => r.clef).join('+') === 'treble+bass');
  const pick3 = document.querySelector('.track .staff-pick');
  pick3.value = 'treble';
  pick3.dispatchEvent(new Event('change'));
  await wait(250);
  st.draw();
  const row = st.rows()[0], r = st.canvas.getBoundingClientRect();
  const mt = 1920, last = app.song.measures - 1;
  st.reveal(last * mt);
  st.draw();
  const before = app.song.tracks[0].notes.length;
  const x = st.X(last * mt + 480) + 6, y = st.rows()[0].y + 40 - 2 * 5; // the second line up: G in a treble staff
  st.canvas.dispatchEvent(new MouseEvent('dblclick', { clientX: r.left + x, clientY: r.top + y, bubbles: true }));
  await wait(150);
  const made = app.song.tracks[0].notes.find((n) => n.tick === last * mt + 480);
  const want = st.pitchAt(st.rows()[0], y);
  check('double-clicking the staff writes a note on that line at that beat', app.song.tracks[0].notes.length === before + 1 && !!made && made.pitch === want && want >= 65 && want <= 68, made ? `pitch ${made.pitch}, expected ${want}` : 'no note');
  st.draw();
  const hit = st.hits.find((hh) => made && hh.id === made.id);
  check('the note is drawn where it was clicked', !!hit && Math.abs(hit.y - y) < 4, hit ? `${hit.y} vs ${y}` : 'not drawn');
  if (hit) {
    app.editor.clearSel();
    st.canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + hit.x, clientY: r.top + hit.y, pointerId: 9, bubbles: true }));
    st.canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + hit.x, clientY: r.top + hit.y - 10, pointerId: 9, bubbles: true }));
    st.canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: r.left + hit.x, clientY: r.top + hit.y - 10, pointerId: 9, bubbles: true }));
    await wait(100);
    check('clicking a note selects it; dragging it up two steps raises it a third', app.editor.sel.has(made.id) && [3, 4].includes(made.pitch - want), `from ${want} to ${made.pitch}`);
  }
  if (made) {
    app.song.tracks[0].notes = app.song.tracks[0].notes.filter((n) => n !== made);
    app.editor.clearSel();
    app.afterEdit({ commit: true });
  }
  {
    // chords: the toolbar builder, and double-clicking above a note on the staff
    const ed = app.editor, tr0 = app.song.tracks[0], keep = tr0.notes.slice();
    sv.setTab('note');
    await wait(100);
    const tk = last * mt;
    ed.click(tk, 0);
    ed.mode = 'melody';
    ed.enterLetter('C');
    app.afterEdit({ commit: true });
    await wait(100);
    const bc = [...document.querySelectorAll('.toolrow .btn')].find((b) => b.textContent.trim().startsWith('Build chord'));
    check('the Note tab has a Build chord button', !!bc);
    bc.click();
    await wait(100);
    [...document.querySelectorAll('.menu .item')].find((x) => x.textContent.trim() === 'Major').click();
    await wait(150);
    const at = () => tr0.notes.filter((n) => n.tick === tk).map((n) => n.pitch).sort((a, b) => a - b);
    const root = at()[0];
    check('Build chord → Major stacks a major triad on the note', at().length === 3 && at()[1] - root === 4 && at()[2] - root === 7, at().join(' '));
    st.reveal(tk);
    st.draw();
    const top = st.hits.filter((hh) => tr0.notes.some((n) => n.id === hh.id && n.tick === tk)).sort((a, b) => a.y - b.y)[0];
    const rr = st.canvas.getBoundingClientRect();
    st.canvas.dispatchEvent(new MouseEvent('dblclick', { clientX: rr.left + top.x + 2, clientY: rr.top + top.y - 15, bubbles: true }));
    await wait(150);
    check('double-clicking above a chord on the staff adds a note to it', at().length === 4 && new Set(tr0.notes.filter((n) => n.tick === tk).map((n) => n.dur)).size === 1, at().join(' '));
    st.draw();
    const xs = st.hits.filter((hh) => tr0.notes.some((n) => n.id === hh.id && n.tick === tk)).map((hh) => Math.round(hh.x));
    check('and the four notes are drawn as one chord', xs.length === 4 && Math.max(...xs) - Math.min(...xs) < 14, xs.join(' '));
    // slur with S, a staccato mark, a trill sign
    ed.click(tk, 0);
    tr0.notes = keep.slice();
    ed.mode = 'melody';
    ed.setDuration(2);
    'CDE'.split('').forEach((l) => ed.enterLetter(l));
    const mine = tr0.notes.filter((n) => n.tick >= tk);
    ed.sel = new Set(mine.map((n) => n.id));
    app.afterEdit({ commit: false });
    press('S');
    await wait(100);
    check('S slurs the selected notes', mine[0].slur && mine[1].slur && !mine[2].slur);
    check('the Note tab has a Slur button', [...document.querySelectorAll('.toolrow .btn')].some((b) => b.textContent.trim().startsWith('Slur')));
    ed.sel = new Set([mine[0].id]);
    ed.articulate(0);
    ed.sel = new Set([mine[2].id]);
    ed.ornament(0);
    app.afterEdit({ commit: true });
    st.draw();
    const drawn = st.hits.filter((hh) => tr0.notes.some((n) => n.id === hh.id && n.tick >= tk)).length;
    const laid = st.events(st.rows()[0], last).filter((x) => !x.rest);
    check('on the staff: three notes, the first staccato, the last a single note with a trill sign', drawn === 3 && laid.length === 3 && laid[0].notes[0].art === 'Staccato' && laid[2].notes[0].orn === 'Trill' && tr0.notes.filter((n) => n.tick >= tk).length > 5, `${drawn} drawn, ${tr0.notes.filter((n) => n.tick >= tk).length} played`);
    tr0.notes = keep;
    ed.clearSel();
    ed.last = null;
    app.afterEdit({ commit: true });
  }
  check('the music font loaded', document.fonts.check('40px Bravura'));
}

// ---- 7b. body, rebuild from a recording, manual ----
{
  app.setView('sound');
  await wait(200);
  const cards = [...document.querySelectorAll('.card h3')].map((e) => e.firstChild.textContent);
  check('the Body card is on the Sounds screen', cards.includes('Body'), cards.join(', '));
  const sel = [...document.querySelectorAll('.card')].find((c) => c.querySelector('h3').firstChild.textContent === 'Body').querySelector('select');
  const panels = app.designer.panels;
  panels.scrollTop = panels.scrollHeight;
  const scrolled = panels.scrollTop;
  sel.value = 'Violin';
  sel.dispatchEvent(new Event('change'));
  await wait(200);
  check('choosing a body leaves the screen where it was scrolled', scrolled > 100 && Math.abs(panels.scrollTop - scrolled) < 4, `${scrolled} -> ${panels.scrollTop}`);
  const shown = [...document.querySelectorAll('.card')].find((c) => c.querySelector('h3').firstChild.textContent === 'Body').querySelector('select').value;
  check('and the menu shows the body that was chosen', shown === 'Violin', shown);
  check('choosing a body switches it on with its peaks', app.sound.body.on && app.sound.body.peaks.length === 5 && app.sound.body.peaks[0].freq === 280, JSON.stringify(app.sound.body));
  const cv = app.designer.bodyCv, r = cv.getBoundingClientRect(), q = app.designer.bodyXY(app.sound.body.peaks[0]);
  const pe = (type, x, y) => cv.dispatchEvent(new PointerEvent(type, { clientX: r.left + x, clientY: r.top + y, pointerId: 7, bubbles: true }));
  pe('pointerdown', q.x, q.y);
  pe('pointermove', q.x + 60, q.y + 20);
  pe('pointerup', q.x + 60, q.y + 20);
  const k = app.sound.body.peaks[0];
  check('dragging a body peak moves its frequency and boost', k.freq > 300 && k.gain < 12, `${k.freq} Hz, ${k.gain} dB`);
  press('Cmd+Z');
  await wait(100);
  check('and undo puts it back', app.sound.body.peaks[0].freq === 280, app.sound.body.peaks[0].freq);
  await app.selectSound(app.library.find((s) => s.name === 'Pure sine'));

  // deleting a sound: a labelled button, and a right-click on the list
  {
    const made = await app.addSound({ ...app.sound, name: 'Throwaway' });
    const n = app.library.length;
    const del = [...document.querySelectorAll('.designer-head .btn')].find((x) => x.textContent.startsWith('Delete sound'));
    check('there is a button labelled Delete sound', !!del);
    del.click();
    await wait(150);
    const yes = [...document.querySelectorAll('.dialog .btn, .scrim .btn')].find((x) => x.textContent.trim() === 'Delete');
    check('it asks before deleting', !!yes);
    yes.click();
    await wait(300);
    check('and the sound is gone from the library', app.library.length === n - 1 && !app.library.includes(made), app.library.map((x) => x.name).join(', '));
    const row = document.querySelector('.library .snd:not(.on)');
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await wait(150);
    const items = [...document.querySelectorAll('.menu .item')].map((x) => x.textContent);
    check('right-clicking a sound offers Delete', items.some((x) => x.startsWith('Delete')), items.join(', '));
    document.body.click();
    await app.selectSound(app.library.find((s) => s.name === 'Pure sine'));
  }

  // a made-up recording: 8 fading overtones of 220 Hz
  const sr = 48000, x = new Float32Array(sr * 2);
  for (let i = 2400; i < x.length; i++) {
    const t = (i - 2400) / sr;
    for (let hN = 1; hN <= 8; hN++) x[i] += (0.3 / hN) * Math.exp(-t * (1 + hN * 0.4)) * Math.sin(2 * Math.PI * 220 * hN * t);
    x[i] *= Math.min(1, t / 0.003);
  }
  const before = app.library.length;
  const done = app.importSamples(x, sr, 'Test note');
  await wait(1500);
  const heard = document.querySelector('.import-heard').textContent;
  check('rebuild dialog reports the note, overtones and kind', /A3 \(220\.0 Hz\)/.test(heard) && /8 overtones on multiples/.test(heard) && /rings out/.test(heard), heard);
  const btn = (t) => [...document.querySelectorAll('.dialog button')].find((b) => b.textContent.includes(t));
  btn('Recording').click();
  btn('Rebuilt').click();
  await wait(200);
  const madeFrom = [...document.querySelectorAll('.dialog select')].find((x) => [...x.options].some((o) => o.value === 'rec'));
  check('the rebuild dialog offers the recording itself first', !!madeFrom && madeFrom.value === 'rec');
  btn('Keep').click();
  const made = await done;
  await wait(400);
  {
    const sm = app.sound.sample;
    check('the kept sound plays the recording itself, with the sine copy kept silent beside it', !!sm && sm.level === 1 && app.sound.tone === 0 && Math.abs(sm.root - 57) < 0.05 && !sm.loop && sm.gain > 0, JSON.stringify(sm));
    const cardTitles = [...document.querySelectorAll('.card h3')].map((x) => x.firstChild.textContent);
    check('the designer shows a Recording card for it', cardTitles.includes('Recording'), cardTitles.join(', '));
    app.perfNote(true, 57, 0.9);
    await wait(300);
    const an = app.engine.analyser, buf = new Float32Array(an.fftSize);
    an.getFloatTimeDomainData(buf);
    let pk = 0;
    for (const v of buf) pk = Math.max(pk, Math.abs(v));
    app.perfNote(false, 57);
    check('playing a key sounds the recording through the audio thread', pk > 0.005, pk.toFixed(4));
    const lib = await window.overtone.list('samples');
    check('the recording is a file on disk', lib.some((f) => f.name === sm.id), lib.map((f) => f.name).join(','));
    // back to the sine copy for the checks that follow
    app.sound.tone = 1;
    app.sound.sample.level = 0;
    app.designer.changed('tone');
  }
  check('keeping it adds an editable sound and opens it', app.library.length === before + 1 && app.sound.name === 'Test note' && app.sound.partials.length === 8 && app.sound.partials.every((p, i) => p.ratio === i + 1) && app.testPitch === 57, `${app.sound.name}: ${app.sound.partials.map((p) => p.ratio).join(' ')}`);
  // record from the (pretend) microphone
  {
    const n0 = app.library.length;
    const rec = app.recordSound();
    for (let i = 0; i < 40 && !(app.recorder && app.recorder.ready); i++) await wait(100);
    check('Record… opens the microphone', !!(app.recorder && app.recorder.ready), document.querySelector('.dialog .import-heard')?.textContent);
    if (app.recorder && app.recorder.ready) {
      app.recorder.begin();
      await wait(2200);
      app.recorder.finish();
      const t = app.recorder.take;
      check('a take arrives from the microphone and its sound is found', !!t && t.raw.length > 48000 * 1.5 && !!t.mono && t.mono.length > 2000 && t.mono.length <= t.raw.length, t ? `${t.raw.length} raw, ${t.mono ? t.mono.length : 0} kept, peak ${t.found.peak.toFixed(3)}` : 'no take');
      const rb = (s) => [...document.querySelectorAll('.dialog button')].find((b) => b.textContent.includes(s));
      rb('Use this').click();
      await wait(1500);
      const dlg = document.querySelector('.dialog h2')?.textContent || '';
      check('using the take opens the rebuild dialog for it', /Recording/.test(dlg) && !app.recorder, dlg + ' | ' + (document.querySelector('.import-heard')?.textContent || ''));
      rb('Cancel').click();
      await rec;
      check('cancelling there adds nothing', app.library.length === n0);
    } else {
      [...document.querySelectorAll('.dialog button')].find((b) => b.textContent === 'Cancel')?.click();
      await rec;
    }
  }
  check('each rebuilt overtone has its own fade', app.sound.partials.filter((p) => p.env).length >= 6, app.sound.partials.filter((p) => p.env).length);

  app.setView('manual');
  await wait(300);
  const m = { sections: document.querySelectorAll('.manual-body section').length, recipes: document.querySelectorAll('.recipe').length };
  check('the manual has its sections and 36 playable recipes', m.sections === 12 && m.recipes === 36, JSON.stringify(m));
  const card = [...document.querySelectorAll('.recipe')].find((c) => c.dataset.name === 'Risset bell');
  card.querySelectorAll('button')[0].click();
  await wait(400);
  check('“Hear it” sounds the recipe', app.engine.voices >= 1, app.engine.voices);
  app.engine.allOff(true);
  press('A');
  await wait(150);
  check('letter keys play the piano while reading the manual', app.held.size === 1 || app.engine.voices >= 1, app.held.size);
  app.keys.releaseAll();
  const n = app.library.length;
  card.querySelectorAll('button')[1].click();
  await wait(600);
  check('“Add to my sounds” puts the recipe in the library and opens it', app.library.length === n + 1 && app.view === 'sound' && app.sound.name === 'Risset bell' && app.sound.partials.length === 11, `${app.view} ${app.sound.name}`);
  app.setView('song');
  await wait(100);
}

// ---- 8. export and save ----
const wav = await app.exportWav();
const mid = await app.exportMidi();
check('export returns files', wav && wav.endsWith('.wav') && mid && mid.endsWith('.mid'), wav + ' ' + mid);
app.song.title = 'Test song';
app.saveSongSoon();
app.saveNow();
await app.writeSong();
await app.writeSound();
await app.store.savePrefs(app.prefs);
check('the app reports saving to disk', app.store.onDisk && app.savedEl.textContent === 'Saved', app.savedEl.textContent);
await wait(200);
return { results, errors, wav, mid };
