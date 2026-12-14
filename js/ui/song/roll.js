// The piano roll: pitch up the side, time along the top.

import { h, fit, css } from '../dom.js';
import { PPQ, measureTicks, beatTicks, totalTicks, inScale, pitchName } from '../../model/song.js';
import { isKit, kitRows } from '../../dsp/samples.js';

export const TRACK_COLORS = ['#f0a63a', '#5cc8c0', '#b48cf2', '#ef6f6c', '#7fc97f', '#6ba6ff', '#f28cc0', '#d9d36a'];
export const trackColor = (i) => TRACK_COLORS[i % TRACK_COLORS.length];

const KEYS = 52; // piano strip on the left
const KIT_KEYS = 176; // on a drum-kit track: the names of its instruments
const KIT_ROW = 22; // and the height of each one's row
const RULER = 28; // measure numbers on top
const VEL = 56; // loudness lane at the bottom
const EDGE = 6; // px at a note's right edge that resizes it
const BLACK = [1, 3, 6, 8, 10];

export class Roll {
  constructor(app) {
    this.app = app;
    this.ppt = 0.1; // pixels per tick
    this.rowH = 13;
    this.sx = 0;
    this.syPiano = -1;
    this.syKit = -1;
    this.rows = null;
    this.kw = KEYS;
    this.rh = this.rowH;
    this.drag = null;
    this.dirty = true;
    this.canvas = h('canvas', {});
    this.el = h('div', { class: 'roll-wrap' }, this.canvas);
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.down(e));
    c.addEventListener('pointermove', (e) => this.move(e));
    c.addEventListener('pointerup', (e) => this.up(e));
    c.addEventListener('dblclick', (e) => this.dbl(e));
    c.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    new ResizeObserver(() => (this.dirty = true)).observe(this.el);
  }

  get song() {
    return this.app.song;
  }
  get ed() {
    return this.app.editor;
  }

  // A drum-kit track is shown as a grid: one named row for each instrument of
  // the kit, in place of the piano keys. This works out which it is, and is
  // called before anything is drawn or clicked.
  layout() {
    const tr = this.ed.tr;
    let rows = null;
    if (tr && isKit(tr.sound)) {
      rows = kitRows(tr.sound);
      const have = new Set(rows.map((r) => r.key));
      // a note on a key the kit has no instrument for still gets a row
      for (const n of tr.notes) {
        if (have.has(n.pitch)) continue;
        have.add(n.pitch);
        rows.push({ key: n.pitch, name: pitchName(n.pitch) + ' (no instrument)', held: true, stray: true });
      }
      rows.sort((a, b) => a.key - b.key);
    }
    this.rows = rows;
    this.rowIx = rows ? new Map(rows.map((r, i) => [r.key, i])) : null;
    this.kw = rows ? KIT_KEYS : KEYS;
    this.rh = rows ? KIT_ROW : this.rowH;
  }
  get sy() {
    return this.rows ? this.syKit : this.syPiano;
  }
  set sy(v) {
    if (this.rows) this.syKit = v;
    else this.syPiano = v;
  }
  get nRows() {
    return this.rows ? this.rows.length : 128;
  }
  rowOf(pitch) {
    return this.rows ? this.rows[this.rowIx.get(pitch)] || null : null;
  }
  // a single strike (drawn as a block one step wide) and not a held note
  isHit(n) {
    const r = this.rowOf(n.pitch);
    return !!r && !r.held;
  }
  hitW() {
    return Math.max(6, Math.min(18, this.snapSize() * this.ppt - 2));
  }

  // ---- geometry ----
  X(tick) {
    return this.kw + tick * this.ppt - this.sx;
  }
  Y(pitch) {
    if (this.rows) {
      const i = this.rowIx.get(pitch);
      return i == null ? -9999 : RULER + (this.rows.length - 1 - i) * this.rh - this.sy;
    }
    return RULER + (127 - pitch) * this.rh - this.sy;
  }
  tickAt(x) {
    return (x - this.kw + this.sx) / this.ppt;
  }
  pitchAt(y) {
    const r = Math.floor((y - RULER + this.sy) / this.rh);
    if (this.rows) {
      const row = this.rows[this.rows.length - 1 - r];
      return row ? row.key : -1;
    }
    return 127 - r;
  }
  get gridH() {
    return this.h - RULER - VEL;
  }

  snapSize() {
    return Math.min(this.ed.dur, beatTicks(this.song));
  }
  snap(tick, e, floor = false) {
    if (e && e.altKey) return Math.max(0, Math.round(tick));
    const g = this.snapSize();
    return Math.max(0, (floor ? Math.floor(tick / g) : Math.round(tick / g)) * g);
  }

  clamp() {
    const maxX = Math.max(0, (totalTicks(this.song) + measureTicks(this.song)) * this.ppt - (this.w - this.kw) * 0.5);
    this.sx = Math.max(0, Math.min(maxX, this.sx));
    this.sy = Math.max(0, Math.min(this.nRows * this.rh - this.gridH, this.sy));
  }

  // Keep the cursor (and optionally a pitch) on screen.
  reveal(tick, pitch = null) {
    if (!this.w) return;
    this.layout();
    const x = this.X(tick);
    const margin = 60;
    if (x < this.kw + 20) this.sx += x - this.kw - margin;
    else if (x > this.w - 40) this.sx += x - (this.w - margin * 3);
    if (pitch != null && this.Y(pitch) > -9000) {
      const y = this.Y(pitch);
      if (y < RULER + this.rh * 2) this.sy += y - RULER - this.gridH * 0.3;
      else if (y > RULER + this.gridH - this.rh * 3) this.sy += y - (RULER + this.gridH * 0.7);
    }
    this.clamp();
    this.dirty = true;
  }

  zoom(factor, anchorX = null) {
    const ax = anchorX != null ? anchorX : this.X(this.ed.tick);
    const t = this.tickAt(ax);
    this.ppt = Math.max(0.012, Math.min(1.2, this.ppt * factor));
    this.sx = t * this.ppt - (ax - this.kw);
    this.clamp();
    this.dirty = true;
  }
  zoomReset() {
    const t = this.ed.tick;
    this.ppt = 0.1;
    this.sx = Math.max(0, t * this.ppt - (this.w - this.kw) / 3);
    this.clamp();
    this.dirty = true;
  }

  // ---- pointer ----
  pos(e) {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  noteAt(x, y) {
    const tr = this.ed.tr;
    if (y < RULER || y > RULER + this.gridH || x < this.kw) return null;
    const pitch = this.pitchAt(y), tick = this.tickAt(x);
    let hit = null;
    const hw = this.rows ? this.hitW() : 0;
    for (const n of tr.notes) {
      if (n.pitch !== pitch) continue;
      if (this.isHit(n)) {
        const nx = this.X(n.tick);
        if (x >= nx - 2 && x <= nx + hw + 2) hit = n;
      } else if (tick >= n.tick && tick <= n.tick + n.dur) hit = n; // topmost = last drawn
    }
    return hit;
  }

  down(e) {
    const [x, y] = this.pos(e);
    const ed = this.ed, app = this.app;
    this.layout();
    this.canvas.setPointerCapture(e.pointerId);
    if (x < this.kw && y > RULER && y < RULER + this.gridH) {
      const p = this.pitchAt(y);
      this.drag = { type: 'key', pitch: p };
      if (p >= 0) app.perfNote(true, p, 0.8, { write: false });
      return;
    }
    if (y < RULER) {
      const t = this.snap(this.tickAt(x), e);
      if (e.shiftKey) {
        const mt = measureTicks(this.song);
        this.drag = { type: 'loop', from: Math.floor(this.tickAt(x) / mt) * mt };
      } else {
        ed.click(t);
        app.afterEdit({ commit: false });
      }
      return;
    }
    if (y > RULER + this.gridH) {
      this.drag = { type: 'vel', changed: false };
      this.setVel(x, y);
      return;
    }
    const n = this.noteAt(x, y);
    if (n) {
      if (e.shiftKey) {
        if (ed.sel.has(n.id)) ed.sel.delete(n.id);
        else ed.sel.add(n.id);
      } else if (!ed.sel.has(n.id)) {
        ed.sel = new Set([n.id]);
      }
      ed.anchor = null;
      ed.tick = n.tick;
      ed.lastPitch = n.pitch;
      const notes = ed.selected();
      const resize = !this.isHit(n) && x > this.X(n.tick + n.dur) - EDGE && n.dur * this.ppt > EDGE * 2;
      this.drag = { type: resize ? 'resize' : 'move', x, y, notes, orig: notes.map((m) => ({ tick: m.tick, pitch: m.pitch, dur: m.dur })), changed: false, lastPitch: 0 };
      ed.hear([n]);
      app.afterEdit({ commit: false });
      return;
    }
    this.drag = { type: 'empty', x, y, moved: false, add: e.shiftKey };
  }

  move(e) {
    const [x, y] = this.pos(e);
    const d = this.drag;
    this.layout();
    this.hoverCursor(x, y);
    if (!d) return;
    const ed = this.ed;
    if (d.type === 'key') {
      const p = this.pitchAt(y);
      if (p !== d.pitch) {
        if (d.pitch >= 0) this.app.perfNote(false, d.pitch);
        d.pitch = p;
        if (p >= 0) this.app.perfNote(true, p, 0.8, { write: false });
      }
    } else if (d.type === 'loop') {
      const mt = measureTicks(this.song);
      const to = Math.max(d.from + mt, Math.ceil(this.tickAt(x) / mt) * mt);
      this.song.loop = { from: d.from, to };
      d.changed = true;
    } else if (d.type === 'vel') {
      this.setVel(x, y);
    } else if (d.type === 'move') {
      const g = e.altKey ? 1 : this.snapSize();
      const dTick = Math.round((x - d.x) / this.ppt / g) * g;
      const dPitch = -Math.round((y - d.y) / this.rh);
      d.notes.forEach((n, i) => {
        n.tick = d.orig[i].tick;
        n.pitch = d.orig[i].pitch;
      });
      if (this.rows && (dTick || dPitch)) {
        // on a kit, up and down go from one instrument to the next
        ed.nudge(d.notes, dTick, 0);
        const last = this.rows.length - 1;
        for (const n of d.notes) {
          const i = this.rowIx.get(n.pitch);
          if (i != null) n.pitch = this.rows[Math.max(0, Math.min(last, i + dPitch))].key;
        }
      }
      if (dTick || dPitch) {
        if (!this.rows) ed.nudge(d.notes, dTick, dPitch);
        d.changed = true;
        if (dPitch !== d.lastPitch) {
          d.lastPitch = dPitch;
          ed.hear(d.notes.slice(0, 4));
          this.app.playHeard();
        }
      }
      ed.tick = Math.min(...d.notes.map((n) => n.tick));
    } else if (d.type === 'resize') {
      const g = e.altKey ? 1 : this.snapSize();
      const dDur = Math.round((x - d.x) / this.ppt / g) * g;
      d.notes.forEach((n, i) => (n.dur = Math.max(e.altKey ? 15 : Math.min(g, d.orig[i].dur), d.orig[i].dur + dDur)));
      d.changed = d.changed || dDur !== 0;
    } else if (d.type === 'empty') {
      if (Math.hypot(x - d.x, y - d.y) > 4) d.moved = true;
      if (d.moved) {
        d.x2 = x;
        d.y2 = y;
        const t0 = this.tickAt(Math.min(d.x, x)), t1 = this.tickAt(Math.max(d.x, x));
        const y0 = Math.min(d.y, y), y1 = Math.max(d.y, y);
        if (!d.add) ed.sel.clear();
        for (const n of ed.tr.notes) {
          const ny = this.Y(n.pitch);
          if (n.tick < t1 && n.tick + n.dur > t0 && ny + this.rh > y0 && ny < y1) ed.sel.add(n.id);
        }
        ed.anchor = null;
      }
    }
    this.dirty = true;
  }

  up(e) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    const [x] = this.pos(e);
    const ed = this.ed, app = this.app;
    this.layout();
    if (d.type === 'key') {
      if (d.pitch >= 0) app.perfNote(false, d.pitch);
    } else if (d.type === 'empty' && !d.moved && this.rows) {
      // on a kit one click puts a strike in the square (a second click on it picks it up, two take it away)
      const pitch = this.pitchAt(d.y), tick = this.snap(this.tickAt(x), e, true), row = this.rowOf(pitch);
      if (row) {
        ed.draw(pitch, tick, row.held ? ed.dur : Math.min(ed.dur, this.snapSize()));
        app.afterEdit({ commit: true });
      } else {
        ed.click(tick);
        app.afterEdit({ commit: false });
      }
    } else if (d.type === 'empty' && !d.moved) {
      ed.click(this.snap(this.tickAt(x), e, true));
      app.afterEdit({ commit: false });
    } else if (d.type === 'move' || d.type === 'resize' || d.type === 'vel' || d.type === 'loop') {
      if (d.type === 'move') for (const t of this.song.tracks) ed.sortNotes(t);
      app.afterEdit({ commit: !!d.changed });
    } else app.afterEdit({ commit: false });
    this.dirty = true;
  }

  dbl(e) {
    const [x, y] = this.pos(e);
    this.layout();
    if (x < this.kw || y < RULER || y > RULER + this.gridH) return;
    const ed = this.ed;
    const n = this.noteAt(x, y);
    if (n) ed.remove([n]);
    else if (this.rows) return; // on a kit a single click has already put the strike in
    else ed.draw(this.pitchAt(y), this.snap(this.tickAt(x), e, true));
    this.app.afterEdit({ commit: true });
  }

  setVel(x, y) {
    const ed = this.ed;
    const tick = this.tickAt(x);
    let best = null, bd = 10 / this.ppt;
    for (const n of ed.tr.notes) {
      const dd = Math.abs(n.tick - tick);
      if (dd < bd) {
        bd = dd;
        best = n;
      }
    }
    if (!best) return;
    const v = Math.max(0.02, Math.min(1, 1 - (y - (this.h - VEL) - 6) / (VEL - 10)));
    const group = ed.sel.has(best.id) ? ed.selected() : ed.tr.notes.filter((n) => n.tick === best.tick);
    for (const n of group) n.vel = v;
    this.drag.changed = true;
    this.dirty = true;
  }

  hoverCursor(x, y) {
    let c = 'default';
    if (y > RULER && y < RULER + this.gridH && x > this.kw) {
      const n = this.noteAt(x, y);
      if (n) c = !this.isHit(n) && x > this.X(n.tick + n.dur) - EDGE && n.dur * this.ppt > EDGE * 2 ? 'ew-resize' : 'grab';
      else if (this.rows) c = 'pointer';
    } else if (y >= RULER + this.gridH) c = 'ns-resize';
    else if (y < RULER) c = 'text';
    this.canvas.style.cursor = c;
  }

  wheel(e) {
    e.preventDefault();
    this.layout();
    if (e.ctrlKey || e.metaKey) {
      this.zoom(Math.exp(-e.deltaY * 0.01), this.pos(e)[0]);
    } else {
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
    this.layout();
    const KEYS = this.kw, rows = this.rows, rh = this.rh; // the left strip is wider on a kit
    if (this.sy < 0) this.sy = rows ? Math.max(0, rows.length * rh - this.gridH) : (127 - 66) * rh - this.gridH / 2;
    this.clamp();
    const song = this.song, ed = this.ed, app = this.app;
    const mt = measureTicks(song), bt = beatTicks(song), total = totalTicks(song);
    const gridBottom = RULER + this.gridH;
    const C = { bg: css('--bg'), panel: css('--panel'), raised: css('--raised'), line: css('--line'), dim: css('--dim'), faint: css('--faint'), text: css('--text'), acc: css('--accent'), teal: css('--teal') };
    ctx.clearRect(0, 0, w, hh);
    ctx.save();
    ctx.beginPath();
    ctx.rect(KEYS, RULER, w - KEYS, this.gridH);
    ctx.clip();

    // rows
    if (rows) {
      rows.forEach((r, i) => {
        const y = this.Y(r.key);
        if (y > gridBottom || y + rh < RULER) return;
        ctx.fillStyle = i % 2 ? '#191b21' : '#1c1f26';
        ctx.fillRect(KEYS, y, w, rh);
        ctx.fillStyle = '#2b2f39';
        ctx.fillRect(KEYS, y + rh - 1, w, 1);
      });
    }
    const pTop = rows ? -1 : Math.min(127, this.pitchAt(RULER)), pBot = rows ? 0 : Math.max(0, this.pitchAt(gridBottom));
    for (let p = pBot; p <= pTop; p++) {
      const y = this.Y(p);
      const pc = p % 12;
      ctx.fillStyle = !inScale(song.key, p) ? '#121317' : BLACK.includes(pc) ? '#191b21' : '#1c1f26';
      ctx.fillRect(KEYS, y, w, this.rowH);
      if (pc === song.key.tonic) {
        ctx.fillStyle = 'rgba(240,166,58,0.05)';
        ctx.fillRect(KEYS, y, w, this.rowH);
      }
      ctx.fillStyle = pc === 0 ? '#3a4050' : '#22252d';
      ctx.fillRect(KEYS, y + this.rowH - 1, w, 1);
    }
    // beyond the end of the song
    const endX = this.X(total);
    if (endX < w) {
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(Math.max(KEYS, endX), RULER, w, this.gridH);
    }
    // vertical lines: snap grid, beats, measures
    const t0 = Math.max(0, this.tickAt(KEYS)), t1 = this.tickAt(w);
    const g = this.snapSize();
    const lines = (step, color) => {
      if (step * this.ppt < 5) return;
      ctx.fillStyle = color;
      for (let t = Math.floor(t0 / step) * step; t <= t1; t += step) ctx.fillRect(Math.round(this.X(t)), RULER, 1, this.gridH);
    };
    lines(g, '#20232a');
    lines(bt, '#2b2f39');
    lines(mt, '#474d5e');

    // loop region
    if (song.loop) {
      ctx.fillStyle = app.transport.loopOn ? 'rgba(92,200,192,0.10)' : 'rgba(92,200,192,0.04)';
      ctx.fillRect(this.X(song.loop.from), RULER, (song.loop.to - song.loop.from) * this.ppt, this.gridH);
    }
    // cursor band: where the next note will go and how long it will be
    ctx.fillStyle = 'rgba(240,166,58,0.09)';
    ctx.fillRect(this.X(ed.tick), RULER, Math.max(2, ed.dur * this.ppt), this.gridH);

    // notes: other tracks faint, the current track solid
    const hw = rows ? this.hitW() : 0;
    const drawNote = (n, color, alpha, selected, dashed) => {
      const x = this.X(n.tick), y = this.Y(n.pitch), nw = Math.max(2, n.dur * this.ppt - 1);
      if (x > w || x + Math.max(nw, hw) < KEYS || y > gridBottom || y + rh < RULER) return;
      if (rows && this.isHit(n)) {
        // a strike: one block, taller and brighter the harder it is struck
        const hgt = Math.round((rh - 6) * (0.45 + 0.55 * n.vel));
        ctx.globalAlpha = alpha * (0.5 + 0.5 * n.vel);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect(x, y + rh - 3 - hgt, hw, hgt, 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        if (selected) {
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.roundRect(x - 0.5, y + 2.5, hw + 1, rh - 5, 2);
          ctx.stroke();
        }
        return;
      }
      const sounding = Math.max(2, nw * (n.gate || 1));
      ctx.globalAlpha = alpha * (0.45 + 0.55 * n.vel);
      if (dashed) {
        ctx.strokeStyle = color;
        ctx.setLineDash([3, 2]);
        ctx.strokeRect(x + 0.5, y + 1.5, nw, rh - 3);
        ctx.setLineDash([]);
        ctx.globalAlpha = alpha * 0.35;
      }
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(x, y + 1, sounding, rh - 2, 2);
      ctx.fill();
      if (sounding < nw) {
        ctx.globalAlpha *= 0.3;
        ctx.fillRect(x + sounding, y + 3, nw - sounding, rh - 6);
      }
      ctx.globalAlpha = 1;
      if (selected) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(x + 0.5, y + 1.5, nw - 1, rh - 3, 2);
        ctx.stroke();
      }
    };
    song.tracks.forEach((t, i) => {
      // other tracks show faintly behind, but a kit's keys are instruments, not pitches
      if (i === ed.track || t.hidden || rows || isKit(t.sound)) return;
      for (const n of t.notes) drawNote(n, trackColor(i), ed.sel.has(n.id) ? 0.8 : 0.28, ed.sel.has(n.id));
    });
    for (const n of ed.tr.notes) drawNote(n, trackColor(ed.track), 1, ed.sel.has(n.id));
    if (app.take) for (const n of app.take.notes) drawNote(n, C.teal, 1, false, true);

    // marquee
    const d = this.drag;
    if (d && d.type === 'empty' && d.moved) {
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 1;
      ctx.fillRect(d.x, d.y, d.x2 - d.x, d.y2 - d.y);
      ctx.strokeRect(d.x + 0.5, d.y + 0.5, d.x2 - d.x, d.y2 - d.y);
    }
    // cursor line
    ctx.fillStyle = C.acc;
    ctx.fillRect(Math.round(this.X(ed.tick)), RULER, 2, this.gridH);
    ctx.restore();

    // ---- velocity lane ----
    ctx.fillStyle = C.panel;
    ctx.fillRect(0, gridBottom, w, VEL);
    ctx.fillStyle = C.line;
    ctx.fillRect(0, gridBottom, w, 1);
    ctx.save();
    ctx.beginPath();
    ctx.rect(KEYS, gridBottom, w - KEYS, VEL);
    ctx.clip();
    for (const n of ed.tr.notes) {
      const x = this.X(n.tick);
      if (x < KEYS - 4 || x > w) continue;
      const bh = n.vel * (VEL - 10);
      ctx.fillStyle = ed.sel.has(n.id) ? '#fff' : trackColor(ed.track);
      ctx.fillRect(x, hh - 4 - bh, 3, bh);
      ctx.fillRect(x - 2, hh - 4 - bh - 2, 7, 3);
    }
    ctx.restore();
    ctx.fillStyle = C.faint;
    ctx.font = '10px -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('Loudness', 4, gridBottom + 14);

    // ---- ruler ----
    ctx.fillStyle = C.panel;
    ctx.fillRect(0, 0, w, RULER);
    ctx.save();
    ctx.beginPath();
    ctx.rect(KEYS, 0, w - KEYS, RULER);
    ctx.clip();
    if (song.loop) {
      ctx.fillStyle = app.transport.loopOn ? C.teal : '#3a5a58';
      ctx.fillRect(this.X(song.loop.from), RULER - 5, (song.loop.to - song.loop.from) * this.ppt, 5);
    }
    const every = mt * this.ppt >= 34 ? 1 : mt * this.ppt >= 12 ? 4 : 16;
    ctx.font = '11px -apple-system, sans-serif';
    for (let m = Math.floor(t0 / mt); m * mt <= t1; m++) {
      const x = Math.round(this.X(m * mt));
      ctx.fillStyle = C.line;
      ctx.fillRect(x, 10, 1, RULER - 10);
      if (m % every === 0) {
        ctx.fillStyle = m < song.measures ? C.dim : C.faint;
        ctx.fillText(String(m + 1), x + 4, 21);
      }
      if (bt * this.ppt >= 12) {
        ctx.fillStyle = C.line;
        for (let b = 1; b < mt / bt; b++) ctx.fillRect(Math.round(this.X(m * mt + b * bt)), RULER - 6, 1, 6);
      }
    }
    ctx.font = '10px -apple-system, sans-serif';
    for (const mk of song.markers) {
      ctx.fillStyle = C.teal;
      ctx.fillText(mk.text, this.X(mk.tick) + 4, 9);
    }
    for (const t of song.tempos) {
      if (t.tick === 0) continue;
      ctx.fillStyle = C.acc;
      ctx.fillText('♩=' + Math.round(t.bpm), this.X(t.tick) + 20, 21);
    }
    // cursor head
    const cx = Math.round(this.X(ed.tick)) + 1;
    ctx.fillStyle = C.acc;
    ctx.beginPath();
    ctx.moveTo(cx - 5, RULER - 8);
    ctx.lineTo(cx + 5, RULER - 8);
    ctx.lineTo(cx, RULER);
    ctx.fill();
    ctx.restore();

    // ---- playhead ----
    if (app.transport.playing) {
      const pt = app.transport.positionTick();
      if (pt >= 0) {
        let px = this.X(pt);
        if (px > w - 30 || px < KEYS) {
          this.sx = Math.max(0, pt * this.ppt - 40);
          this.clamp();
          px = this.X(pt);
        }
        ctx.fillStyle = '#fff';
        ctx.fillRect(Math.round(px), 0, 1.5, gridBottom);
      }
    }

    // ---- piano strip ----
    ctx.fillStyle = C.panel;
    ctx.fillRect(0, 0, KEYS, RULER);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, RULER, KEYS, this.gridH);
    ctx.clip();
    ctx.font = '10px -apple-system, sans-serif';
    if (rows) {
      ctx.font = '12px -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      rows.forEach((r, i) => {
        const y = this.Y(r.key);
        if (y > gridBottom || y + rh < RULER) return;
        const lit = app.sounding.has(r.key);
        ctx.fillStyle = lit ? C.acc : i % 2 ? C.panel : C.raised;
        ctx.fillRect(0, y, KEYS - 1, rh - 1);
        ctx.fillStyle = lit ? '#000' : r.stray ? C.faint : C.text;
        let name = r.name;
        while (name.length > 4 && ctx.measureText(name).width > KEYS - 16) name = name.slice(0, -2).trimEnd() + '…';
        ctx.fillText(name, 8, y + rh / 2);
      });
      ctx.textBaseline = 'alphabetic';
    }
    for (let p = pBot; p <= pTop; p++) {
      const y = this.Y(p);
      const black = BLACK.includes(p % 12);
      const lit = app.sounding.has(p);
      ctx.fillStyle = lit ? C.acc : black ? '#16171b' : '#dedbd3';
      ctx.fillRect(0, y, black ? KEYS * 0.62 : KEYS - 1, this.rowH - 1);
      if (p % 12 === 0 && this.rowH >= 9) {
        ctx.fillStyle = '#6d695f';
        ctx.fillText(pitchName(p), KEYS - 24, y + this.rowH - 3);
      }
    }
    ctx.restore();
    ctx.fillStyle = C.line;
    ctx.fillRect(KEYS - 1, 0, 1, hh);
    ctx.fillRect(0, RULER - 1, w, 1);
    this.dirty = false;
  }
}

export { PPQ };
