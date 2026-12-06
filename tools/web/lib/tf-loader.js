// Lazy TensorFlow.js loader. Pages are served from the repo root, so the app's own copy (same version as the
// app, so saved models load there) is at ../../node_modules. Falls back to the CDN. Exposes the global `tf`.

const LOCAL = '../../node_modules/@tensorflow/tfjs/dist/tf.min.js';
const CDN = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@3.14.0/dist/tf.min.js';

const inject = src => new Promise((resolve, reject) => {
  const s = document.createElement('script');
  s.src = src;
  s.onload = resolve;
  s.onerror = () => { s.remove(); reject(new Error(`could not load ${src}`)); };
  document.head.append(s);
});

let pending;

/** -> {note}. `note` is non-empty when the CDN fallback was used. Rejects if neither source works. */
export function loadTf() {
  return pending ??= (async () => {
    if (globalThis.tf) return { note: '' };
    try { await inject(LOCAL); return { note: '' }; } catch { /* fall through to the CDN */ }
    await inject(CDN);
    return { note: `Local TF.js not found at ${LOCAL} (serve from the repo root; run npm install there). Using the CDN copy (3.14.0).` };
  })().catch(err => { pending = null; throw err; });
}
