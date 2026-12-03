"""Cut Quick, Draw! shapes into a labelled dataset of sketch features.

Feature labels: acute, right, obtuse (corners), narrow_curve, wide_curve, line.

Sources and heuristics (every drawing must be a single stroke):
  triangle, square, hexagon, octagon  closed polygons. The stroke is simplified
      (Ramer-Douglas-Peucker), it must have exactly the expected number of
      corners (3/4/6/8), and each corner is cut out with two equal arms along
      its edges. The label comes from the measured angle, not the shape, so a
      sloppy square corner of 60 degrees ends up as "acute".
  zigzag  open polyline; every inner vertex is cut out like a polygon corner.
  circle  must be closed, round and free of sharp corners. Split by the
      bounding-box centre into quadrants (about 90 degrees of arc) and halves
      (about 180 degrees). The rotation offset is random per drawing.
  squiggle  split at inflection points into single-bend lobes.
  line  must be nearly straight (chord / path length >= 0.97).

Curves are labelled by their total turning: wide_curve for a gentle bend
(30-110 degrees by default), narrow_curve for a tight U-turn (130-240 degrees).
Anything between the ranges is dropped as ambiguous.

Output: one ndjson file per label in --out, in the same format as Quick, Draw!
plus "label", "source", "part" and "measure" fields, and a stats.json with
acceptance/rejection counts.

Example:
  tools/.venv/bin/python tools/scripts/segment_shapes.py \
      --input-dir tools/datasets/quickdraw --out tools/datasets/features \
      --max-per-shape 5000 --preview
"""

from __future__ import annotations

import argparse
import json
import random
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

from sketch_geometry import (
    angle_at,
    bbox_centre,
    corner_sharpness,
    max_step_turn,
    cumulative_length,
    dedupe,
    diag,
    heading_changes,
    rdp,
    resample,
    straightness,
    to_points,
    total_turning,
)

LABELS = ["acute", "right", "obtuse", "narrow_curve", "wide_curve", "line"]
POLYGON_CORNERS = {"triangle": 3, "square": 4, "hexagon": 6, "octagon": 8}


class Config:
    rdp_frac = 0.05  # RDP tolerance as a fraction of the bbox diagonal
    corner_max = 160.0  # vertices flatter than this are not corners
    acute_max = 75.0  # angle < acute_max -> acute
    right_max = 105.0  # acute_max <= angle < right_max -> right, else obtuse
    obtuse_max = 160.0
    arm_frac = 0.6  # corner arm length as a fraction of the shorter adjacent edge
    arm_straightness = 0.93  # each arm of a corner must be roughly straight
    corner_sharpness = 0.5  # share of a corner's turning within 2 of 24 resampled steps
    curve_max_step = 35.0  # curves: max heading change per step (of 16) in degrees
    close_gap = 0.2  # closed shapes: start-end gap as a fraction of diag
    wide_turn = (30.0, 110.0)
    narrow_turn = (130.0, 240.0)
    line_straightness = 0.97
    min_points = 4


def label_angle(angle: float, cfg: Config) -> str | None:
    if angle < cfg.acute_max:
        return "acute"
    if angle < cfg.right_max:
        return "right"
    if angle < cfg.obtuse_max:
        return "obtuse"
    return None


def label_curve(piece: np.ndarray, turning: float, cfg: Config) -> str | None:
    if max_step_turn(piece) > cfg.curve_max_step:
        return None  # contains a sharp corner, not a smooth curve
    t = abs(turning)
    if cfg.wide_turn[0] <= t < cfg.wide_turn[1]:
        return "wide_curve"
    if cfg.narrow_turn[0] <= t <= cfg.narrow_turn[1]:
        return "narrow_curve"
    return None


def is_closed(pts: np.ndarray, cfg: Config) -> bool:
    return np.hypot(*(pts[-1] - pts[0])) <= cfg.close_gap * diag(pts)


# ---------------------------------------------------------------- corners


def find_corners(pts: np.ndarray, closed: bool, cfg: Config) -> list[int]:
    """Indices (into pts) of corner vertices, after removing flat RDP vertices."""
    eps = cfg.rdp_frac * diag(pts)
    idx = list(rdp(pts, eps))
    if closed and len(idx) > 3 and np.hypot(*(pts[idx[-1]] - pts[idx[0]])) < 2 * eps:
        idx.pop()  # end point lands on the start point: same vertex

    # Repeatedly drop the flattest vertex until every remaining one is a corner.
    while len(idx) >= 3:
        n = len(idx)
        candidates = range(n) if closed else range(1, n - 1)
        angles = {k: angle_at(pts[idx[k - 1]], pts[idx[k]], pts[idx[(k + 1) % n]]) for k in candidates}
        if not angles:
            break
        k = max(angles, key=angles.get)
        if angles[k] <= cfg.corner_max:
            break
        idx.pop(k)
    return idx if closed else idx[1:-1]


def cut_corners(pts, times, closed: bool, cfg: Config):
    """Yield (slice_pts, slice_times, angle) for each corner of the stroke."""
    corners = find_corners(pts, closed, cfg)
    if closed:
        s = cumulative_length(np.vstack([pts, pts[:1]]))
        total = s[-1]
        s = s[:-1]
        neighbours = [(corners[j - 1], corners[(j + 1) % len(corners)]) for j in range(len(corners))]
    else:
        s = cumulative_length(pts)
        total = None
        ends = [0] + corners + [len(pts) - 1]
        neighbours = [(ends[j], ends[j + 2]) for j in range(len(corners))]

    for c, (p, q) in zip(corners, neighbours):
        if closed:
            l_in, l_out = (s[c] - s[p]) % total, (s[q] - s[c]) % total
            offset = (s - s[c] + total / 2) % total - total / 2
        else:
            l_in, l_out = s[c] - s[p], s[q] - s[c]
            offset = s - s[c]
        arm = cfg.arm_frac * min(l_in, l_out)
        if arm <= 0:
            continue
        sel = np.flatnonzero(np.abs(offset) <= arm)
        sel = sel[np.argsort(offset[sel])]
        if len(sel) < cfg.min_points:
            continue
        piece = pts[sel]
        vertex = int(np.flatnonzero(sel == c)[0])
        arms = piece[: vertex + 1], piece[vertex:]
        if min(len(a) for a in arms) < 2 or min(straightness(a) for a in arms) < cfg.arm_straightness:
            continue
        if corner_sharpness(piece) < cfg.corner_sharpness:
            continue  # rounded corner
        piece_times = times[sel] if times is not None else None
        if piece_times is not None and np.any(np.diff(piece_times) < 0):
            piece_times = None  # slice wraps around the stroke start
        yield piece, piece_times, angle_at(piece[0], pts[c], piece[-1])


# ----------------------------------------------------------------- curves


def is_round(pts: np.ndarray, cfg: Config) -> str | None:
    """Return a rejection reason, or None if the stroke is a usable circle."""
    if not is_closed(pts, cfg):
        return "circle_not_closed"
    w, h = pts.max(0) - pts.min(0)
    if h == 0 or not 0.5 <= w / h <= 2:
        return "circle_aspect"
    r = resample(pts, 64)
    if not 300 <= abs(heading_changes(r).sum()) <= 450:
        return "circle_turning"
    if np.abs(heading_changes(r)).max() > 40:
        return "circle_has_corner"
    return None


def cut_sectors(pts, times, k: int, offset: float, cfg: Config):
    """Split a closed stroke into k angular sectors around the bbox centre."""
    centre = bbox_centre(pts)
    theta = np.arctan2(pts[:, 1] - centre[1], pts[:, 0] - centre[0])
    sector = (((theta - offset) % (2 * np.pi)) // (2 * np.pi / k)).astype(int)
    breaks = np.flatnonzero(np.diff(sector)) + 1
    runs = np.split(np.arange(len(pts)), breaks)
    if len(runs) > 1 and sector[runs[0][0]] == sector[runs[-1][0]]:
        runs = [np.concatenate([runs[-1], runs[0]])] + runs[1:-1]  # wraps around the start
    expected = cumulative_length(pts)[-1] / k
    for run in runs:
        piece = pts[run]
        if len(piece) < cfg.min_points or cumulative_length(piece)[-1] < 0.5 * expected:
            continue
        piece_times = times[run] if times is not None else None
        if piece_times is not None and np.any(np.diff(piece_times) < 0):
            piece_times = None
        yield piece, piece_times, total_turning(piece, 16)


def cut_lobes(pts, cfg: Config, n: int = 96):
    """Split a squiggle at inflection points; returns resampled lobes (no times)."""
    r = resample(pts, n)
    turn = np.convolve(heading_changes(r), np.ones(5) / 5, mode="same")
    sign = np.sign(turn)
    for i in range(1, len(sign)):  # treat near-straight bits as continuing the current bend
        if abs(turn[i]) < 1 or sign[i] == 0:
            sign[i] = sign[i - 1]
    breaks = np.flatnonzero(np.diff(sign)) + 1
    for run in np.split(np.arange(len(sign)), breaks):
        if len(run) < 6:
            continue
        piece = r[run[0] : run[-1] + 3]  # heading change i spans points i..i+2
        yield piece, None, total_turning(piece, 16)


# ------------------------------------------------------------------ driver


def segment_drawing(word: str, drawing: list, cfg: Config, rng: random.Random):
    """Yield (label, part, measure, piece, times) or a rejection reason string."""
    if len(drawing) != 1:
        yield "multi_stroke"
        return
    pts, times = dedupe(*to_points(drawing[0]))
    if len(pts) < cfg.min_points or diag(pts) == 0:
        yield "too_few_points"
        return

    if word in POLYGON_CORNERS:
        if not is_closed(pts, cfg):
            yield "not_closed"
            return
        if len(find_corners(pts, True, cfg)) != POLYGON_CORNERS[word]:
            yield "wrong_corner_count"
            return
        for j, (piece, t, angle) in enumerate(cut_corners(pts, times, True, cfg)):
            label = label_angle(angle, cfg)
            yield (label, f"corner {j}", {"angle": round(angle, 1)}, piece, t) if label else "corner_too_flat"

    elif word == "zigzag":
        if len(find_corners(pts, False, cfg)) < 2:
            yield "too_few_corners"
            return
        for j, (piece, t, angle) in enumerate(cut_corners(pts, times, False, cfg)):
            label = label_angle(angle, cfg)
            yield (label, f"corner {j}", {"angle": round(angle, 1)}, piece, t) if label else "corner_too_flat"

    elif word == "circle":
        reason = is_round(pts, cfg)
        if reason:
            yield reason
            return
        for k, name in [(4, "quadrant"), (2, "half")]:
            offset = rng.uniform(0, 2 * np.pi)
            for j, (piece, t, turning) in enumerate(cut_sectors(pts, times, k, offset, cfg)):
                label = label_curve(piece, turning, cfg)
                yield (label, f"{name} {j}", {"turning": round(turning, 1)}, piece, t) if label else "curve_ambiguous"

    elif word == "squiggle":
        for j, (piece, t, turning) in enumerate(cut_lobes(pts, cfg)):
            label = label_curve(piece, turning, cfg)
            yield (label, f"lobe {j}", {"turning": round(turning, 1)}, piece, t) if label else "curve_ambiguous"

    elif word == "line":
        st = straightness(pts)
        if st < cfg.line_straightness or len(rdp(pts, 0.03 * diag(pts))) != 2:
            yield "line_not_straight"
            return
        yield "line", "whole", {"straightness": round(st, 3)}, pts, times

    else:
        yield "unsupported_shape"


def to_record(label, word, key_id, part, measure, piece, times):
    stroke = [np.round(piece[:, 0], 1).tolist(), np.round(piece[:, 1], 1).tolist()]
    if times is not None:
        stroke.append(times.astype(int).tolist())
    return {
        "label": label,
        "source": f"quickdraw/{word}",
        "key_id": key_id,
        "part": part,
        "measure": measure,
        "drawing": [stroke],
    }


def read_ndjson(path: Path, limit: int, recognized_only: bool):
    taken = 0
    with path.open() as fh:
        for line in fh:
            item = json.loads(line)
            if recognized_only and not item.get("recognized", True):
                continue
            yield item
            taken += 1
            if taken >= limit:
                return


def save_preview(records: dict, out: Path, per_label: int = 24, seed: int = 0):
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    rng = random.Random(seed)
    labels = [lab for lab in LABELS if records.get(lab)]
    fig, axes = plt.subplots(len(labels), per_label, figsize=(per_label * 0.9, len(labels) * 1.1))
    axes = np.atleast_2d(axes)
    for row, label in zip(axes, labels):
        sample = rng.sample(records[label], min(per_label, len(records[label])))
        row[0].set_title(label, loc="left", fontsize=9)
        for ax, rec in zip(row, sample + [None] * per_label):
            ax.axis("off")
            if rec is None:
                continue
            xs, ys = rec["drawing"][0][:2]
            ax.plot(xs, ys, "k-", lw=1)
            ax.plot(xs[0], ys[0], "r.", ms=3)
            ax.set_aspect("equal")
            ax.invert_yaxis()
    fig.tight_layout()
    fig.savefig(out, dpi=110)
    plt.close(fig)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    datasets = Path(__file__).resolve().parent.parent / "datasets"
    parser.add_argument("--input-dir", type=Path, default=datasets / "quickdraw")
    parser.add_argument("--out", type=Path, default=datasets / "features")
    parser.add_argument(
        "--shapes",
        nargs="+",
        default=["triangle", "square", "hexagon", "octagon", "zigzag", "circle", "squiggle", "line"],
    )
    parser.add_argument("--max-per-shape", type=int, default=5000, help="drawings read per shape file")
    parser.add_argument("--max-per-label", type=int, default=20000, help="cap on features written per label")
    parser.add_argument("--include-unrecognized", action="store_true")
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--preview", action="store_true", help="also write preview.png")
    args = parser.parse_args()

    cfg = Config()
    rng = random.Random(args.seed)
    records: dict[str, list] = defaultdict(list)
    stats: dict[str, Counter] = {}

    for word in args.shapes:
        path = args.input_dir / f"full_raw_{word}.ndjson"
        if not path.exists():
            print(f"skip {word}: {path} not found")
            continue
        counter = Counter()
        for item in read_ndjson(path, args.max_per_shape, not args.include_unrecognized):
            counter["drawings"] += 1
            produced = False
            for result in segment_drawing(word, item["drawing"], cfg, rng):
                if isinstance(result, str):
                    counter[f"reject:{result}"] += 1
                    continue
                label, part, measure, piece, times = result
                records[label].append(to_record(label, word, item["key_id"], part, measure, piece, times))
                counter[f"feature:{label}"] += 1
                produced = True
            counter["drawings_used"] += produced
        stats[word] = counter
        print(word, dict(sorted(counter.items())))

    args.out.mkdir(parents=True, exist_ok=True)
    written = {}
    for label in LABELS:
        items = records.get(label, [])
        rng.shuffle(items)
        items = items[: args.max_per_label]
        records[label] = items
        with (args.out / f"{label}.ndjson").open("w") as fh:
            for rec in items:
                fh.write(json.dumps(rec, separators=(",", ":")) + "\n")
        written[label] = len(items)

    (args.out / "stats.json").write_text(
        json.dumps({"written": written, "per_shape": {k: dict(v) for k, v in stats.items()}}, indent=2)
    )
    print("written", written)
    if args.preview and any(written.values()):
        save_preview(records, args.out / "preview.png", seed=args.seed)
        print("preview", args.out / "preview.png")


if __name__ == "__main__":
    main()
