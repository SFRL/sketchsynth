// Sketch -> 28x28 binary image, matching the app's inference preprocessing exactly:
//   src/scripts/tensorflowModel.ts  createSketchImage (canvas drawing, bounding box scaling) followed by
//   preprocessSketch (tf.browser.fromPixels -> resizeBilinear [28,28] -> /255 -> ceil; strokes 1, background 0).
// Needs the global `tf` (see tf-loader.js) and a DOM canvas. `bounds` is pure.

export const SIZE = 28;
const DRAW = 100; // the app draws into a 100x100 region, then resizes to 28x28

/** Bounding box over all points of all strokes, or null when there are no points or it has zero size. */
export function bounds(drawing) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [xs, ys] of drawing) {
    for (let i = 0; i < xs.length; i++) {
      if (xs[i] < minX) minX = xs[i];
      if (xs[i] > maxX) maxX = xs[i];
      if (ys[i] < minY) minY = ys[i];
      if (ys[i] > maxY) maxY = ys[i];
    }
  }
  const w = maxX - minX, h = maxY - minY;
  return Math.max(w, h) > 0 ? { minX, minY, w, h } : null; // also null for NaN / no points
}

/** createSketchImage: the 100x100 RGBA ImageData of the sketch (white lines on black). */
function sketchImage(ctx, drawing, { minX, minY, w, h }) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, DRAW, DRAW);
  ctx.lineWidth = 0.5;
  ctx.strokeStyle = 'white';
  const s = DRAW / Math.max(w, h);
  for (const [X, Y] of drawing) {
    ctx.beginPath();
    ctx.moveTo((X[0] - minX) * s, (Y[0] - minY) * s);
    for (let i = 0; i < X.length; i++) ctx.lineTo((X[i] - minX) * s, (Y[i] - minY) * s);
    ctx.stroke();
  }
  return ctx.getImageData(0, 0, DRAW, DRAW);
}

/** Rasterise drawings (all must have valid `bounds`) -> Uint8Array(n * 28 * 28) of 0/1. */
export async function rasterise(drawings, { batch = 256, onProgress } = {}) {
  const canvas = document.createElement('canvas'); // default 300x150, like the app
  const ctx = canvas.getContext('2d');
  const out = new Uint8Array(drawings.length * SIZE * SIZE);
  for (let start = 0; start < drawings.length; start += batch) {
    const n = Math.min(batch, drawings.length - start);
    const px = new Int32Array(n * DRAW * DRAW);
    for (let k = 0; k < n; k++) {
      const d = drawings[start + k];
      const rgba = sketchImage(ctx, d, bounds(d)).data;
      for (let p = 0; p < DRAW * DRAW; p++) px[k * DRAW * DRAW + p] = rgba[p * 4]; // fromPixels(imgData, 1) keeps channel R
    }
    const bin = tf.tidy(() => tf.image.resizeBilinear(tf.tensor4d(px, [n, DRAW, DRAW, 1], 'int32'), [SIZE, SIZE]).toFloat().div(255).ceil());
    out.set(await bin.data(), start * SIZE * SIZE);
    bin.dispose();
    onProgress?.(start + n, drawings.length);
    await tf.nextFrame();
  }
  return out;
}
