// Write .npy / .npz (uncompressed zip, "stored" entries) readable by numpy.load and by lib/npy.js.
// Only what the dataset export needs: float32 arrays and '<U' unicode arrays, no zip64.

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

export function crc32(u8) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/** .npy bytes (format 1.0) for C-ordered raw `bytes` with numpy dtype string `descr`. */
export function npy(descr, shape, bytes) {
  const dims = shape.length === 1 ? `(${shape[0]},)` : `(${shape.join(', ')})`;
  let header = `{'descr': '${descr}', 'fortran_order': False, 'shape': ${dims}, }`;
  header += ' '.repeat((64 - ((10 + header.length + 1) % 64)) % 64) + '\n'; // total header length multiple of 64
  const out = new Uint8Array(10 + header.length + bytes.length);
  out.set([0x93, 0x4E, 0x55, 0x4D, 0x50, 0x59, 1, 0, header.length & 255, header.length >> 8]);
  out.set(new TextEncoder().encode(header), 10);
  out.set(bytes, 10 + header.length);
  return out;
}

export const npyFloat32 = (shape, f32) => npy('<f4', shape, new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength));

/** String array as '<U{maxlen}' (UTF-32LE, zero padded). */
export function npyUnicode(strings) {
  const chars = strings.map(s => [...s]);
  const width = Math.max(1, ...chars.map(c => c.length));
  const bytes = new Uint8Array(strings.length * width * 4);
  const dv = new DataView(bytes.buffer);
  chars.forEach((c, i) => c.forEach((ch, j) => dv.setUint32((i * width + j) * 4, ch.codePointAt(0), true)));
  return npy(`<U${width}`, [strings.length], bytes);
}

/** Zip with stored entries: files = [{name, data: Uint8Array}] -> Uint8Array. */
export function zipStore(files) {
  const names = files.map(f => new TextEncoder().encode(f.name));
  const total = files.reduce((n, f, i) => n + 30 + names[i].length + f.data.length + 46 + names[i].length, 22);
  if (total >= 0xFFFFFFFF) throw new Error('Archive too large for a plain (non-zip64) zip');
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  const u32 = (p, v) => dv.setUint32(p, v, true), u16 = (p, v) => dv.setUint16(p, v, true);
  const offsets = [], crcs = files.map(f => crc32(f.data));
  let p = 0;
  files.forEach((f, i) => { // local file headers + data
    offsets.push(p);
    u32(p, 0x04034b50); u16(p + 4, 20); u16(p + 12, 0x21); // version 20, flags 0, method 0 (stored), date 1980-01-01
    u32(p + 14, crcs[i]); u32(p + 18, f.data.length); u32(p + 22, f.data.length); u16(p + 26, names[i].length);
    out.set(names[i], p + 30);
    out.set(f.data, p + 30 + names[i].length);
    p += 30 + names[i].length + f.data.length;
  });
  const dirStart = p;
  files.forEach((f, i) => { // central directory (extra, comment, disk, attributes stay 0)
    u32(p, 0x02014b50); u16(p + 4, 20); u16(p + 6, 20); u16(p + 14, 0x21);
    u32(p + 16, crcs[i]); u32(p + 20, f.data.length); u32(p + 24, f.data.length); u16(p + 28, names[i].length);
    u32(p + 42, offsets[i]);
    out.set(names[i], p + 46);
    p += 46 + names[i].length;
  });
  u32(p, 0x06054b50); u16(p + 8, files.length); u16(p + 10, files.length); u32(p + 12, p - dirStart); u32(p + 16, dirStart);
  return out;
}

/**
 * Dataset npz in the layout of the existing CNN test sets: {train,valid,test}_data float32 (N,28,28,1),
 * {train,valid,test}_labels float32 one-hot (N,K), plus `classes` ('<U').
 * `splits`: {train|valid|test: {n, x: Uint8Array(n*784), y: Uint8Array(n)}}
 */
export function buildNpz(splits, classes, size = 28) {
  const K = classes.length, files = [];
  for (const [name, { n, x, y }] of Object.entries(splits)) {
    const labels = new Float32Array(n * K);
    y.forEach((c, i) => { labels[i * K + c] = 1; });
    files.push({ name: `${name}_data.npy`, data: npyFloat32([n, size, size, 1], Float32Array.from(x)) });
    files.push({ name: `${name}_labels.npy`, data: npyFloat32([n, K], labels) });
  }
  files.push({ name: 'classes.npy', data: npyUnicode(classes) });
  return zipStore(files);
}
