// End-to-end check of the trainer pipeline modules, no interaction. Result goes to <pre id="result">.
import { loadTf } from './lib/tf-loader.js';
import { readNdjson, labelOf } from './lib/ndjson.js';
import { prepareDataset } from './lib/dataset.js';
import { buildModel, defaultLayers } from './lib/model.js';
import { trainModel, evaluateModel } from './lib/training.js';
import { buildNpz } from './lib/npz-writer.js';
import { readNpz } from './lib/npy.js';

const params = new URLSearchParams(location.search);
const urls = [params.get('data') || '../datasets/features/line.ndjson', params.get('data2') || '../datasets/features/acute.ndjson'];
const N = 300;

async function run() {
  const { note } = await loadTf();
  const drawings = [], labels = [];
  for (const url of urls) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    const fallback = url.split('/').pop().replace(/\.\w+$/, '');
    await readNdjson(res.body, rec => { drawings.push(rec.drawing); labels.push(labelOf(rec) ?? fallback); }, { limit: N });
  }
  const mapping = new Map([...new Set(labels)].map(l => [l, l]));
  const data = await prepareDataset({ drawings, labels, mapping, maxPerClass: null, split: [80, 10, 10], seed: 0 });
  const K = data.classes.length, sp = data.splits;

  let sum = 0, hash = 2166136261, pixels = 0;
  for (const s of Object.values(sp)) for (const v of s.x) { sum += v; pixels++; hash = Math.imul(hash ^ v, 16777619) >>> 0; }

  const built = buildModel(defaultLayers(), K);
  if (!built.model) throw new Error('model: ' + built.error);
  const hist = await trainModel(built.model, sp, K, { epochs: 2, batchSize: 32, lr: 0.001, patience: 0, shuffle: true, seed: 0 });
  const ev = await evaluateModel(built.model, sp.test, K);
  const last = a => a?.[a.length - 1];

  const npz = buildNpz(sp, data.classes);
  const back = await readNpz(npz);
  const roundTrip = splitsMatch(sp, back, K) && JSON.stringify(back.classes?.data) === JSON.stringify(data.classes);

  return {
    tfNote: note, backend: tf.getBackend(), classes: data.classes, skipped: data.skipped,
    counts: Object.fromEntries(Object.entries(sp).map(([k, s]) => [k, { n: s.n, perClass: data.classes.map((_, c) => s.y.filter(y => y === c).length) }])),
    imageChecksum: hash, meanPixel: sum / pixels,
    trainAcc: last(hist.acc ?? hist.accuracy), valAcc: last(hist.val_acc ?? hist.val_accuracy), trainLoss: last(hist.loss),
    testAccuracy: ev.accuracy, params: built.total, npzBytes: npz.length, npzRoundTrip: roundTrip,
  };
}

function splitsMatch(sp, back, K) {
  return Object.entries(sp).every(([name, { n, x, y }]) => {
    const d = back[`${name}_data`], l = back[`${name}_labels`];
    return d?.shape.join() === [n, 28, 28, 1].join() && l?.shape.join() === [n, K].join() &&
      d.data.every((v, i) => v === x[i]) && l.data.every((v, i) => v === (y[Math.floor(i / K)] === i % K ? 1 : 0));
  });
}

try {
  $result(await run());
  document.title = 'SELFTEST DONE';
} catch (err) {
  $result({ error: err.message, stack: err.stack });
  document.title = 'SELFTEST FAILED';
}

function $result(obj) { document.getElementById('result').textContent = JSON.stringify(obj, null, 2); }
