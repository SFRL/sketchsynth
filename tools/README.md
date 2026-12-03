# SketchSynth dataset tools

Tools for building the training set of the sketch **feature** classifier: the small CNN that labels the last few points of a stroke as an angle, curve or line.

Feature labels: `acute`, `right`, `obtuse`, `narrow_curve`, `wide_curve`, `line`.

```
tools/
  web/        browser tools: dataset viewer and drawing/labelling tool (no build step)
  scripts/    Python: segment Quick, Draw! shapes into features, convert old .npz files
  datasets/   local data, git-ignored (Quick, Draw! raw files are ~2 GB)
```

## Setup

```sh
python3 -m venv tools/.venv
tools/.venv/bin/pip install -r tools/requirements.txt
```

Datasets are not in git. Put the Quick, Draw! **raw** files (`full_raw_<shape>.ndjson` for triangle, square, hexagon, octagon, zigzag, circle, squiggle, line) in `tools/datasets/quickdraw/`. Get them from the iCloud PhD folder (`Stage_2/Machine Learning Setup/datasets/QuickDraw_Shapes`) or from the public bucket: `https://storage.googleapis.com/quickdraw_dataset/full/raw/<shape>.ndjson`, renamed to `full_raw_<shape>.ndjson`.

## Browser tools

```sh
cd tools/web && python3 -m http.server 8000   # then open http://localhost:8000
```

(The pages use ES modules, so `file://` will not work.)

- **Viewer** (`viewer.html`): drop in `.ndjson`, `.json`, `.npz` or `.npy` files to browse every sketch, with filters by file, label and stroke count. Large ndjson files are streamed, and loading stops at "max items per file". Numeric `.npz` files (e.g. the 28x28 CNN test sets) show as images. Stroke-3 `.npz` files contain pickled arrays and must be converted first (see below).
- **Draw** (`draw.html`): draw a feature, pick its category (keys 1-6), and save it with Enter. Drawings persist in localStorage. **Export** writes `handdrawn_features_<date>.ndjson` in the same format as the segmenter output, and **Import** merges earlier exports.

## Segmenting shapes into features

```sh
tools/.venv/bin/python tools/scripts/segment_shapes.py --max-per-shape 5000 --preview
```

This writes `tools/datasets/features/<label>.ndjson`, plus `stats.json` (accepted and rejected counts per shape) and `preview.png` (a random sample per label). Every drawing must be a **single stroke**. Heuristics per source shape:

| Source | Check | Cut | Gives |
|---|---|---|---|
| triangle, square, hexagon, octagon | closed; RDP simplification has exactly 3/4/6/8 corners | each corner, with equal straight arms along its edges | acute / right / obtuse |
| zigzag | at least 2 corners | each inner vertex | mostly acute |
| circle | closed, roughly round, about 360° of turning, no sharp corners | quadrants and halves around the bbox centre, with a random rotation per drawing | wide / narrow curves |
| squiggle | none | lobes between inflection points, smooth only | wide / narrow curves |
| line | chord / path length >= 0.97 | whole stroke | line |

Labels come from what is **measured**, not from the source shape, so a sloppy 60° square corner ends up as `acute`:
- **Corners:** under 75° is acute, 75-105° is right, 105-160° is obtuse. Corners also need straight arms and a sharp, not rounded, vertex.
- **Curves:** by total turning. 30-110° (a gentle bend) is `wide_curve`, and 130-240° (a tight U-turn) is `narrow_curve`. Turning between those ranges is dropped as ambiguous.

All thresholds are in `Config` at the top of `segment_shapes.py`.

Record format (one JSON per line, compatible with Quick, Draw!):

```json
{"label": "acute", "source": "quickdraw/triangle", "key_id": "4848879067463680", "part": "corner 1",
 "measure": {"angle": 52.3}, "drawing": [[[x0, x1, ...], [y0, y1, ...], [t0, t1, ...]]]}
```

`t` (ms) is left out when a cut wraps around the start of a closed stroke.

## Converting older stroke-3 datasets

```sh
tools/.venv/bin/python tools/scripts/convert_npz.py tools/datasets/study/shape_features0.1.npz
```

This turns pickled stroke-3 arrays (`[dx, dy, pen_lifted]`) into ndjson the viewer can open. The label is the array name, or the matching `*_labels` array when one exists.
