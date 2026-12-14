// 16-bit stereo WAV encoder. Returns a Uint8Array.
export function encodeWav(L, R, sr) {
  const n = L.length;
  const buf = new ArrayBuffer(44 + n * 4);
  const dv = new DataView(buf);
  const str = (o, s) => {
    for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  dv.setUint32(4, 36 + n * 4, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 2, true);
  dv.setUint32(24, sr, true);
  dv.setUint32(28, sr * 4, true);
  dv.setUint16(32, 4, true);
  dv.setUint16(34, 16, true);
  str(36, 'data');
  dv.setUint32(40, n * 4, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    let a = L[i], b = R[i];
    a = a < -1 ? -1 : a > 1 ? 1 : a;
    b = b < -1 ? -1 : b > 1 ? 1 : b;
    dv.setInt16(o, Math.round(a * 32767), true);
    dv.setInt16(o + 2, Math.round(b * 32767), true);
    o += 4;
  }
  return new Uint8Array(buf);
}
