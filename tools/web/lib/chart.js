// Tiny canvas line chart: one line per series, x = epoch.
/** series: [{name, color, values: number[]}] */
export function drawChart(canvas, title, series, { w = 360, h = 200 } = {}) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = w * dpr; canvas.height = h * dpr;
  canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const m = { l: 40, r: 10, t: 24, b: 22 };
  const vals = series.flatMap(s => s.values).filter(Number.isFinite);
  const lo = Math.min(0, ...vals), hi = Math.max(1e-6, ...vals);
  const n = Math.max(2, ...series.map(s => s.values.length));
  const X = i => m.l + (w - m.l - m.r) * i / (n - 1), Y = v => h - m.b - (h - m.t - m.b) * (v - lo) / (hi - lo);

  ctx.font = '11px system-ui, sans-serif';
  ctx.fillStyle = '#222';
  ctx.fillText(title, m.l, 14);
  ctx.strokeStyle = '#d4d4d0'; ctx.fillStyle = '#777'; ctx.lineWidth = 1;
  for (let k = 0; k <= 4; k++) { // horizontal grid + y labels
    const v = lo + (hi - lo) * k / 4;
    ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke();
    ctx.fillText(v.toFixed(2), 4, Y(v) + 3);
  }
  for (let i = 0; i < n; i++) if (n <= 12 || i % Math.ceil(n / 10) === 0) ctx.fillText(i + 1, X(i) - 3, h - 8);

  let lx = w - m.r;
  for (const s of [...series].reverse()) { // legend, right aligned
    ctx.fillStyle = s.color;
    lx -= ctx.measureText(s.name).width + 14;
    ctx.fillRect(lx, 8, 8, 8);
    ctx.fillText(s.name, lx + 11, 15);
    ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.beginPath();
    s.values.forEach((v, i) => i ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v)));
    ctx.stroke();
    s.values.forEach((v, i) => { ctx.beginPath(); ctx.arc(X(i), Y(v), 2.5, 0, 7); ctx.fill(); });
  }
}
