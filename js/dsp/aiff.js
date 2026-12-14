// Reads AIFF / AIFF-C sound files (the Mac's own format, which the browser's
// decoder does not handle). Plain 8/16/24/32-bit samples, big- or little-endian,
// and 32-bit float. Returns { channels: [Float32Array], sampleRate } or null.

function extended(view, o) {
  // 80-bit IEEE float, as AIFF stores the sample rate
  const exp = ((view.getUint8(o) & 0x7f) << 8) | view.getUint8(o + 1);
  const hi = view.getUint32(o + 2), lo = view.getUint32(o + 6);
  if (!exp && !hi && !lo) return 0;
  return (hi * Math.pow(2, exp - 16383 - 31) + lo * Math.pow(2, exp - 16383 - 63)) * (view.getUint8(o) & 0x80 ? -1 : 1);
}

export function parseAiff(buffer) {
  const v = new DataView(buffer);
  const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (v.byteLength < 12 || tag(0) !== 'FORM') return null;
  const kind = tag(8);
  if (kind !== 'AIFF' && kind !== 'AIFC') return null;
  let ch = 0, frames = 0, bits = 0, rate = 0, comp = 'NONE', data = -1, dataLen = 0;
  for (let o = 12; o + 8 <= v.byteLength; ) {
    const id = tag(o), size = v.getUint32(o + 4);
    if (id === 'COMM') {
      ch = v.getUint16(o + 8);
      frames = v.getUint32(o + 10);
      bits = v.getUint16(o + 14);
      rate = extended(v, o + 16);
      if (kind === 'AIFC' && size >= 22) comp = tag(o + 26);
    } else if (id === 'SSND') {
      const offset = v.getUint32(o + 8);
      data = o + 16 + offset;
      dataLen = size - 8 - offset;
    }
    o += 8 + size + (size & 1);
  }
  if (!ch || !rate || data < 0) return null;
  const little = comp === 'sowt';
  const float = comp === 'fl32' || comp === 'FL32';
  if (!(comp === 'NONE' || comp === 'twos' || little || float)) return null;
  const bytes = Math.ceil(bits / 8);
  const n = Math.min(frames, Math.floor(Math.min(dataLen, v.byteLength - data) / (bytes * ch)));
  const channels = Array.from({ length: ch }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const o = data + (i * ch + c) * bytes;
      let s;
      if (float) s = v.getFloat32(o, false);
      else if (bytes === 1) s = v.getInt8(o) / 128;
      else if (bytes === 2) s = v.getInt16(o, little) / 32768;
      else if (bytes === 3) {
        const b0 = v.getUint8(o), b1 = v.getUint8(o + 1), b2 = v.getUint8(o + 2);
        const u = little ? (b2 << 16) | (b1 << 8) | b0 : (b0 << 16) | (b1 << 8) | b2;
        s = (u & 0x800000 ? u - 0x1000000 : u) / 8388608;
      } else s = v.getInt32(o, little) / 2147483648;
      channels[c][i] = s;
    }
  }
  return { channels, sampleRate: rate };
}
