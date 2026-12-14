// A curve you draw with points: how something changes over the life of a note.
// Drag points, double-click to add or remove one, pick a point to bend the line
// into it or to hold there while the key is down.

import { h, fit, css, knob, button, fmtNum } from './dom.js';
import { shape } from '../dsp/envelope.js';

const PAD = 10;
const REL_W = 54; // strip on the right that shows the release

export class EnvEditor {
  // opts: height, lo, hi, unit, onChange(done), hold (allow a hold point), zero (draw a zero line)
  constructor(opts = {}) {
    this.o = { height: 120, lo: 0, hi: 1, unit: '', hold: true, ...opts };
    this.env = null;
    this.sel = 0;
    this.drag = -1;
    this.tMax = 1;
    this.canvas = h('canvas', {});
    this.info = h('span', { class: 'dim' });
    this.holdBtn = button('Hold here', () => this.toggleHold(), { title: 'While the key is held the curve stops at this point. Let go and it falls away over the release time.' });
    this.bend = knob({ label: 'Bend', min: -1, max: 1, step: 0.02, value: 0, def: 0, narrow: true, title: 'Curve of the line arriving at the selected point', onInput: (v, done) => {
      const p = this.env.points[this.sel];
      if (p) p.c = v;
      this.changed(done);
    } });
    this.rel = knob({ label: 'Release', min: 0.005, max: 8, log: true, value: 0.1, def: 0.1, narrow: true, fmt: (v) => fmtNum(v) + ' s', title: 'How long the sound takes to die away after the key is let go', onInput: (v, done) => {
      this.env.release = v;
      this.changed(done);
    } });
    this.el = h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
      this.canvas,
      h('div', { class: 'row' }, this.o.hold ? this.holdBtn : null, this.info),
      h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' } }, this.bend.el, this.rel.el)
    );
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.down(e));
    c.addEventListener('pointermove', (e) => this.move(e));
    c.addEventListener('pointerup', (e) => this.up(e));
    c.addEventListener('dblclick', (e) => this.dbl(e));
  }

  set(env) {
    this.env = env;
    this.sel = Math.min(this.sel, env.points.length - 1);
    this.fitTime();
    this.rel.set(env.release);
    this.sync();
    this.draw();
  }

  fitTime() {
    const last = this.env.points[this.env.points.length - 1].t;
    const want = Math.max(0.2, last * 1.25);
    const steps = [0.2, 0.5, 1, 2, 4, 8, 15, 30, 60];
    this.tMax = steps.find((s) => s >= want) || 60;
  }

  sync() {
    const p = this.env.points[this.sel];
    if (!p) return;
    this.bend.set(p.c || 0);
    this.holdBtn.classList.toggle('on', this.env.sustain === this.sel);
    this.info.textContent = `point ${this.sel + 1}: ${fmtNum(p.t)} s, ${fmtNum(p.v)}${this.o.unit}`;
  }

  changed(done) {
    this.sync();
    this.draw();
    if (this.o.onChange) this.o.onChange(done);
  }

  toggleHold() {
    this.env.sustain = this.env.sustain === this.sel ? -1 : this.sel;
    this.changed(true);
  }

  // ---- geometry ----
  X(t) {
    return PAD + (t / this.tMax) * (this.w - PAD * 2 - REL_W);
  }
  Y(v) {
    const { lo, hi } = this.o;
    return PAD + (1 - (v - lo) / (hi - lo)) * (this.h - PAD * 2);
  }
  T(x) {
    return Math.max(0, ((x - PAD) / (this.w - PAD * 2 - REL_W)) * this.tMax);
  }
  V(y) {
    const { lo, hi } = this.o;
    return Math.min(hi, Math.max(lo, lo + (1 - (y - PAD) / (this.h - PAD * 2)) * (hi - lo)));
  }

  pos(e) {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  hit(x, y) {
    let best = -1, bd = 12;
    this.env.points.forEach((p, i) => {
      const d = Math.hypot(this.X(p.t) - x, this.Y(p.v) - y);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  }

  down(e) {
    const [x, y] = this.pos(e);
    const i = this.hit(x, y);
    if (i < 0) return;
    this.sel = i;
    this.drag = i;
    this.canvas.setPointerCapture(e.pointerId);
    this.sync();
    this.draw();
  }

  move(e) {
    if (this.drag < 0) return;
    const [x, y] = this.pos(e);
    const pts = this.env.points, i = this.drag;
    const lo = i === 0 ? 0 : pts[i - 1].t + 0.001;
    const hi = i === 0 ? 0 : i < pts.length - 1 ? pts[i + 1].t - 0.001 : 60;
    pts[i].t = Math.min(hi, Math.max(lo, this.T(x)));
    pts[i].v = this.V(y);
    this.changed(false);
  }

  up() {
    if (this.drag < 0) return;
    this.drag = -1;
    this.fitTime();
    this.changed(true);
  }

  dbl(e) {
    const [x, y] = this.pos(e);
    const pts = this.env.points;
    const i = this.hit(x, y);
    if (i > 0 && pts.length > 2) {
      pts.splice(i, 1);
      if (this.env.sustain === i) this.env.sustain = -1;
      else if (this.env.sustain > i) this.env.sustain--;
      this.sel = Math.max(0, i - 1);
    } else if (i < 0 && x < this.w - REL_W) {
      const t = this.T(x);
      let at = pts.findIndex((p) => p.t > t);
      if (at < 0) at = pts.length;
      pts.splice(at, 0, { t, v: this.V(y), c: 0 });
      if (this.env.sustain >= at) this.env.sustain++;
      this.sel = at;
    } else return;
    this.fitTime();
    this.changed(true);
  }

  draw() {
    if (!this.env) return;
    const { ctx, w, h: hh } = fit(this.canvas, this.o.height);
    this.w = w;
    this.h = hh;
    const env = this.env, pts = env.points;
    const line = css('--line'), dim = css('--faint'), acc = css('--accent'), teal = css('--teal');
    ctx.clearRect(0, 0, w, hh);

    // time grid
    ctx.font = '10px -apple-system, sans-serif';
    ctx.fillStyle = dim;
    ctx.strokeStyle = line;
    ctx.lineWidth = 1;
    const tick = this.tMax <= 0.5 ? 0.1 : this.tMax <= 2 ? 0.5 : this.tMax <= 8 ? 2 : 10;
    for (let t = 0; t <= this.tMax + 1e-9; t += tick) {
      const x = Math.round(this.X(t)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, PAD);
      ctx.lineTo(x, hh - PAD);
      ctx.stroke();
      ctx.fillText(fmtNum(t, 1) + 's', x + 2, hh - 1);
    }
    if (this.o.lo < 0) {
      ctx.strokeStyle = dim;
      ctx.beginPath();
      ctx.moveTo(PAD, this.Y(0) + 0.5);
      ctx.lineTo(w - PAD, this.Y(0) + 0.5);
      ctx.stroke();
    }

    const hold = env.sustain;
    const path = (from, to) => {
      ctx.beginPath();
      ctx.moveTo(this.X(pts[from].t), this.Y(pts[from].v));
      for (let i = from + 1; i <= to; i++) {
        const a = pts[i - 1], b = pts[i];
        for (let k = 1; k <= 16; k++) {
          const x = k / 16;
          ctx.lineTo(this.X(a.t + (b.t - a.t) * x), this.Y(a.v + (b.v - a.v) * shape(x, b.c || 0)));
        }
      }
    };
    const live = hold >= 0 ? hold : pts.length - 1;
    // the part that is never reached because of the hold point
    if (live < pts.length - 1) {
      ctx.strokeStyle = line;
      ctx.setLineDash([3, 3]);
      path(live, pts.length - 1);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = acc;
    ctx.lineWidth = 2;
    path(0, live);
    ctx.stroke();

    // held level, then the release
    const rx = w - PAD - REL_W;
    const lv = pts[live].v;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = teal;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(this.X(pts[live].t), this.Y(lv));
    ctx.lineTo(rx, this.Y(lv));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    for (let k = 0; k <= 16; k++) {
      const x = k / 16, y = 1 - x;
      const v = lv * y * y * y;
      const px = rx + x * (REL_W - 4), py = this.Y(this.o.lo < 0 ? lv : v);
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    if (this.o.lo >= 0) ctx.stroke();
    ctx.fillStyle = dim;
    ctx.fillText(this.o.lo >= 0 ? 'release' : '', rx + 4, PAD + 8);
    ctx.strokeStyle = line;
    ctx.beginPath();
    ctx.moveTo(rx + 0.5, PAD);
    ctx.lineTo(rx + 0.5, hh - PAD);
    ctx.stroke();

    pts.forEach((p, i) => {
      const x = this.X(p.t), y = this.Y(p.v);
      ctx.beginPath();
      ctx.arc(x, y, i === this.sel ? 5.5 : 4, 0, Math.PI * 2);
      ctx.fillStyle = i === hold ? teal : i > live ? line : acc;
      ctx.fill();
      if (i === this.sel) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    });
  }
}
