// Trainer view: build dataset -> edit model -> train -> evaluate -> export. Opened from the viewer.
import { loadTf } from './lib/tf-loader.js';
import { prepareDataset, classNames } from './lib/dataset.js';
import { LAYER_TYPES, defaults, defaultLayers, buildModel } from './lib/model.js';
import { trainModel, evaluateModel } from './lib/training.js';
import { buildNpz } from './lib/npz-writer.js';
import { drawGray } from './lib/render.js';
import { drawChart } from './lib/chart.js';

const $ = id => document.getElementById(id);
const fmt = n => n.toLocaleString();
const pct = v => (100 * v).toFixed(1) + '%';
const SPLITS = ['train', 'valid', 'test'];

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

const S = {
  all: [], filtered: [], labelOf: null,
  map: new Map(),          // source label -> {on, name}
  counts: new Map(),       // source label -> count in the current scope
  layers: defaultLayers(), sel: -1,
  data: null,              // prepared dataset
  build: null,             // current model preview (buildModel result)
  trained: null,           // {model, classes, meta}
  eval: null,
};

// ---------- open / close ----------

export async function openTrainer(sketchItems, labelOf, filteredItems = sketchItems) {
  Object.assign(S, { all: sketchItems, filtered: filteredItems, labelOf });
  $('viewer').hidden = true;
  $('trainer').hidden = false;
  scrollTo(0, 0);
  const scope = $('tScope'), keep = scope.value;
  scope.replaceChildren(new Option(`filtered items (${fmt(filteredItems.length)})`, 'filtered'), new Option(`all loaded sketches (${fmt(sketchItems.length)})`, 'all'));
  scope.value = keep || 'filtered';
  renderLabels();
  try {
    const { note } = await loadTf();
    $('tTfMsg').textContent = note;
    $('tTfMsg').className = note ? 'warn muted' : 'muted';
  } catch (err) {
    $('tTfMsg').textContent = `TensorFlow.js could not be loaded: ${err.message}`;
    $('tTfMsg').className = 'err';
    return;
  }
  renderModel();
}

$('back').onclick = e => { e.preventDefault(); $('trainer').hidden = true; $('viewer').hidden = false; };

// ---------- 1. dataset ----------

const scopeItems = () => $('tScope').value === 'all' ? S.all : S.filtered;
const labelName = it => S.labelOf(it) || '(none)';
const cap = () => +$('tMax').value > 0 ? Math.floor(+$('tMax').value) : null;
const split = () => [+$('tTr').value, +$('tVa').value, +$('tTe').value];
const mapping = () => new Map([...S.counts.keys()].map(l => [l, S.map.get(l).on ? S.map.get(l).name.trim() : '']));
const classes = () => classNames(mapping());

function renderLabels() {
  S.counts = new Map();
  for (const it of scopeItems()) S.counts.set(labelName(it), (S.counts.get(labelName(it)) ?? 0) + 1);
  const rows = [...S.counts].map(([label, n]) => {
    if (!S.map.has(label)) S.map.set(label, { on: true, name: label });
    const m = S.map.get(label);
    return el('tr', {}, el('td', {}, el('input', { type: 'checkbox', checked: m.on, onchange: e => { m.on = e.target.checked; invalidate(); } })),
      el('td', { textContent: label }), el('td', { textContent: fmt(n) }),
      el('td', {}, el('input', { type: 'text', value: m.name, onchange: e => { m.name = e.target.value; invalidate(); } })));
  });
  $('tLabels').replaceChildren(el('tr', {}, ...['include', 'source label', 'count', 'class name'].map(t => el('th', { textContent: t }))), ...rows);
  invalidate();
}

/** Inputs changed: prepared data no longer matches. */
function invalidate() {
  S.data = null;
  for (const id of ['tSummary', 'tSamples']) $(id).replaceChildren();
  const k = classes().length, m = mapping(), limit = cap();
  const sizes = classes().map(c => [c, Math.min(limit ?? Infinity, [...m].filter(([, n]) => n === c).reduce((a, [l]) => a + S.counts.get(l), 0))]);
  $('tClasses').textContent = k ? `${k} classes (output order): ` + sizes.map(([c, n], i) => `${i} ${c} (${fmt(n)})`).join(', ') : 'No classes selected.';
  $('tRasterMsg').textContent = '';
  if (!S.running) $('tTrainMsg').textContent = 'Rasterise a dataset first.';
  updateButtons();
  if (S.tfReady) renderModel();
}

function updateButtons() {
  $('tTrain').disabled = !S.data || !!S.running || !S.build?.model;
  $('tSaveData').disabled = !S.data;
  $('tSaveModel').disabled = !S.trained;
}

for (const id of ['tScope']) $(id).onchange = renderLabels;
for (const id of ['tMax', 'tTr', 'tVa', 'tTe', 'tSeed']) $(id).onchange = invalidate;

$('tRaster').onclick = async () => {
  const [tr, va, te] = split(), names = classes();
  const msg = text => { $('tRasterMsg').textContent = text; };
  if (tr + va + te !== 100) return msg(`Split must sum to 100 (now ${tr + va + te}).`);
  if (names.length < 2) return msg('Select at least two classes.');
  if (!S.tfReady) return msg('TensorFlow.js is not loaded.');
  const items = scopeItems();
  $('tRaster').disabled = true;
  $('tRasterProg').hidden = false;
  try {
    S.data = await prepareDataset({
      drawings: items.map(it => it.drawing), labels: items.map(labelName), mapping: mapping(), maxPerClass: cap(), split: [tr, va, te], seed: +$('tSeed').value || 0,
      onProgress: (done, total) => { $('tRasterProg').max = total; $('tRasterProg').value = done; msg(`${fmt(done)} / ${fmt(total)}`); },
    });
    msg(S.data.skipped ? `Done. Skipped ${fmt(S.data.skipped)} sketches with no points or zero-size bounding box.` : 'Done.');
    renderSummary();
  } catch (err) { msg(err.message); }
  $('tRaster').disabled = false;
  $('tRasterProg').hidden = true;
  $('tTrainMsg').textContent = '';
  updateButtons();
};

function renderSummary() {
  const { classes: names, splits } = S.data;
  const counts = SPLITS.map(s => names.map((_, c) => splits[s].y.reduce((n, y) => n + (y === c), 0)));
  $('tSummary').replaceChildren(el('table', { className: 'tbl' },
    el('tr', {}, ...['split', ...names, 'total'].map(t => el('th', { textContent: t }))),
    ...SPLITS.map((s, i) => el('tr', {}, el('td', { textContent: s }), ...counts[i].map(n => el('td', { textContent: fmt(n) })), el('td', { textContent: fmt(splits[s].n) })))));
  $('tSamples').replaceChildren(el('p', { className: 'muted', textContent: 'Rasterised inputs (train split), 28x28 enlarged:' }), ...names.map((name, c) => {
    const strip = el('div', { className: 'strip' }, el('b', { textContent: name }));
    const { x, y } = splits.train;
    for (let i = 0, shown = 0; i < y.length && shown < 12; i++) {
      if (y[i] !== c) continue;
      const canvas = el('canvas');
      drawGray(canvas, x, i * 784, 28, 28, { size: 56 });
      strip.append(canvas);
      shown++;
    }
    return strip;
  }));
}

// ---------- 2. model editor ----------

function renderModel() {
  S.tfReady = !!globalThis.tf;
  if (!S.tfReady) return;
  S.build?.model?.dispose();
  const b = S.build = buildModel(S.layers, Math.max(2, classes().length));
  const shape = r => r ? `[${r.shape.join(', ')}]` : '';
  const info = r => r ? `output ${shape(r)} · ${fmt(r.params)} params` : '';
  const stack = [el('div', { className: 'block fixed' }, el('b', { textContent: 'Input' }), ' 28 x 28 x 1 (fixed)')];

  S.layers.forEach((spec, i) => {
    const T = LAYER_TYPES[spec.type];
    const head = el('div', { className: 'head' }, el('b', { textContent: spec.type }));
    for (const [key, opts] of Object.entries(T.params)) {
      const input = Array.isArray(opts)
        ? el('select', { onchange: e => { spec[key] = e.target.value; renderModel(); } }, ...opts.map(o => new Option(o, o, false, o === spec[key])))
        : el('input', { type: 'number', value: spec[key], step: 'any', onchange: e => { spec[key] = +e.target.value; renderModel(); } });
      head.append(el('label', {}, key + ' ', input));
    }
    const move = (d, text) => el('button', { textContent: text, disabled: i + d < 0 || i + d >= S.layers.length, onclick: e => { e.stopPropagation(); [S.layers[i], S.layers[i + d]] = [S.layers[i + d], S.layers[i]]; S.sel = i + d; renderModel(); } });
    head.append(el('span', { className: 'btns' }, move(-1, '▲'), move(1, '▼'),
      el('button', { textContent: '✕', title: 'remove', onclick: e => { e.stopPropagation(); S.layers.splice(i, 1); S.sel = -1; renderModel(); } })));
    const block = el('div', { className: 'block' + (i === b.errorAt ? ' bad' : '') + (i === S.sel ? ' sel' : ''), style: `background:${i === b.errorAt ? '' : T.color}`, onclick: () => { S.sel = S.sel === i ? -1 : i; renderModel(); } },
      head, el('div', { className: 'info', textContent: info(b.rows[i]) }));
    if (i === b.errorAt) block.append(el('div', { className: 'err', textContent: b.error }));
    stack.push(block);
  });
  if (b.auto) stack.push(el('div', { className: 'block auto' }, el('b', { textContent: 'Flatten (auto)' }), el('div', { className: 'info', textContent: info(b.auto) })));
  const outBad = b.errorAt === S.layers.length;
  stack.push(el('div', { className: 'block fixed' + (outBad ? ' bad' : '') }, el('b', { textContent: `Dense(${Math.max(2, classes().length)}, softmax)` }), ' output (fixed)',
    el('div', { className: 'info', textContent: info(b.out) }), outBad ? el('div', { className: 'err', textContent: b.error }) : ''));
  stack.push(el('div', { textContent: b.error ? 'Invalid model.' : `Total parameters: ${fmt(b.total)}`, className: b.error ? 'err' : '' }));
  $('tStack').replaceChildren(...stack);
  $('tAddAt').textContent = S.sel >= 0 ? `(after layer ${S.sel + 1}; click it again to deselect)` : '(at the end; click a block to insert after it)';
  updateButtons();
}

$('tType').replaceChildren(...Object.keys(LAYER_TYPES).map(t => new Option(t, t)));
$('tAdd').onclick = () => { S.layers.splice(S.sel + 1, 0, defaults($('tType').value)); S.sel = S.sel >= 0 ? S.sel + 1 : -1; renderModel(); };
$('tReset').onclick = () => { S.layers = defaultLayers(); S.sel = -1; renderModel(); };

// ---------- 3. train ----------

const history = { loss: [], val_loss: [], acc: [], val_acc: [] };

function drawCharts() {
  drawChart($('tLossChart'), 'loss', [{ name: 'train', color: '#2a5db0', values: history.loss }, { name: 'val', color: '#b3541e', values: history.val_loss }]);
  drawChart($('tAccChart'), 'accuracy', [{ name: 'train', color: '#2a5db0', values: history.acc }, { name: 'val', color: '#b3541e', values: history.val_acc }]);
}

$('tTrain').onclick = async () => {
  const { data } = S, K = data.classes.length;
  const opts = { epochs: +$('tEpochs').value || 10, batchSize: +$('tBatch').value || 64, lr: +$('tLr').value || 0.001, patience: +$('tPatience').value || 0, shuffle: $('tShuffle').checked, seed: +$('tSeed').value || 0 };
  const built = buildModel(S.layers, K);
  if (!built.model) return ($('tTrainMsg').textContent = built.error);
  S.trained?.model.dispose();
  S.trained = S.eval = null;
  const model = built.model;
  S.running = model;
  Object.keys(history).forEach(k => { history[k] = []; });
  drawCharts();
  $('tStop').disabled = false;
  updateButtons();
  const t0 = performance.now();
  const msg = text => { $('tTrainMsg').textContent = `${text} · ${((performance.now() - t0) / 1000).toFixed(0)} s · backend ${tf.getBackend()}`; };
  let epoch = 0;
  try {
    await trainModel(model, data.splits, K, opts, {
      onBatch: (b, total, logs) => { $('tTrainProg').max = total; $('tTrainProg').value = b + 1; msg(`epoch ${epoch + 1}/${opts.epochs}, batch ${b + 1}/${total}, loss ${logs.loss.toFixed(4)}`); },
      onEpoch: (e, logs) => {
        epoch = e + 1;
        history.loss.push(logs.loss); history.val_loss.push(logs.val_loss ?? NaN);
        history.acc.push(logs.acc ?? logs.accuracy); history.val_acc.push(logs.val_acc ?? logs.val_accuracy ?? NaN);
        drawCharts();
      },
    });
    msg(`finished after ${epoch} epoch(s)`);
    $('tStop').disabled = true;
    S.trained = { model, classes: data.classes };
    await runEvaluation();
  } catch (err) {
    msg(`error: ${err.message}`);
    model.dispose();
  }
  S.running = null;
  $('tStop').disabled = true;
  updateButtons();
};

$('tStop').onclick = () => { if (S.running) S.running.stopTraining = true; };

// ---------- 4. evaluate ----------

async function runEvaluation() {
  const { data, trained } = S, K = trained.classes.length;
  if (!data.splits.test.n) return ($('tEval').textContent = 'The test split is empty.');
  const r = S.eval = await evaluateModel(trained.model, data.splits.test, K);
  const names = trained.classes;
  const metrics = el('table', { className: 'tbl' }, el('tr', {}, ...['class', 'precision', 'recall', 'F1', 'support'].map(t => el('th', { textContent: t }))),
    ...r.perClass.map((m, c) => el('tr', {}, el('td', { textContent: names[c] }), ...[m.precision, m.recall, m.f1].map(v => el('td', { textContent: pct(v) })), el('td', { textContent: fmt(m.support) }))));
  const matrix = el('table', { className: 'tbl cm' }, el('tr', {}, el('th', { textContent: 'true \\ predicted' }), ...names.map(n => el('th', { textContent: n }))),
    ...r.confusion.map((row, t) => {
      const total = row.reduce((a, b) => a + b, 0) || 1;
      return el('tr', {}, el('th', { textContent: names[t] }), ...row.map(n => el('td', { textContent: fmt(n), title: pct(n / total) + ' of true class', style: `background:rgba(42,93,176,${(n / total).toFixed(2)});color:${n / total > .5 ? '#fff' : 'inherit'}` })));
    }));
  const wrong = el('div', { className: 'wrong' }, ...r.wrong.map(w => {
    const canvas = el('canvas');
    drawGray(canvas, data.splits.test.x, w.i * 784, 28, 28, { size: 56 });
    return el('figure', {}, canvas, el('figcaption', { textContent: `${names[w.t]} → ${names[w.p]}` }));
  }));
  $('tEval').className = '';
  $('tEval').replaceChildren(el('p', {}, el('b', { textContent: `Test accuracy ${pct(r.accuracy)}` }), ` (${fmt(r.n)} samples)`), metrics, matrix,
    el('p', { className: 'muted', textContent: r.wrong.length ? `Misclassified test images (first ${r.wrong.length}):` : 'No misclassified test images.' }), wrong);
}

// ---------- 5. export ----------

function download(data, name, type = 'application/octet-stream') {
  const a = el('a', { href: URL.createObjectURL(new Blob([data], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

$('tSaveModel').onclick = async () => {
  const { model, classes: names } = S.trained;
  const labelMapping = Object.fromEntries([...mapping()].filter(([, c]) => c));
  model.setUserDefinedMetadata({
    classes: names,
    input: '28x28x1 binary (strokes 1, background 0), SketchSynth createSketchImage+preprocessSketch',
    split: split(), seed: +$('tSeed').value || 0, maxPerClass: cap(), labelMapping,
    trainedAt: new Date().toISOString(), testAccuracy: S.eval?.accuracy ?? null,
  });
  await model.save('downloads://sketch_feature_classifier');
};

$('tSaveData').onclick = () => download(buildNpz(S.data.splits, S.data.classes), 'sketch_features_dataset.npz');
