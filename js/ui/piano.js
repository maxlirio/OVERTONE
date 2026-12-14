// The piano docked at the bottom, and the computer-keyboard piano.

import { h, fit, css } from './dom.js';

const BLACK = [1, 3, 6, 8, 10];
const isBlack = (p) => BLACK.includes(((p % 12) + 12) % 12);

// Home row = white keys, row above = black keys (the usual layout).
export const KEY_PIANO = { A: 0, W: 1, S: 2, E: 3, D: 4, F: 5, T: 6, G: 7, Y: 8, H: 9, U: 10, J: 11, K: 12, O: 13, L: 14, P: 15, ';': 16 };

export class Piano {
  // onDown(pitch, vel), onUp(pitch)
  constructor({ onDown, onUp, lo = 36, hi = 96 }) {
    this.lo = lo;
    this.hi = hi;
    this.onDown = onDown;
    this.onUp = onUp;
    this.active = new Map(); // pitch -> colour
    this.keyBase = 60; // pitch of the "A" key
    this.showKeys = false;
    this.pressed = null;
    this.canvas = h('canvas', {});
    this.el = h('div', { class: 'piano' }, this.canvas);
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.press(e);
    });
    c.addEventListener('pointermove', (e) => this.pressed != null && this.press(e));
    const release = () => {
      if (this.pressed != null) this.onUp(this.pressed);
      this.pressed = null;
    };
    c.addEventListener('pointerup', release);
    c.addEventListener('pointercancel', release);
    new ResizeObserver(() => this.draw()).observe(this.el);
  }

  whites() {
    const out = [];
    for (let p = this.lo; p <= this.hi; p++) if (!isBlack(p)) out.push(p);
    return out;
  }

  press(e) {
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const whites = this.whites();
    const ww = r.width / whites.length;
    let pitch = whites[Math.max(0, Math.min(whites.length - 1, Math.floor(x / ww)))];
    if (y < r.height * 0.62) {
      // a black key sits on the boundary between two whites
      const i = Math.round(x / ww);
      const left = whites[i - 1];
      if (left != null && isBlack(left + 1) && left + 1 <= this.hi && Math.abs(x - i * ww) < ww * 0.32) pitch = left + 1;
    }
    if (pitch === this.pressed) return;
    if (this.pressed != null) this.onUp(this.pressed);
    this.pressed = pitch;
    this.onDown(pitch, Math.max(0.3, Math.min(1, 0.35 + (y / r.height) * 0.75)));
  }

  light(pitch, on, color) {
    if (on) this.active.set(pitch, color || css('--accent'));
    else this.active.delete(pitch);
    this.draw();
  }

  clearLights() {
    this.active.clear();
    this.draw();
  }

  draw() {
    if (!this.el.clientWidth) return;
    const { ctx, w, h: hh } = fit(this.canvas);
    const whites = this.whites();
    const ww = w / whites.length;
    const letter = {};
    if (this.showKeys) for (const [k, off] of Object.entries(KEY_PIANO)) letter[this.keyBase + off] = k;
    ctx.clearRect(0, 0, w, hh);
    ctx.font = '10px -apple-system, sans-serif';
    ctx.textAlign = 'center';
    whites.forEach((p, i) => {
      const x = i * ww;
      ctx.fillStyle = this.active.get(p) || '#e9e6df';
      ctx.fillRect(x + 0.5, 0, ww - 1, hh - 1);
      if (p % 12 === 0) {
        ctx.fillStyle = '#7a756b';
        ctx.fillText('C' + (p / 12 - 1), x + ww / 2, hh - 5);
      }
      if (letter[p]) {
        ctx.fillStyle = '#b3541e';
        ctx.fillText(letter[p], x + ww / 2, hh - 18);
      }
    });
    whites.forEach((p, i) => {
      const b = p + 1;
      if (!isBlack(b) || b > this.hi) return;
      const x = (i + 1) * ww - ww * 0.3;
      ctx.fillStyle = this.active.get(b) || '#17181c';
      ctx.fillRect(x, 0, ww * 0.6, hh * 0.62);
      if (letter[b]) {
        ctx.fillStyle = '#f0a63a';
        ctx.fillText(letter[b], x + ww * 0.3, hh * 0.62 - 6);
      }
    });
  }
}
