"""Convert stroke-3 .npz datasets (pickled object arrays) to ndjson for the viewer.

Stroke-3 is the sketch-rnn format: each sketch is an (N, 3) array of
[dx, dy, pen_lifted] rows, where pen_lifted = 1 ends a stroke. Every object
array in the npz becomes a set of records whose label is the array name
(e.g. "lines", "curved", "train_data"). If a matching "<prefix>_labels" array
exists (e.g. train_data + train_labels), its value is used as the label instead.
Numeric arrays (e.g. 28x28 images) are skipped; the viewer reads those directly.

Usage:
  tools/.venv/bin/python tools/scripts/convert_npz.py file.npz [--out file.ndjson]
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np


def stroke3_to_drawing(sketch: np.ndarray) -> list:
    """(N, 3) [dx, dy, pen] -> [[xs, ys], ...] in absolute coordinates."""
    sketch = np.asarray(sketch)
    xy = np.cumsum(sketch[:, :2], axis=0)
    ends = np.flatnonzero(sketch[:, 2] == 1) + 1
    strokes = [s for s in np.split(xy, ends) if len(s)]
    return [[s[:, 0].tolist(), s[:, 1].tolist()] for s in strokes]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("npz", type=Path)
    parser.add_argument("--out", type=Path, help="default: next to the input, .ndjson")
    args = parser.parse_args()

    data = np.load(args.npz, allow_pickle=True, encoding="latin1")
    out = args.out or args.npz.with_suffix(".ndjson")
    counts = {}
    with out.open("w") as fh:
        for name in data.files:
            arr = data[name]
            if arr.dtype != object:
                continue
            labels_name = name[: -len("_data")] + "_labels" if name.endswith("_data") else None
            labels = data[labels_name] if labels_name in data.files else None
            for i, sketch in enumerate(arr):
                label = str(labels[i].tolist()) if labels is not None else name
                record = {
                    "label": label,
                    "source": f"{args.npz.name}/{name}",
                    "key_id": f"{name}-{i}",
                    "drawing": stroke3_to_drawing(sketch),
                }
                fh.write(json.dumps(record, separators=(",", ":")) + "\n")
            counts[name] = len(arr)
    print(f"wrote {out}: {counts or 'no object arrays found'}")


if __name__ == "__main__":
    main()
