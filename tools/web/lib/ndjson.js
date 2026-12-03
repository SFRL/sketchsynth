// Streaming ndjson reader. Works on any ReadableStream<Uint8Array> (File.stream(), Blob.stream(), fetch body).

const tick = () => new Promise(r => setTimeout(r));

/**
 * Parse ndjson incrementally, calling onRecord(obj) per line.
 * Stops (and cancels the stream) after `limit` records.
 * Returns {count, bad, truncated, bytes}.
 */
export async function readNdjson(stream, onRecord, { limit = Infinity, onProgress } = {}) {
  let bytes = 0, count = 0, bad = 0, buf = '', last = performance.now();
  const counter = new TransformStream({
    transform(chunk, ctl) { bytes += chunk.byteLength; ctl.enqueue(chunk); },
  });
  const reader = stream.pipeThrough(counter).pipeThrough(new TextDecoderStream()).getReader();

  // returns true when the limit was reached
  const handle = line => {
    if (!line.trim()) return false;
    try { onRecord(JSON.parse(line)); count++; } catch { bad++; }
    return count >= limit;
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const lines = (buf + value).split('\n');
    buf = lines.pop();
    for (const line of lines) {
      if (handle(line)) { await reader.cancel(); return { count, bad, truncated: true, bytes }; }
    }
    if (onProgress && performance.now() - last > 50) {
      onProgress({ bytes, count });
      await tick(); // let the page repaint
      last = performance.now();
    }
  }
  handle(buf); // last line without trailing newline
  return { count, bad, truncated: false, bytes };
}

/** Label of a record: `label` (shared format) or `word` (Quick, Draw!). */
export const labelOf = rec => rec.label ?? rec.word;

/** A drawing is a list of strokes, each [xs, ys, (ts)] with equal-length arrays. */
export function isDrawing(d) {
  return Array.isArray(d) && d.length > 0 && d.every(s =>
    Array.isArray(s) && Array.isArray(s[0]) && Array.isArray(s[1]) && s[0].length === s[1].length);
}

export const pointCount = drawing => drawing.reduce((n, s) => n + s[0].length, 0);
