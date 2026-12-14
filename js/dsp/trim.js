// Finds the sound inside a microphone take: where it starts and where it has
// died away into the room's hiss. Pure; runs in Node for the tests.

// Returns { start, end, peak, floor } in samples (peak and floor as levels).
// start === end means nothing was heard.
export function findSound(x, sr) {
  const hop = Math.max(1, Math.round(sr * 0.01));
  const frames = Math.floor(x.length / hop);
  let peak = 0;
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > peak) peak = Math.abs(x[i]);
  if (frames < 3 || peak < 0.004) return { start: 0, end: 0, peak, floor: 0 };
  const rms = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) s += x[i] * x[i];
    rms[f] = Math.sqrt(s / hop);
  }
  const sorted = Float32Array.from(rms).sort();
  const floor = sorted[Math.floor(frames * 0.1)]; // the quietest tenth is the room
  const top = sorted[frames - 1];
  if (top < floor * 2.5) return { start: 0, end: x.length, peak, floor }; // never quiet: keep it all
  const on = Math.max(top * 0.05, floor * 3);
  const off = Math.max(top * 0.006, floor * 1.6);
  let a = 0;
  while (a < frames && rms[a] < on) a++;
  let b = frames - 1;
  while (b > a && rms[b] < off) b--;
  const start = Math.max(0, a * hop - Math.round(sr * 0.03));
  const end = Math.min(x.length, (b + 1) * hop + Math.round(sr * 0.05));
  return { start, end, peak, floor };
}

// The take cut down to its sound, with the cut ends faded so they do not click.
export function trimTake(x, sr, found = findSound(x, sr)) {
  const out = Float32Array.from(x.subarray(found.start, found.end));
  const fade = Math.min(Math.round(sr * 0.004), out.length >> 1);
  for (let i = 0; i < fade; i++) {
    out[i] *= i / fade;
    out[out.length - 1 - i] *= i / fade;
  }
  return out;
}
