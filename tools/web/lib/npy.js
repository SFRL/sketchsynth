// Minimal .npy / .npz reader for numeric arrays (no pickle). Takes Uint8Array, returns typed arrays.

export const PICKLE_MSG = 'This npz contains pickled Python objects (e.g. stroke-3 sketches). ' +
  'Convert it with: tools/.venv/bin/python tools/scripts/convert_npz.py <file>';

export class PickledError extends Error {}

const TYPES = {
  '|u1': Uint8Array, '|b1': Uint8Array, '|i1': Int8Array,
  '<u2': Uint16Array, '<i2': Int16Array, '<u4': Uint32Array, '<i4': Int32Array,
  '<f4': Float32Array, '<f8': Float64Array, '<i8': BigInt64Array, '<u8': BigUint64Array,
};

/** Parse an .npy buffer -> {descr, shape, fortran, data} with data a C-ordered typed array (64-bit ints become Float64Array). */
export function parseNpy(u8) {
  if (u8[0] !== 0x93 || String.fromCharCode(...u8.subarray(1, 6)) !== 'NUMPY') throw new Error('Not an .npy file');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const major = u8[6];
  const hlen = major === 1 ? dv.getUint16(8, true) : dv.getUint32(8, true);
  const start = (major === 1 ? 10 : 12) + hlen;
  const header = new TextDecoder(major >= 3 ? 'utf-8' : 'latin1').decode(u8.subarray(start - hlen, start));

  const descr = /'descr'\s*:\s*'([^']*)'/.exec(header)?.[1];
  const fortran = /'fortran_order'\s*:\s*True/.test(header);
  const shapeStr = /'shape'\s*:\s*\(([^)]*)\)/.exec(header)?.[1];
  if (descr == null || shapeStr == null) throw new Error('Unreadable .npy header: ' + header);
  const shape = shapeStr.split(',').map(s => s.trim()).filter(Boolean).map(Number);

  if (descr.includes('O')) throw new PickledError(PICKLE_MSG);
  const unicode = /^<U(\d+)$/.exec(descr); // UTF-32LE strings -> array of JS strings
  if (unicode) {
    const width = +unicode[1], n = shape.reduce((a, b) => a * b, 1);
    const dv = new DataView(u8.buffer, u8.byteOffset + start, n * width * 4);
    const data = Array.from({ length: n }, (_, i) => {
      let s = '';
      for (let j = 0; j < width; j++) { const cp = dv.getUint32((i * width + j) * 4, true); if (cp) s += String.fromCodePoint(cp); }
      return s;
    });
    return { descr, shape, fortran, data };
  }
  const Type = TYPES[descr.replace('=', '<')];
  if (!Type) throw new Error(`Unsupported dtype '${descr}'`);

  const n = shape.reduce((a, b) => a * b, 1);
  // slice() copies, so the typed-array view is aligned whatever the offset inside the zip
  let data = new Type(u8.slice(start, start + n * Type.BYTES_PER_ELEMENT).buffer);
  if (data instanceof BigInt64Array || data instanceof BigUint64Array) data = Float64Array.from(data, Number);
  if (fortran && shape.length > 1) data = fortranToC(data, shape);
  return { descr, shape, fortran, data };
}

function fortranToC(data, shape) {
  const out = new data.constructor(data.length);
  const idx = new Array(shape.length).fill(0);
  for (let c = 0; c < data.length; c++) { // c = C-order position, idx = its multi-index
    let f = 0, stride = 1;
    for (let d = 0; d < shape.length; d++) { f += idx[d] * stride; stride *= shape[d]; }
    out[c] = data[f];
    for (let d = shape.length - 1; d >= 0 && ++idx[d] === shape[d]; d--) idx[d] = 0;
  }
  return out;
}

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** List zip entries from the central directory: [{name, method, compSize, size, offset}] (zip64 supported). */
export function listZip(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a zip file (no end-of-central-directory record)');
  let count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  if (p === 0xffffffff || count === 0xffff) { // zip64 locator sits right before the EOCD
    const loc = eocd - 20;
    if (dv.getUint32(loc, true) !== 0x07064b50) throw new Error('Corrupt zip64 archive');
    const z64 = Number(dv.getBigUint64(loc + 8, true));
    count = Number(dv.getBigUint64(z64 + 32, true));
    p = Number(dv.getBigUint64(z64 + 48, true));
  }
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Corrupt zip central directory');
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    const e = {
      name: new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nameLen)),
      method: dv.getUint16(p + 10, true),
      compSize: dv.getUint32(p + 20, true),
      size: dv.getUint32(p + 24, true),
      offset: dv.getUint32(p + 42, true),
    };
    // zip64 extra field (id 1) holds the values that were set to 0xffffffff
    for (let q = p + 46 + nameLen, end = q + extraLen; q + 4 <= end; q += 4 + dv.getUint16(q + 2, true)) {
      if (dv.getUint16(q, true) !== 1) continue;
      let r = q + 4;
      if (e.size === 0xffffffff) { e.size = Number(dv.getBigUint64(r, true)); r += 8; }
      if (e.compSize === 0xffffffff) { e.compSize = Number(dv.getBigUint64(r, true)); r += 8; }
      if (e.offset === 0xffffffff) e.offset = Number(dv.getBigUint64(r, true));
    }
    entries.push(e);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Bytes of one zip entry (stored or deflated). */
export async function extractZipEntry(u8, e) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (dv.getUint32(e.offset, true) !== 0x04034b50) throw new Error('Corrupt zip local header');
  const start = e.offset + 30 + dv.getUint16(e.offset + 26, true) + dv.getUint16(e.offset + 28, true);
  const raw = u8.subarray(start, start + e.compSize);
  if (e.method === 0) return raw;
  if (e.method === 8) return inflateRaw(raw);
  throw new Error(`Unsupported zip compression method ${e.method} in ${e.name}`);
}

/**
 * Read every .npy in an npz -> {name: {descr, shape, data} | {error, pickled?}}.
 * Per-array failures (e.g. pickled objects) are reported rather than thrown.
 */
export async function readNpz(u8) {
  const out = {};
  for (const e of listZip(u8)) {
    if (!e.name.endsWith('.npy')) continue;
    const name = e.name.slice(0, -4);
    try { out[name] = parseNpy(await extractZipEntry(u8, e)); }
    catch (err) { out[name] = { error: err.message, pickled: err instanceof PickledError }; }
  }
  return out;
}
