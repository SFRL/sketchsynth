// Turn a File/Blob into viewer items. No DOM access, so it also runs under Node.
//
// item = { file, meta, label?, cls?, drawing? , img? }
//   drawing: [[xs, ys, ts?], ...]        (sketch items)
//   img:     {set: {arr, w, h, lo, hi}, off}  (image items, `set` is shared by all items of an array)
//   cls:     class index (from a label array), named later via the class-name input

import { readNdjson, labelOf, isDrawing } from './ndjson.js';
import { parseNpy, readNpz } from './npy.js';

/** -> {items, notes, truncated, numClasses}. `limit` caps items per file. */
export async function loadFile(file, { limit = Infinity, onProgress } = {}) {
  const ext = file.name.toLowerCase().split('.').pop();
  const out = { items: [], notes: [], truncated: false, numClasses: 0 };
  const add = rec => {
    if (!isDrawing(rec?.drawing)) throw new Error('no drawing');
    const { drawing, ...meta } = rec;
    out.items.push({ file: file.name, meta, label: labelOf(rec), drawing });
  };

  if (ext === 'ndjson' || ext === 'jsonl') {
    const r = await readNdjson(file.stream(), add, { limit, onProgress });
    out.truncated = r.truncated;
    if (r.bad) out.notes.push(`${r.bad} line(s) skipped (invalid JSON or no drawing).`);
  } else if (ext === 'json') {
    const arr = JSON.parse(await file.text());
    if (!Array.isArray(arr)) throw new Error('JSON file must contain an array of drawing objects');
    out.truncated = arr.length > limit;
    let bad = 0;
    for (const rec of arr.slice(0, limit)) { try { add(rec); } catch { bad++; } }
    if (bad) out.notes.push(`${bad} entr${bad > 1 ? 'ies' : 'y'} skipped (no drawing).`);
  } else if (ext === 'npz' || ext === 'npy') {
    const u8 = new Uint8Array(await file.arrayBuffer());
    const arrays = ext === 'npz' ? await readNpz(u8) : { [file.name.replace(/\.npy$/i, '')]: parseNpy(u8) };
    fromArrays(arrays, file.name, limit, out);
  } else {
    throw new Error('Unsupported file type (use .ndjson, .json, .npz or .npy)');
  }
  return out;
}

const isImages = a => a.shape.length === 3 || (a.shape.length === 4 && a.shape[3] === 1);

function fromArrays(arrays, fileName, limit, out) {
  const entries = Object.entries(arrays);
  for (const [name, a] of entries) if (a.error) out.notes.push(`${name}: ${a.error}`);
  const ok = entries.filter(([, a]) => a.data);
  const labelArrays = ok.filter(([, a]) => a.shape.length === 1 || (a.shape.length === 2 && !isImages(a)));

  for (const [name, a] of ok.filter(([, a]) => isImages(a))) {
    const [n, h, w] = a.shape;
    const pair = labelArrays.filter(([, l]) => l.shape[0] === n);
    const lab = (pair.find(([k]) => /label|target|^y$/i.test(k)) ?? pair[0])?.[1];
    const K = lab && lab.shape.length === 2 ? lab.shape[1] : 0;
    if (K) out.numClasses = K;
    const set = { arr: a.data, w, h, lo: Infinity, hi: -Infinity };
    for (const v of a.data) { if (v < set.lo) set.lo = v; if (v > set.hi) set.hi = v; }
    const count = Math.min(n, limit);
    out.truncated ||= n > limit;
    for (let i = 0; i < count; i++) {
      let cls;
      if (lab && K > 1) { // one-hot / scores -> argmax
        cls = 0;
        for (let k = 1; k < K; k++) if (lab.data[i * K + k] > lab.data[i * K + cls]) cls = k;
      } else if (lab) cls = lab.data[i];
      out.items.push({ file: fileName, meta: { array: name, shape: a.shape, ...(lab && { rawLabel: K > 1 ? [...lab.data.subarray(i * K, i * K + K)] : cls }) }, cls, img: { set, off: i * w * h } });
    }
  }
  for (const [name, a] of ok) {
    if (!isImages(a) && !labelArrays.some(([k]) => k === name)) out.notes.push(`${name}: array of shape (${a.shape}) skipped (not an image or label array).`);
  }
  if (!out.items.length && !out.notes.length) out.notes.push('No image arrays found.');
}
