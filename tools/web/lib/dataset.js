// Dataset preparation: label -> class mapping, seeded stratified split, rasterisation.
// Everything except `prepareDataset` is pure (runs under Node).

import { bounds, rasterise, SIZE } from './raster.js';

/** Small seeded PRNG returning floats in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** In-place Fisher-Yates shuffle. */
export function shuffle(arr, rand) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Class names in order of first appearance. `mapping`: Map(source label -> class name); empty name = excluded. */
export const classNames = mapping => [...new Set([...mapping.values()].filter(Boolean))];

/**
 * Pick samples per class (random subsample to maxPerClass), then split each class by percentages
 * [train, valid, test], stratified and seeded. `labels[i]` is the source label of sample i (null = unusable).
 * -> {classes, splits: {train|valid|test: {idx: [sample index], cls: [class index]}}}
 */
export function splitClasses(labels, mapping, { maxPerClass = null, split = [80, 10, 10], seed = 0 } = {}) {
  if (split.reduce((a, b) => a + b, 0) !== 100) throw new Error('Split percentages must sum to 100');
  const rand = mulberry32(seed);
  const classes = classNames(mapping);
  const byClass = classes.map(() => []);
  labels.forEach((l, i) => { const c = classes.indexOf(mapping.get(l)); if (c >= 0) byClass[c].push(i); });

  const splits = { train: { idx: [], cls: [] }, valid: { idx: [], cls: [] }, test: { idx: [], cls: [] } };
  byClass.forEach((all, c) => {
    const ids = shuffle(all, rand).slice(0, maxPerClass || Infinity);
    const nTrain = Math.round(ids.length * split[0] / 100);
    const nValid = split[2] === 0 ? ids.length - nTrain : Math.min(Math.round(ids.length * split[1] / 100), ids.length - nTrain);
    for (const [name, a, b] of [['train', 0, nTrain], ['valid', nTrain, nTrain + nValid], ['test', nTrain + nValid, ids.length]]) {
      for (const i of ids.slice(a, b)) { splits[name].idx.push(i); splits[name].cls.push(c); }
    }
  });
  for (const s of Object.values(splits)) { // mix classes within each split (same permutation for both arrays)
    const order = shuffle(s.idx.map((_, k) => k), rand);
    s.idx = order.map(k => s.idx[k]);
    s.cls = order.map(k => s.cls[k]);
  }
  return { classes, splits };
}

/**
 * Full pipeline: drop unusable sketches, split, rasterise. Needs `tf` (see raster.js).
 * -> {classes, skipped, splits: {train|valid|test: {n, x: Uint8Array(n*784), y: Uint8Array(n) class indices}}}
 */
export async function prepareDataset({ drawings, labels, mapping, maxPerClass, split, seed, onProgress }) {
  const usable = drawings.map(d => !!bounds(d));
  const skipped = usable.filter(u => !u).length;
  const { classes, splits } = splitClasses(labels.map((l, i) => usable[i] ? l : null), mapping, { maxPerClass, split, seed });
  const total = Object.values(splits).reduce((n, s) => n + s.idx.length, 0);
  let done = 0;
  const out = {};
  for (const [name, s] of Object.entries(splits)) {
    const base = done;
    const x = s.idx.length ? await rasterise(s.idx.map(i => drawings[i]), { onProgress: k => onProgress?.(base + k, total) }) : new Uint8Array(0);
    done += s.idx.length;
    out[name] = { n: s.idx.length, x, y: Uint8Array.from(s.cls) };
  }
  return { classes, skipped, splits: out };
}

export { SIZE };
