# Datasets

| Folder | Contents | In git |
|---|---|---|
| `quickdraw/` | `full_raw_<shape>.ndjson`: raw Quick, Draw! drawings for circle, hexagon, line, octagon, square, squiggle, triangle and zigzag (~1.9 GB). `processed_<shape>.npz`: an earlier preprocessed (stroke-3) subset of the same shapes. | The raw files are not (over GitHub's 100 MB file limit): run `python3 tools/scripts/download_quickdraw.py`. The `processed_*.npz` files are. |
| `features/` | Output of `tools/scripts/segment_shapes.py`: one ndjson per feature label (acute, right, obtuse, narrow_curve, wide_curve, line), plus `stats.json` and `preview.png`. | yes |
| `study/` | Earlier feature and shape datasets from the PhD's Stage 2 machine-learning setup: stroke-3 `shape_features*.npz` (with `shape_features0.1.ndjson` converted for the viewer), `shape_categories.npz`, and 28x28 CNN test sets `test_dataset_sketch_feature_cnn_input(28,28)*.npz`. | yes |

To rebuild `features/` from scratch:

```sh
python3 tools/scripts/download_quickdraw.py
tools/.venv/bin/python tools/scripts/segment_shapes.py --max-per-shape 5000 --preview
```

## Licence and attribution

The Quick, Draw! drawings, and everything derived from them here (`quickdraw/`, `features/`, and the Quick, Draw!-based files in `study/`), come from the [Quick, Draw! dataset](https://github.com/googlecreativelab/quickdraw-dataset) by Google, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The segmented features in `features/` are modified versions: single-stroke shapes cut into corners, curves and lines.
