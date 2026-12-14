// Measurement helpers for the tests: FFT with a Hann window, peak finding.

export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

// Power spectrum of x[start..start+N) with a Hann window.
// Returns { pow, binHz, amp(lo, hi) } where amp() gives the amplitude of a sine
// whose energy sits in bins lo..hi.
export function spectrum(x, start, N, sr) {
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  let sw2 = 0;
  for (let i = 0; i < N; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
    re[i] = x[start + i] * w;
    sw2 += w * w;
  }
  fft(re, im);
  const half = N / 2;
  const pow = new Float64Array(half);
  for (let i = 0; i < half; i++) pow[i] = re[i] * re[i] + im[i] * im[i];
  const binHz = sr / N;
  const amp = (lo, hi) => {
    let s = 0;
    for (let i = Math.max(0, lo); i <= Math.min(half - 1, hi); i++) s += pow[i];
    return 2 * Math.sqrt(s / (N * sw2));
  };
  return { pow, binHz, amp, N };
}

// Peaks at least `floorDb` below the strongest are ignored. Returns
// [{ hz, amp, bin }] strongest first.
export function peaks(sp, floorDb = -60) {
  const { pow, binHz } = sp;
  let max = 0;
  for (let i = 0; i < pow.length; i++) if (pow[i] > max) max = pow[i];
  const thr = max * Math.pow(10, floorDb / 10);
  const out = [];
  for (let i = 2; i < pow.length - 2; i++) {
    if (pow[i] < thr || pow[i] < pow[i - 1] || pow[i] <= pow[i + 1]) continue;
    // parabolic fit on log power for the true centre
    const a = Math.log(pow[i - 1] + 1e-300), b = Math.log(pow[i]), c = Math.log(pow[i + 1] + 1e-300);
    const d = (0.5 * (a - c)) / (a - 2 * b + c);
    out.push({ hz: (i + d) * binHz, amp: sp.amp(i - 4, i + 4), bin: i });
  }
  return out.sort((p, q) => q.amp - p.amp);
}

export function rms(x, a, b) {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / (b - a));
}

export function peakAbs(x, a = 0, b = x.length) {
  let m = 0;
  for (let i = a; i < b; i++) {
    const v = Math.abs(x[i]);
    if (v > m) m = v;
  }
  return m;
}
