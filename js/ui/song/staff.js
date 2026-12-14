// The song as sheet music: one staff (or a grand staff) per instrument, drawn
// from the same notes the piano roll shows. Same cursor, same keys.

import { h, fit } from '../dom.js';
import { measureTicks, totalTicks, bpmAt, stepInScale } from '../../model/song.js';
import { CLEFS, staffOf, clefsOf, keyFifths, keySignature, layoutMeasure, staffNotes, pitchAtDiat } from '../../model/notation.js';
import { trackColor } from './roll.js';
import { isKit } from '../../dsp/samples.js';

const S = 10; // distance between two staff lines, px
const PAPER = '#f7f4ec', INK = '#1d1d22', LINES = '#77777f', FAINT = '#9a978f', SELECT = '#d2691e', CURSOR = '#1f9d94';
const TOP = 44; // room above the first staff for measure numbers and markers
const ABOVE = 46, BELOW = 46, BETWEEN = 58; // around each staff; between the two staves of a grand staff
const NOTEPAD = 26, RPAD = 8; // inside a measure: before the first note, after the last
const G = { g: '', f: '', c: '', g8: '', perc: '', whole: '', half: '', black: '', x: '', flat: '', natural: '', sharp: '', dot: '', brace: '' };
const REST = ['', '', '', '', '', '', ''];
const FLAG_UP = [null, null, null, '', '', '', ''], FLAG_DOWN = [null, null, null, '', '', '', ''];
const HEAD_W = 1.18 * S;
// articulation signs: [above the note, below the note, kept outside the staff]
const ARTIC = {
  Staccato: ['\uE4A2', '\uE4A3', false],
  Staccatissimo: ['\uE4A6', '\uE4A7', false],
  Tenuto: ['\uE4A4', '\uE4A5', false],
  'Detached legato': ['\uE4B2', '\uE4B3', false],
  Marcato: ['\uE4AC', '\uE4AD', true],
  Accent: ['\uE4A0', '\uE4A1', true],
  Fermata: ['\uE4C0', '\uE4C0', true],
};
const ORN = { Trill: '\uE566', Mordent: '\uE56D', 'Inverted mordent': '\uE56C', Turn: '\uE567', 'Inverted turn': '\uE568' };
const TREMOLO = '\uE222';

export class Staff {
  constructor(app) {
    this.app = app;
    this.ppt = 0.13; // pixels per tick
    this.sx = 0;
    this.sy = 0;
    this.drag = null;
    this._dirty = true;
    this.cache = new Map();
    this.hits = [];
    this.canvas = h('canvas', {});
    this.el = h('div', { class: 'roll-wrap staff-wrap' }, this.canvas);
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.down(e));
    c.addEventListener('pointermove', (e) => this.move(e));
    c.addEventListener('pointerup', (e) => this.up(e));
    c.addEventListener('dblclick', (e) => this.dbl(e));
    c.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    new ResizeObserver(() => (this.dirty = true)).observe(this.el);
    if (document.fonts) document.fonts.load(`${4 * S}px Bravura`).then(() => (this.dirty = true)).catch(() => {});
  }

  get dirty() {
    return this._dirty;
  }
  set dirty(v) {
    this._dirty = v;
    if (v) this.cache.clear();
  }
  get song() {
    return this.app.song;
  }
  get ed() {
    return this.app.editor;
  }

  // ---- geometry ----
  get head() {
    return 62 + Math.abs(keyFifths(this.song.key)) * 11 + 30; // clef, key signature, time signature
  }
  get mW() {
    return NOTEPAD + measureTicks(this.song) * this.ppt + RPAD;
  }
  X(tick) {
    const mt = measureTicks(this.song), m = Math.floor(tick / mt);
    return this.head + m * this.mW + NOTEPAD + (tick - m * mt) * this.ppt - this.sx;
  }
  tickAt(x) {
    const mt = measureTicks(this.song), u = x + this.sx - this.head;
    const m = Math.max(0, Math.floor(u / this.mW));
    return m * mt + Math.max(0, Math.min(mt - 1, (u - m * this.mW - NOTEPAD) / this.ppt));
  }
  // where every staff sits: [{ track, index, clef, y (top line), notes }]
  rows() {
    const out = [];
    let y = TOP - this.sy;
    this.song.tracks.forEach((t, index) => {
      if (t.hidden || isKit(t.sound)) return; // a drum kit has its own grid, not a staff
      const kind = staffOf(t), clefs = clefsOf(kind), parts = staffNotes(t, kind);
      const first = out.length;
      clefs.forEach((clef, k) => {
        y += k ? BETWEEN : ABOVE;
        out.push({ track: t, index, clef, part: k, y, notes: parts[k], grand: clefs.length > 1 });
        y += 4 * S;
      });
      y += BELOW;
      out[first].blockTop = out[first].y - ABOVE;
      out[first].blockBottom = y;
    });
    this.totalH = y + this.sy + 20;
    return out;
  }
  clamp() {
    const total = this.head + this.song.measures * this.mW + 40;
    this.sx = Math.max(0, Math.min(this.sx, total - (this.w || 800)));
    this.sy = Math.max(0, Math.min(this.sy, (this.totalH || 0) - (this.h || 600)));
  }
  reveal(tick) {
    if (!this.w) return;
    const x = this.X(tick);
    if (x < this.head + 30) this.sx += x - this.head - 60;
    else if (x > this.w - 60) this.sx += x - this.w * 0.35;
    const row = this.rows().find((r) => r.index === this.ed.track);
    if (row) {
      if (row.y - ABOVE < 0) this.sy += row.y - ABOVE;
      else if (row.y + 4 * S + BELOW > this.h) this.sy += row.y + 4 * S + BELOW - this.h;
    }
    this.clamp();
    this.dirty = true;
  }
  zoom(factor, anchorX = null) {
    const ax = anchorX == null ? this.w / 2 : anchorX, t = this.tickAt(ax);
    this.ppt = Math.max(0.05, Math.min(0.6, this.ppt * factor));
    this.sx += this.X(t) - ax;
    this.clamp();
    this.dirty = true;
  }
  zoomReset() {
    this.ppt = 0.13;
    this.clamp();
    this.reveal(this.ed.tick);
  }
  snapSize() {
    return Math.max(30, Math.min(this.ed.dur || 480, 480));
  }

  events(row, m) {
    const key = row.track.id + ':' + row.part + ':' + m;
    let ev = this.cache.get(key);
    if (!ev) this.cache.set(key, (ev = layoutMeasure(this.song, row.notes, m)));
    return ev;
  }

  // ---- mouse ----
  pos(e) {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }
  rowAt(y) {
    const rows = this.rows();
    let best = null, bd = 1e9;
    for (const r of rows) {
      const d = y < r.y ? r.y - y : y > r.y + 4 * S ? y - r.y - 4 * S : 0;
      if (d < bd) { bd = d; best = r; }
    }
    return best;
  }
  pitchAt(row, y) {
    const pos = Math.round((row.y + 4 * S - y) / (S / 2));
    return pitchAtDiat(CLEFS[row.clef].bottom + pos, keyFifths(this.song.key));
  }
  hitAt(x, y) {
    let best = null, bd = 9;
    for (const hh of this.hits) {
      const d = Math.hypot(x - hh.x, (y - hh.y) * 1.4);
      if (d < bd) { bd = d; best = hh; }
    }
    return best;
  }
  down(e) {
    const [x, y] = this.pos(e), ed = this.ed, app = this.app;
    try { this.canvas.setPointerCapture(e.pointerId); } catch {}
    const hit = x > this.head ? this.hitAt(x, y) : null;
    if (hit) {
      const n = hit.track.notes.find((m) => m.id === hit.id);
      if (!n) return;
      if (ed.track !== hit.index) { ed.clearSel(); ed.track = hit.index; ed.last = null; app.songView.renderSide(); }
      if (e.shiftKey) ed.sel.has(n.id) ? ed.sel.delete(n.id) : ed.sel.add(n.id);
      else if (!ed.sel.has(n.id)) ed.sel = new Set([n.id]);
      if (n.orn && ed.sel.has(n.id)) for (const m of ed.ornamentNotes(n)) ed.sel.add(m.id); // an ornament moves as one
      ed.anchor = null;
      ed.tick = n.tick;
      ed.lastPitch = n.pitch;
      const notes = ed.selected();
      this.drag = { type: 'move', x, y, grabbed: n.pitch, notes, orig: notes.map((m) => ({ tick: m.tick, pitch: m.pitch })), changed: false, last: 0 };
      ed.hear([n]);
      app.afterEdit({ commit: false });
      return;
    }
    const row = this.rowAt(y);
    if (!row || x < this.head) return;
    const g = this.snapSize();
    const t = Math.round(this.tickAt(x - HEAD_W / 2) / g) * g;
    if (ed.track !== row.index) app.songView.renderSide();
    ed.click(Math.min(t, totalTicks(this.song) - 1), row.index);
    app.afterEdit({ commit: false });
    app.songView.renderSide();
  }
  move(e) {
    const d = this.drag;
    const [x, y] = this.pos(e);
    this.canvas.style.cursor = x > this.head && this.hitAt(x, y) ? 'grab' : 'default';
    if (!d) return;
    const ed = this.ed, g = e.altKey ? 10 : this.snapSize();
    const dTick = Math.abs(x - d.x) < 8 ? 0 : Math.round((x - d.x) / this.ppt / g) * g;
    const steps = -Math.round((y - d.y) / (S / 2));
    const dPitch = steps ? stepInScale(this.song.key, d.grabbed, steps) - d.grabbed : 0;
    d.notes.forEach((n, i) => { n.tick = d.orig[i].tick; n.pitch = d.orig[i].pitch; });
    if (dTick || dPitch) {
      ed.nudge(d.notes, dTick, dPitch);
      d.changed = true;
      if (dPitch !== d.last) { d.last = dPitch; ed.hear(d.notes.slice(0, 4)); this.app.playHeard(); }
    }
    ed.tick = d.notes.length ? Math.min(...d.notes.map((n) => n.tick)) : ed.tick;
    this.app.afterEdit({ commit: false });
  }
  up() {
    const d = this.drag;
    this.drag = null;
    if (d && d.changed) {
      this.ed.sortNotes();
      this.app.afterEdit({ commit: true });
    }
  }
  dbl(e) {
    const [x, y] = this.pos(e);
    if (x < this.head) return;
    const row = this.rowAt(y);
    if (!row) return;
    const ed = this.ed, g = this.snapSize(), pitch = this.pitchAt(row, y);
    ed.track = row.index;
    // above or below a note that is already there: join it as a chord
    const near = this.hits.filter((hh) => hh.index === row.index && Math.abs(hh.x - x) < HEAD_W).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
    const mate = near && row.track.notes.find((n) => n.id === near.id);
    if (mate) {
      if (row.track.notes.some((n) => n.tick === mate.tick && n.pitch === pitch)) return;
      ed.draw(pitch, mate.tick, mate.dur);
      ed.last = { tick: mate.tick, track: row.index, ids: row.track.notes.filter((n) => n.tick === mate.tick).map((n) => n.id) };
    } else ed.draw(pitch, Math.round(this.tickAt(x - HEAD_W / 2) / g) * g);
    this.app.afterEdit({ commit: true });
    this.app.songView.renderSide();
  }
  wheel(e) {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) this.zoom(Math.exp(-e.deltaY * 0.01), this.pos(e)[0]);
    else {
      this.sx += e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      if (!e.shiftKey) this.sy += e.deltaY;
      this.clamp();
    }
    this.dirty = true;
  }

  // ---- drawing ----
  draw() {
    if (!this.el.clientWidth) return;
    const { ctx, w, h: hh } = fit(this.canvas);
    this.w = w;
    this.h = hh;
    const song = this.song, ed = this.ed, mt = measureTicks(song), fifths = keyFifths(song.key);
    const rows = this.rows();
    this.clamp();
    this._dirty = false;
    this.hits = [];
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, w, hh);
    const glyph = (g, x, y, color = INK, size = 4 * S) => {
      ctx.font = `${size}px Bravura`;
      ctx.fillStyle = color;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      ctx.fillText(g, x, y);
    };
    const label = (s, x, y, color = FAINT, size = 11, weight = 400, align = 'left') => {
      ctx.font = `${weight} ${size}px -apple-system, "Helvetica Neue", sans-serif`;
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(s, x, y);
    };
    const m0 = Math.max(0, Math.floor((this.sx - 10) / this.mW)), m1 = Math.min(song.measures - 1, Math.floor((this.sx + w - this.head) / this.mW));
    const xM = (m) => this.head + m * this.mW - this.sx; // left barline of a measure
    const endX = xM(song.measures);

    // loop region and the measure under the cursor
    if (song.loop) {
      ctx.fillStyle = 'rgba(240,166,58,0.13)';
      ctx.fillRect(this.X(song.loop.from) - NOTEPAD, 0, this.X(song.loop.to) - this.X(song.loop.from), hh);
    }
    for (const r of rows) {
      const Y = (pos) => r.y + 4 * S - (pos * S) / 2;
      const current = r.index === ed.track;
      // staff lines
      ctx.strokeStyle = LINES;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let l = 0; l < 5; l++) {
        const y = Math.round(r.y + l * S) + 0.5;
        ctx.moveTo(Math.max(this.head - 2, xM(m0)), y);
        ctx.lineTo(Math.min(w, endX), y);
      }
      ctx.stroke();
      const seq = []; // the notes of this staff, left to right, for slurs
      for (let m = m0; m <= m1; m++) {
        const events = this.events(r, m);
        const beams = new Map();
        for (const ev of events) {
          const x = this.X(ev.tick);
          if (ev.rest) {
            const color = INK;
            if (ev.whole) glyph(REST[0], xM(m) + this.mW / 2 - 6, Y(6), color);
            else glyph(REST[ev.base], x, Y(ev.base === 0 ? 6 : 4), color);
            if (ev.tuplet && Math.round((ev.tick % (ev.ticks * 3)) / ev.ticks) === 1) label('3', x + 4, r.y - 8, FAINT, 11, 600);
            continue;
          }
          const ps = ev.notes.map((n) => n.diat - CLEFS[r.clef].bottom);
          const lo = Math.min(...ps), hi = Math.max(...ps);
          const up = ev.beam ? null : (lo + hi) / 2 < 4;
          const item = { ev, x, ps, lo, hi, up, Y };
          seq.push(item);
          if (ev.beam) {
            if (!beams.has(ev.beam)) beams.set(ev.beam, []);
            beams.get(ev.beam).push(item);
          } else this.chord(ctx, glyph, r, item, null);
        }
        for (const items of beams.values()) {
          const avg = items.reduce((a, it) => a + (it.lo + it.hi) / 2, 0) / items.length;
          const up = avg < 4;
          const beamY = up ? Math.min(...items.map((it) => Y(it.hi))) - 3.5 * S : Math.max(...items.map((it) => Y(it.lo))) + 3.5 * S;
          for (const it of items) { it.up = up; this.chord(ctx, glyph, r, it, beamY); }
          const sx = (it) => it.x + (up ? HEAD_W - 0.6 : 0.6);
          ctx.fillStyle = INK;
          const th = S * 0.5, dir = up ? 1 : -1;
          for (let level = 3; level <= 6; level++) {
            const yy = beamY + dir * (level - 3) * S * 0.75;
            items.forEach((it, i) => {
              if (it.ev.base < level) return;
              const next = items[i + 1], prev = items[i - 1];
              if (next && next.ev.base >= level) ctx.fillRect(sx(it), up ? yy : yy - th, sx(next) - sx(it) + 1.2, th);
              else if (!(prev && prev.ev.base >= level)) ctx.fillRect(prev ? sx(it) - S : sx(it), up ? yy : yy - th, S + 1.2, th);
            });
          }
        }
        // ties
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.4;
        events.forEach((ev, i) => {
          if (ev.rest) return;
          for (const n of ev.notes) {
            if (!n.tieOut && !(n.tieIn && i === 0)) continue;
            const y = Y(n.diat - CLEFS[r.clef].bottom) + S * 0.75;
            const arc = (a, b) => { ctx.beginPath(); ctx.moveTo(a, y); ctx.quadraticCurveTo((a + b) / 2, y + Math.min(9, 4 + (b - a) * 0.08), b, y); ctx.stroke(); };
            if (n.tieOut) {
              const next = events[i + 1];
              arc(this.X(ev.tick) + HEAD_W, next && !next.rest && next.notes.some((k) => k.id === n.id) ? this.X(next.tick) : xM(m + 1) - 2);
            }
            if (n.tieIn && i === 0) arc(xM(m) + 3, this.X(ev.tick) - 1);
          }
        });
      }
      this.slurs(ctx, seq);
    }
    // barlines, through each instrument's staves
    for (const r of rows) {
      const top = r.y, bottom = r.y + 4 * S;
      ctx.fillStyle = INK;
      for (let m = m0; m <= m1 + 1 && m <= song.measures; m++) {
        const x = Math.round(xM(m));
        if (x < this.head - 4) continue;
        const last = m === song.measures;
        const join = r.grand && r.part === 0 ? BETWEEN + 4 * S : 0;
        ctx.fillRect(x, top, last ? 3 : 1, bottom - top + join);
        if (last) ctx.fillRect(x - 5, top, 1, bottom - top + join);
      }
    }
    // measure numbers, markers, tempo
    for (let m = m0; m <= m1; m++) label(String(m + 1), xM(m) + 4, rows.length ? rows[0].y - 18 : 20, FAINT, 11);
    for (const mk of song.markers) label(mk.text, this.X(mk.tick) - NOTEPAD + 4, Math.max(14, (rows[0] ? rows[0].y : 40) - 32), '#8a4b12', 12, 700);
    // cursor on the current staff
    const cur = rows.filter((r) => r.index === ed.track);
    if (cur.length) {
      const x = Math.round(this.X(ed.tick)) + HEAD_W / 2, a = cur[0].y - 2 * S, b = cur[cur.length - 1].y + 6 * S;
      ctx.fillStyle = 'rgba(31,157,148,0.16)';
      ctx.fillRect(x - HEAD_W, a, HEAD_W * 2, b - a);
      ctx.fillStyle = CURSOR;
      ctx.fillRect(x - 1, a, 2, b - a);
      ctx.beginPath(); ctx.moveTo(x - 6, a - 8); ctx.lineTo(x + 6, a - 8); ctx.lineTo(x, a); ctx.fill();
    }
    // playhead
    const tr = this.app.transport;
    if (tr && tr.playing && rows.length) {
      const pt = tr.positionTick();
      if (!this.drag && (this.X(pt) > w - 40 || this.X(pt) < this.head)) { this.sx += this.X(pt) - this.head - 40; this.clamp(); this._dirty = true; }
      const x = this.X(pt) + HEAD_W / 2;
      ctx.fillStyle = 'rgba(240,120,30,0.9)';
      ctx.fillRect(x - 1, rows[0].y - 2 * S, 2, rows[rows.length - 1].y + 6 * S - rows[0].y + 2 * S);
    }
    // the left margin stays put: names, clefs, key and time signature
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, this.head - 2, hh);
    const grad = ctx.createLinearGradient(this.head - 2, 0, this.head + 10, 0);
    grad.addColorStop(0, PAPER); grad.addColorStop(1, 'rgba(247,244,236,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(this.head - 2, 0, 12, hh);
    for (const r of rows) {
      const Y = (pos) => r.y + 4 * S - (pos * S) / 2;
      const current = r.index === ed.track;
      ctx.strokeStyle = LINES; ctx.lineWidth = 1; ctx.beginPath();
      for (let l = 0; l < 5; l++) { const y = Math.round(r.y + l * S) + 0.5; ctx.moveTo(14, y); ctx.lineTo(this.head, y); }
      ctx.stroke();
      const c = CLEFS[r.clef];
      glyph(G[c.sign], 22, Y(c.at));
      let x = 58;
      for (const k of keySignature(fifths, r.clef)) { glyph(k.alter > 0 ? G.sharp : G.flat, x, Y(k.pos)); x += 11; }
      x += 6;
      const digits = (n, y) => { const s = String(n); let dx = s.length > 1 ? -7 : 0; for (const ch of s) { glyph(String.fromCharCode(0xe080 + +ch), x + dx, y); dx += 15; } };
      digits(song.timeSig[0], Y(6));
      digits(song.timeSig[1], Y(2));
      ctx.fillStyle = INK;
      if (r.part === 0) {
        const bottom = r.grand ? r.y + 8 * S + BETWEEN : r.y + 4 * S;
        ctx.fillRect(14, r.y, 1.5, bottom - r.y);
        ctx.fillStyle = trackColor(r.index);
        ctx.fillRect(4, r.y, current ? 6 : 3, bottom - r.y);
        label(r.track.name, 16, r.y - 22, current ? INK : FAINT, 12, current ? 700 : 500);
        if (r.index === 0) label(`♩ = ${Math.round(bpmAt(song, Math.max(0, this.tickAt(this.head + 1))))}`, 16, r.y - 36 > 10 ? r.y - 36 : 12, FAINT, 11);
      }
    }
  }

  // slurs over runs of notes, and glissando lines; seq is one staff's notes in order
  slurs(ctx, seq) {
    ctx.strokeStyle = INK;
    const flagged = (it) => it.ev.notes.some((n) => n.slur);
    for (let i = 0; i < seq.length; i++) {
      const a = seq[i];
      if (a.gliss && seq[i + 1]) {
        const b = seq[i + 1];
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(a.x + HEAD_W + 4, a.Y(a.hi));
        ctx.lineTo(b.x - 4, b.Y(b.hi));
        ctx.stroke();
      }
      if (!flagged(a) || (i > 0 && flagged(seq[i - 1]))) continue;
      let j = i;
      while (j < seq.length - 1 && flagged(seq[j])) j++;
      if (j === i) continue;
      const run = seq.slice(i, j + 1), b = seq[j];
      const below = run.every((it) => it.up === true && it.ev.base !== 0);
      const x0 = a.x + HEAD_W / 2, x1 = b.x + HEAD_W / 2;
      const y0 = below ? a.Y(a.lo) + S : a.top - 4, y1 = below ? b.Y(b.lo) + S : b.top - 4;
      const edge = below ? Math.max(...run.map((it) => it.Y(it.lo) + S)) : Math.min(...run.map((it) => it.top - 4));
      const lift = Math.min(26, 9 + (x1 - x0) * 0.07) * (below ? 1 : -1);
      const cy = (below ? Math.max(edge, y0, y1) : Math.min(edge, y0, y1)) + lift;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.bezierCurveTo(x0 + (x1 - x0) * 0.25, cy, x0 + (x1 - x0) * 0.75, cy, x1, y1);
      ctx.stroke();
      i = j - 1;
    }
  }

  // one note or chord: heads, ledger lines, accidentals, dots, stem and flag
  chord(ctx, glyph, r, it, beamY) {
    const { ev, x, ps, Y } = it, up = it.up, ed = this.ed;
    const head = ev.base === 0 ? G.whole : ev.base === 1 ? G.half : r.clef === 'percussion' ? G.x : G.black;
    // seconds: the upper note of a pair on neighbouring steps moves to the other side of the stem
    const shift = ps.map(() => 0);
    for (let i = 1; i < ps.length; i++) if (ps[i] - ps[i - 1] === 1 && !shift[i - 1]) shift[i] = 1;
    // ledger lines
    ctx.fillStyle = INK;
    const lx = x - 3, lw = HEAD_W + 6;
    for (let p = -2; p >= it.lo; p -= 2) ctx.fillRect(lx, Math.round(Y(p)), lw, 1.2);
    for (let p = 10; p <= it.hi; p += 2) ctx.fillRect(lx, Math.round(Y(p)), lw, 1.2);
    let accCol = 0, lastAcc = 99;
    for (let i = ps.length - 1; i >= 0; i--) {
      const n = ev.notes[i], y = Y(ps[i]);
      const color = ed.sel.has(n.id) ? SELECT : INK;
      const hx = x + (shift[i] ? (up ? HEAD_W - 1 : -HEAD_W + 1) : 0);
      glyph(head, hx, y, color);
      this.hits.push({ x: hx + HEAD_W / 2, y, id: n.id, track: r.track, index: r.index });
      if (n.acc != null) {
        accCol = lastAcc - ps[i] < 6 ? accCol + 1 : 0;
        lastAcc = ps[i];
        glyph(n.acc > 0 ? G.sharp : n.acc < 0 ? G.flat : G.natural, x - 11 - accCol * 10, y, color);
      }
      for (let d = 0; d < ev.dots; d++) glyph(G.dot, x + HEAD_W + 4 + d * 5 + (shift.some(Boolean) && up ? HEAD_W : 0), ps[i] % 2 === 0 ? y - S / 2 : y, color);
    }
    if (ev.tuplet && Math.round((ev.tick % (ev.ticks * 3)) / ev.ticks) === 1) {
      ctx.font = `600 11px -apple-system, sans-serif`; ctx.fillStyle = FAINT; ctx.textAlign = 'center';
      ctx.fillText('3', x + HEAD_W / 2, (up ? Y(it.hi) - 3.5 * S : Y(it.hi) - S) - 6);
    }
    const selected = ev.notes.every((n) => ed.sel.has(n.id));
    const ink = selected ? SELECT : INK;
    const stemmed = ev.base !== 0;
    const sx = x + (up ? HEAD_W - 0.6 : 0.6);
    const from = up ? Y(it.lo) : Y(it.hi);
    const to = beamY != null ? beamY : up ? Math.min(Y(it.hi) - 3.5 * S, Y(4)) : Math.max(Y(it.lo) + 3.5 * S, Y(4));
    if (stemmed) {
      ctx.fillStyle = ink;
      ctx.fillRect(sx - 0.6, Math.min(from, to), 1.2, Math.abs(to - from));
      if (beamY == null && ev.base >= 3) glyph((up ? FLAG_UP : FLAG_DOWN)[ev.base], sx - 0.6, to, ink);
    }
    it.top = Math.min(Y(it.hi) - 0.7 * S, stemmed && up ? to : 1e9);
    it.bottom = Math.max(Y(it.lo) + 0.7 * S, stemmed && !up ? to : -1e9);
    const centred = (g, cx, y) => {
      ctx.font = `${4 * S}px Bravura`;
      glyph(g, cx - ctx.measureText(g).width / 2, y, ink);
    };
    const cx = x + HEAD_W / 2;
    // articulation: on the notehead side, clear of the staff lines
    const art = (ev.notes.find((n) => n.art) || {}).art, sign = ARTIC[art];
    if (sign) {
      const below = up && stemmed && art !== 'Fermata';
      let pos = below ? it.lo - 2 : it.hi + 2;
      if (sign[2]) pos = below ? Math.min(pos - 1, -3) : Math.max(pos + 1, 11);
      else if (pos >= 0 && pos <= 8 && pos % 2 === 0) pos += below ? -1 : 1;
      let y = Y(pos);
      if (!below && stemmed && up) y = Math.min(y, to - 0.6 * S); // above an up-stem
      centred(sign[below ? 1 : 0], below ? cx : stemmed && up && art === 'Fermata' ? sx : cx, y);
      if (below) it.bottom = Math.max(it.bottom, y + S);
      else it.top = Math.min(it.top, y - (art === 'Fermata' ? 2.2 * S : S));
    }
    // ornament: its sign above the note (the short notes it plays as are not drawn)
    const orn = (ev.notes.find((n) => n.orn) || {}).orn;
    if (orn === 'Tremolo') {
      if (stemmed) centred(TREMOLO, sx, (from + to) / 2 + (up ? -0.4 : 0.4) * S);
      else centred(TREMOLO, cx, Y(it.hi) - 1.6 * S);
    } else if (ORN[orn]) {
      const y = Math.min(it.top - 0.5 * S, Y(9.5));
      centred(ORN[orn], cx, y);
      it.top = y - 1.6 * S;
    } else if (orn === 'Glissando') it.gliss = true;
  }
}
