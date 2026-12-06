import { prepareCanvas, drawStrokes, drawSketch } from './lib/render.js';
import { readNdjson, isDrawing } from './lib/ndjson.js';

// Edit this list to change the categories (order = number keys 1..n).
const CATEGORIES = [
  { name: 'acute',        hint: 'a corner sharper than 75°' },
  { name: 'right',        hint: 'a corner of about 90°' },
  { name: 'obtuse',       hint: 'a corner wider than a right angle' },
  { name: 'narrow_curve', hint: 'a tight, strongly bending curve (small radius)' },
  { name: 'wide_curve',   hint: 'a gentle, wide curve (large radius)' },
  { name: 'line',         hint: 'a straight line' },
];
const STORAGE_KEY = 'sketchsynth.handdrawn.v1';
const SIZE = 480;     // drawing canvas, CSS px (also the coordinate space of saved points)
const RECENT = 24;

const $ = id => document.getElementById(id);
const pad = $('pad');
let ctx;

let strokes = [];       // current drawing: [{xs, ys, ts}]
let live = null;        // stroke being drawn
let t0 = 0;             // performance.now() at the first point of the drawing
let category = CATEGORIES[0].name;
let saved = load();     // [{label, source, key_id, drawing}]

function load() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? []; } catch { return []; }
}
function persist() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(saved)); }
  catch { say('Could not write to localStorage (full?). Export your data now.'); }
}
function say(text) { $('msg').textContent = text; }

// crypto.randomUUID only exists in secure contexts (https, localhost) and newer browsers;
// fall back to a random hex id when the page is opened via a LAN IP or an older browser.
const newId = () => crypto.randomUUID?.() ??
  Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

// ---------- drawing canvas ----------

const drawingOf = () => strokes.map(s => [s.xs, s.ys, s.ts]);

function redraw() {
  ctx = prepareCanvas(pad, SIZE);
  const all = live ? [...strokes, live] : strokes;
  if (all.length) drawStrokes(ctx, all.map(s => [s.xs, s.ys]), { lineWidth: 3, dots: 'start' });
  $('warn').hidden = strokes.length + (live ? 1 : 0) <= 1;
}

function point(e) {
  const r = pad.getBoundingClientRect();
  const now = performance.now();
  if (!strokes.length && !live) t0 = now;
  const k = SIZE / r.width;
  const round = v => Math.round(v * 10) / 10;
  return [round((e.clientX - r.left) * k), round((e.clientY - r.top) * k), Math.round(now - t0)];
}

function addPoint(e) {
  const [x, y, t] = point(e);
  live.xs.push(x); live.ys.push(y); live.ts.push(t);
}

pad.addEventListener('pointerdown', e => {
  if (e.button > 0) return;
  pad.setPointerCapture(e.pointerId);
  e.preventDefault();
  live = { xs: [], ys: [], ts: [] };
  addPoint(e);
  redraw();
});
pad.addEventListener('pointermove', e => {
  if (!live) return;
  const events = e.getCoalescedEvents?.() ?? [];
  for (const ev of events.length ? events : [e]) addPoint(ev);
  redraw();
});
const endStroke = () => {
  if (!live) return;
  if (live.xs.length > 1) strokes.push(live); // ignore bare taps
  live = null;
  redraw();
};
pad.addEventListener('pointerup', endStroke);
pad.addEventListener('pointercancel', endStroke);

// ---------- actions ----------

function clearPad() { strokes = []; live = null; redraw(); }
function undo() { strokes.pop(); redraw(); }

function save() {
  if (!strokes.length) return say('Nothing to save: draw something first.');
  saved.push({ label: category, source: 'handdrawn', key_id: newId(), drawing: drawingOf() });
  persist();
  clearPad();
  say(`Saved as "${category}".`);
  renderSaved();
}

function remove(key) {
  saved = saved.filter(s => s.key_id !== key);
  persist();
  renderSaved();
}

function selectCategory(name) {
  category = name;
  renderCats();
  $('guide').textContent = `${name}: ${CATEGORIES.find(c => c.name === name)?.hint ?? ''}`;
}

// ---------- saved items ----------

function renderCats() {
  const counts = {};
  for (const s of saved) counts[s.label] = (counts[s.label] ?? 0) + 1;
  $('cats').replaceChildren(...CATEGORIES.map((c, i) => {
    const b = document.createElement('button');
    b.className = 'btn cat' + (c.name === category ? ' active' : '');
    b.innerHTML = `<kbd>${i + 1}</kbd> ${c.name} <span class="count">${counts[c.name] ?? 0}</span>`;
    b.onclick = () => selectCategory(c.name);
    return b;
  }));
}

function renderSaved() {
  renderCats();
  $('total').textContent = saved.length;
  $('recent').replaceChildren(...saved.slice(-RECENT).reverse().map(s => {
    const cell = document.createElement('figure');
    cell.className = 'thumb small';
    const c = document.createElement('canvas');
    drawSketch(c, s.drawing, { size: 72, pad: 6, dots: 'start' });
    const cap = document.createElement('figcaption');
    cap.textContent = s.label;
    const x = document.createElement('button');
    x.className = 'del'; x.textContent = '×'; x.title = 'delete';
    x.onclick = () => remove(s.key_id);
    cell.append(c, cap, x);
    return cell;
  }));
}

// ---------- export / import ----------

function exportAll() {
  if (!saved.length) return say('Nothing to export.');
  const d = new Date(), p = n => String(n).padStart(2, '0');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(saved.map(s => JSON.stringify(s) + '\n'), { type: 'application/x-ndjson' }));
  a.download = `handdrawn_features_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.ndjson`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importFile(file) {
  const have = new Set(saved.map(s => s.key_id));
  let added = 0, dup = 0;
  const r = await readNdjson(file.stream(), rec => {
    if (!isDrawing(rec.drawing)) throw new Error('no drawing');
    const key_id = rec.key_id ?? newId();
    if (have.has(key_id)) return void dup++;
    have.add(key_id);
    saved.push({ ...rec, label: rec.label ?? rec.word, key_id });
    added++;
  });
  persist();
  renderSaved();
  say(`Imported ${added}, skipped ${dup} duplicate(s)` + (r.bad ? `, ${r.bad} invalid line(s)` : '') + '.');
}

// ---------- wiring ----------

$('save').onclick = save;
$('undo').onclick = undo;
$('clear').onclick = clearPad;
$('export').onclick = exportAll;
$('import').onchange = e => { if (e.target.files[0]) importFile(e.target.files[0]); e.target.value = ''; };
$('wipe').onclick = () => {
  if (saved.length && confirm(`Delete all ${saved.length} saved drawings? (Export first if you need them.)`)) {
    saved = []; persist(); renderSaved();
  }
};
$('showGuide').onchange = e => { $('guide').hidden = !e.target.checked; };

addEventListener('keydown', e => {
  if (e.target.closest?.('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
  const n = +e.key;
  if (n >= 1 && n <= CATEGORIES.length) selectCategory(CATEGORIES[n - 1].name);
  else if (e.key === 'Enter') { e.preventDefault(); save(); }
  else if (e.key === 'Backspace' || e.key === 'Escape') { e.preventDefault(); clearPad(); }
  else if (e.key === 'z') undo();
});

selectCategory(category);
renderSaved();
redraw();

// keep keyboard shortcuts from also triggering a focused button
addEventListener('click', e => e.target.closest?.('button')?.blur());
