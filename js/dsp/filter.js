// State-variable filter (trapezoidal / zero-delay-feedback form). Stable under
// fast cutoff changes, which the filter envelope needs.

export const FILTER_TYPES = ['lowpass', 'highpass', 'bandpass'];

export class SVF {
  constructor() {
    this.ic1 = 0;
    this.ic2 = 0;
    this.a1 = 0;
    this.a2 = 0;
    this.a3 = 0;
    this.k = 1;
    this.mode = 0;
  }

  reset() {
    this.ic1 = 0;
    this.ic2 = 0;
  }

  set(type, fc, q, sr) {
    this.mode = type === 'highpass' ? 1 : type === 'bandpass' ? 2 : 0;
    const f = Math.min(Math.max(fc, 10), sr * 0.49);
    const g = Math.tan((Math.PI * f) / sr);
    const k = (this.k = 1 / Math.max(q, 0.05));
    this.a1 = 1 / (1 + g * (g + k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }

  process(x) {
    const v3 = x - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    if (this.mode === 0) return v2;
    if (this.mode === 1) return x - this.k * v1 - v2;
    return this.k * v1;
  }
}
