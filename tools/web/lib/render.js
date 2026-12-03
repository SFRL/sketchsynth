// Canvas rendering of sketches (list of strokes [xs, ys, ts?]) and grayscale images.

const strokeColor = (i, n) => n > 1 ? `hsl(${(i * 67) % 360} 65% 38%)` : '#222';

/** Size a canvas to `size` CSS pixels (square), HiDPI aware; returns its 2d context in CSS pixel units. */
export function prepareCanvas(canvas, size) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = canvas.height = Math.round(size * dpr);
  canvas.style.width = canvas.style.height = size + 'px';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);
  return ctx;
}

/**
 * Draw strokes with the transform x' = x*scale + ox.
 * dots: 'start' marks each stroke start, 'all' marks every point, null marks nothing.
 * Strokes get different colours when there are several (so order/direction is visible).
 */
export function drawStrokes(ctx, drawing, { scale = 1, ox = 0, oy = 0, lineWidth = 2, dots = 'start' } = {}) {
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.lineWidth = lineWidth;
  drawing.forEach(([xs, ys], i) => {
    ctx.strokeStyle = ctx.fillStyle = strokeColor(i, drawing.length);
    const px = k => xs[k] * scale + ox, py = k => ys[k] * scale + oy;
    ctx.beginPath();
    xs.forEach((_, k) => k ? ctx.lineTo(px(k), py(k)) : ctx.moveTo(px(k), py(k)));
    ctx.stroke();
    if (dots === 'all') xs.forEach((_, k) => { ctx.beginPath(); ctx.arc(px(k), py(k), 2, 0, 7); ctx.fill(); });
    if (dots) { ctx.beginPath(); ctx.arc(px(0), py(0), lineWidth * 1.8, 0, 7); ctx.fill(); }
  });
}

export function boundingBox(drawing) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [xs, ys] of drawing) {
    for (let k = 0; k < xs.length; k++) {
      x0 = Math.min(x0, xs[k]); x1 = Math.max(x1, xs[k]);
      y0 = Math.min(y0, ys[k]); y1 = Math.max(y1, ys[k]);
    }
  }
  return { x0, y0, x1, y1 };
}

/** Draw a sketch scaled to fit a square canvas of `size` CSS px, aspect preserved and centred. */
export function drawSketch(canvas, drawing, { size = 120, pad = 10, lineWidth = size > 200 ? 3 : 1.5, dots = 'start' } = {}) {
  const ctx = prepareCanvas(canvas, size);
  const { x0, y0, x1, y1 } = boundingBox(drawing);
  const scale = (size - 2 * pad) / Math.max(x1 - x0, y1 - y0, 1e-6);
  const ox = (size - (x1 - x0) * scale) / 2 - x0 * scale;
  const oy = (size - (y1 - y0) * scale) / 2 - y0 * scale;
  drawStrokes(ctx, drawing, { scale, ox, oy, lineWidth, dots });
}

/** Draw a w*h grayscale image stored in arr[off .. off+w*h), values mapped from [lo, hi] to 0..255. */
export function drawGray(canvas, arr, off, w, h, { lo = 0, hi = 1, invert = false, size = 120 } = {}) {
  canvas.width = w; canvas.height = h;
  canvas.style.width = canvas.style.height = size + 'px';
  canvas.classList.add('pixelated');
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const k = 255 / (hi - lo || 1);
  for (let i = 0; i < w * h; i++) {
    let v = Math.max(0, Math.min(255, (arr[off + i] - lo) * k));
    if (invert) v = 255 - v;
    img.data.set([v, v, v, 255], i * 4);
  }
  ctx.putImageData(img, 0, 0);
}
