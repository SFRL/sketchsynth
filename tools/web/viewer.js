import { loadFile } from './lib/load.js';
import { drawSketch, drawGray } from './lib/render.js';
import { pointCount } from './lib/ndjson.js';

const $ = id => document.getElementById(id);
const THUMB = 120;

let items = [];       // all loaded items, from all files
let filtered = [];    // items passing the current filters
let page = 1;

// ---------- loading ----------

async function addFiles(files) {
  const limit = Math.max(1, +$('limit').value || 50000);
  $('progress').hidden = false;
  for (const file of files) {
    const status = msg => { $('status').textContent = `${file.name}: ${msg}`; };
    $('progress').value = 0; $('progress').max = file.size;
    status('loading...');
    try {
      const r = await loadFile(file, {
        limit,
        onProgress: ({ bytes, count }) => { $('progress').value = bytes; status(`${count.toLocaleString()} items (${(bytes / 1e6).toFixed(0)} / ${(file.size / 1e6).toFixed(0)} MB)`); },
      });
      for (const it of r.items) items.push(it);
      if (r.numClasses && !$('classes').value && r.numClasses === 4) $('classes').value = 'Line,Curve,Acute,Obtuse';
      if (r.numClasses) $('classes').placeholder = `${r.numClasses} class names, comma separated`;
      note(`${file.name}: ${r.items.length.toLocaleString()} items loaded` + (r.truncated ? ` (truncated at the first ${limit.toLocaleString()}; raise "max items per file" to load more)` : ''));
      r.notes.forEach(n => note(`${file.name}: ${n}`, true));
    } catch (err) {
      note(`${file.name}: ${err.message}`, true);
    }
  }
  $('progress').hidden = true;
  $('status').textContent = '';
  refreshFilters();
}

const note = (text, warn = false) => {
  const li = document.createElement('li');
  li.textContent = text;
  li.className = warn ? 'warn' : '';
  $('notes').append(li);
};

// ---------- labels & filters ----------

const classNames = () => $('classes').value.split(',').map(s => s.trim());
const labelOf = it => it.label ?? (it.cls == null ? '' : classNames()[it.cls] || `class ${it.cls}`);
const strokeCount = it => it.drawing?.length;

function fillSelect(sel, options) { // options: [[value, text]]
  const keep = sel.value;
  sel.replaceChildren(...options.map(([v, t]) => new Option(t, v)));
  if (options.some(([v]) => v === keep)) sel.value = keep;
}

function refreshFilters() {
  $('filters').hidden = $('pager').hidden = !items.length;
  const files = [...new Set(items.map(i => i.file))];
  fillSelect($('fFile'), [['', `all (${files.length})`], ...files.map(f => [f, f])]);
  applyFilters();
}

function applyFilters() {
  const file = $('fFile').value, strokes = $('fStrokes').value;
  const pre = items.filter(it => (!file || it.file === file) &&
    (strokes === 'all' || (strokes === '1' ? strokeCount(it) === 1 : strokeCount(it) >= 2)));
  const counts = new Map();
  for (const it of pre) counts.set(labelOf(it), (counts.get(labelOf(it)) ?? 0) + 1);
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  fillSelect($('fLabel'), [['', `all (${pre.length.toLocaleString()})`], ...sorted.map(([l, n]) => [l, `${l || '(none)'} (${n.toLocaleString()})`])]);
  const label = $('fLabel').value;
  filtered = label ? pre.filter(it => labelOf(it) === label) : pre;

  $('summary').textContent = items.length
    ? `${filtered.length.toLocaleString()} shown of ${items.length.toLocaleString()} loaded. Labels: ` +
      sorted.map(([l, n]) => `${l || '(none)'} ${n.toLocaleString()}`).join(', ')
    : '';
  $('download').disabled = !filtered.some(it => it.drawing);
  $('toTrain').disabled = !items.some(it => it.drawing);
  page = 1;
  render();
}

// ---------- grid ----------

function drawItem(canvas, it, size, dots) {
  if (it.drawing) return drawSketch(canvas, it.drawing, { size, dots });
  const { set, off } = it.img;
  drawGray(canvas, set.arr, off, set.w, set.h, { lo: set.lo, hi: set.hi, invert: $('invert').checked, size });
}

function render() {
  const size = Math.max(10, +$('pageSize').value || 200);
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  page = Math.min(Math.max(1, page), pages);
  $('page').value = page; $('page').max = pages; $('pages').textContent = pages;
  $('prev').disabled = page <= 1; $('next').disabled = page >= pages;

  const start = (page - 1) * size;
  const cells = filtered.slice(start, start + size).map((it, k) => {
    const fig = document.createElement('figure');
    fig.className = 'thumb';
    const canvas = document.createElement('canvas');
    drawItem(canvas, it, THUMB);
    const cap = document.createElement('figcaption');
    cap.textContent = `#${start + k + 1} ${labelOf(it)}`;
    fig.append(canvas, cap);
    fig.onclick = () => openModal(it, start + k);
    return fig;
  });
  $('grid').replaceChildren(...cells);
}

function openModal(it, n) {
  drawItem($('big'), it, 440, 'all');
  const meta = { ...it.meta, file: it.file, label: labelOf(it) };
  if (it.drawing) { meta.strokes = it.drawing.length; meta.points = pointCount(it.drawing); }
  $('meta').textContent = `#${n + 1}\n` + JSON.stringify(meta, null, 2);
  $('modal').showModal();
}

// ---------- download ----------

function downloadFiltered() {
  const lines = filtered.filter(it => it.drawing).map(it => JSON.stringify({ ...it.meta, label: labelOf(it), drawing: it.drawing }) + '\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(lines, { type: 'application/x-ndjson' }));
  a.download = 'filtered.ndjson';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- wiring ----------

$('picker').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
addEventListener('dragover', e => { e.preventDefault(); $('drop').classList.add('over'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) $('drop').classList.remove('over'); });
addEventListener('drop', e => { e.preventDefault(); $('drop').classList.remove('over'); addFiles([...e.dataTransfer.files]); });

for (const id of ['fFile', 'fLabel', 'fStrokes']) $(id).onchange = applyFilters;
$('classes').oninput = applyFilters;
$('invert').onchange = render;
$('pageSize').onchange = () => { page = 1; render(); };
$('page').onchange = () => { page = +$('page').value; render(); };
$('prev').onclick = () => { page--; render(); };
$('next').onclick = () => { page++; render(); };
$('download').onclick = downloadFiltered;
$('toTrain').onclick = async () => { // trainer (and TF.js) are loaded on demand
  const { openTrainer } = await import('./train.js');
  openTrainer(items.filter(it => it.drawing), labelOf, filtered.filter(it => it.drawing));
};
$('close').onclick = () => $('modal').close();
$('modal').onclick = e => { if (e.target === $('modal')) $('modal').close(); };
