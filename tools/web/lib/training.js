// Training and evaluation on the Uint8Array datasets from dataset.js. Needs the global `tf`.

import { mulberry32, shuffle } from './dataset.js';

const PIXELS = 28 * 28;

const batchX = (data, ids) => {
  const x = new Float32Array(ids.length * PIXELS);
  ids.forEach((id, k) => { for (let p = 0; p < PIXELS; p++) x[k * PIXELS + p] = data.x[id * PIXELS + p]; });
  return tf.tensor4d(x, [ids.length, 28, 28, 1]);
};

/** Dataset of {xs, ys} batches built lazily from the raw arrays (tensors are disposed by fitDataset). */
function makeDataset(data, K, batchSize, { shuffled = false, loop = false, seed = 0 } = {}) {
  const rand = mulberry32(seed);
  return tf.data.generator(function* () {
    do {
      const order = Array.from({ length: data.n }, (_, i) => i);
      if (shuffled) shuffle(order, rand);
      for (let s = 0; s < data.n; s += batchSize) {
        const ids = order.slice(s, s + batchSize);
        const ys = new Float32Array(ids.length * K);
        ids.forEach((id, k) => { ys[k * K + data.y[id]] = 1; });
        yield { xs: batchX(data, ids), ys: tf.tensor2d(ys, [ids.length, K]) };
      }
    } while (loop);
  });
}

/**
 * Compile and fit `model` on data.train (validating on data.valid when non-empty).
 * opts: {epochs, batchSize, lr, patience, shuffle, seed}; hooks: {onBatch(batch, total, logs), onEpoch(epoch, logs)}.
 * -> history logs per epoch.
 */
export async function trainModel(model, data, K, opts, { onBatch, onEpoch } = {}) {
  const { epochs, batchSize, lr, patience, shuffle: doShuffle = true, seed = 0 } = opts;
  model.compile({ optimizer: tf.train.adam(lr), loss: 'categoricalCrossentropy', metrics: ['accuracy'] });
  const batches = Math.ceil(data.train.n / batchSize);
  const hasVal = data.valid.n > 0;
  const callbacks = [{ onBatchEnd: (b, logs) => onBatch?.(b, batches, logs), onEpochEnd: (e, logs) => onEpoch?.(e, logs) }];
  if (patience && hasVal) callbacks.push(tf.callbacks.earlyStopping({ monitor: 'val_loss', patience }));
  const h = await model.fitDataset(makeDataset(data.train, K, batchSize, { shuffled: doShuffle, loop: true, seed }), {
    epochs, batchesPerEpoch: batches, callbacks,
    ...(hasVal && { validationData: makeDataset(data.valid, K, batchSize), validationBatches: Math.ceil(data.valid.n / batchSize) }),
  });
  return h.history;
}

/**
 * Evaluate on a split -> {n, accuracy, confusion[true][pred], perClass: [{precision, recall, f1, support}], wrong: [{i, t, p}]}.
 * `wrong` lists up to maxWrong misclassified sample indices.
 */
export async function evaluateModel(model, data, K, { maxWrong = 24 } = {}) {
  const confusion = Array.from({ length: K }, () => new Array(K).fill(0));
  const wrong = [];
  for (let s = 0; s < data.n; s += 256) {
    const ids = Array.from({ length: Math.min(256, data.n - s) }, (_, k) => s + k);
    const pred = tf.tidy(() => model.predict(batchX(data, ids)).argMax(-1));
    const p = await pred.data();
    pred.dispose();
    ids.forEach((id, k) => {
      confusion[data.y[id]][p[k]]++;
      if (p[k] !== data.y[id] && wrong.length < maxWrong) wrong.push({ i: id, t: data.y[id], p: p[k] });
    });
    await tf.nextFrame();
  }
  const perClass = confusion.map((row, c) => {
    const tp = row[c], support = row.reduce((a, b) => a + b, 0);
    const predicted = confusion.reduce((a, r) => a + r[c], 0);
    const precision = predicted ? tp / predicted : 0, recall = support ? tp / support : 0;
    return { precision, recall, f1: precision + recall ? 2 * precision * recall / (precision + recall) : 0, support };
  });
  const correct = confusion.reduce((a, r, c) => a + r[c], 0);
  return { n: data.n, accuracy: data.n ? correct / data.n : NaN, confusion, perClass, wrong };
}
