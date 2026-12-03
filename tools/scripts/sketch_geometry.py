"""Geometry helpers for single-stroke sketches.

A stroke is handled as an (N, 2) float array of x/y points, with an optional
(N,) array of timestamps carried alongside. Coordinates are in whatever pixel
space the source uses; every tolerance below is given relative to the stroke's
bounding-box diagonal, so the heuristics are scale-independent.
"""

from __future__ import annotations

import numpy as np


def to_points(stroke: list) -> tuple[np.ndarray, np.ndarray | None]:
    """Quick, Draw! stroke [[xs], [ys], ([ts])] -> (points, times)."""
    pts = np.column_stack([stroke[0], stroke[1]]).astype(float)
    times = np.asarray(stroke[2], dtype=float) if len(stroke) > 2 else None
    return pts, times


def dedupe(pts: np.ndarray, times: np.ndarray | None = None):
    """Drop consecutive duplicate points (they break angle calculations)."""
    if len(pts) < 2:
        return pts, times
    keep = np.ones(len(pts), bool)
    keep[1:] = np.any(np.diff(pts, axis=0) != 0, axis=1)
    return pts[keep], (times[keep] if times is not None else None)


def diag(pts: np.ndarray) -> float:
    """Bounding-box diagonal."""
    return float(np.hypot(*(pts.max(0) - pts.min(0))))


def bbox_centre(pts: np.ndarray) -> np.ndarray:
    return (pts.max(0) + pts.min(0)) / 2


def cumulative_length(pts: np.ndarray) -> np.ndarray:
    """Arc length at each point, starting at 0."""
    seg = np.hypot(*np.diff(pts, axis=0).T)
    return np.concatenate([[0.0], np.cumsum(seg)])


def rdp(pts: np.ndarray, eps: float) -> np.ndarray:
    """Ramer-Douglas-Peucker simplification. Returns indices of kept points."""
    n = len(pts)
    if n < 3:
        return np.arange(n)
    keep = np.zeros(n, bool)
    keep[[0, n - 1]] = True
    stack = [(0, n - 1)]
    while stack:
        s, e = stack.pop()
        if e <= s + 1:
            continue
        a, b = pts[s], pts[e]
        inner = pts[s + 1 : e]
        seg = b - a
        length = np.hypot(*seg)
        if length == 0:
            d = np.hypot(*(inner - a).T)
        else:
            d = np.abs(seg[0] * (inner[:, 1] - a[1]) - seg[1] * (inner[:, 0] - a[0])) / length
        i = int(np.argmax(d))
        if d[i] > eps:
            k = s + 1 + i
            keep[k] = True
            stack += [(s, k), (k, e)]
    return np.flatnonzero(keep)


def angle_at(a: np.ndarray, v: np.ndarray, b: np.ndarray) -> float:
    """Interior angle in degrees at vertex v between rays v->a and v->b."""
    u, w = a - v, b - v
    nu, nw = np.hypot(*u), np.hypot(*w)
    if nu == 0 or nw == 0:
        return 180.0
    cos = np.clip(np.dot(u, w) / (nu * nw), -1, 1)
    return float(np.degrees(np.arccos(cos)))


def resample(pts: np.ndarray, n: int) -> np.ndarray:
    """n points equally spaced along the path."""
    s = cumulative_length(pts)
    if s[-1] == 0:
        return np.repeat(pts[:1], n, axis=0)
    t = np.linspace(0, s[-1], n)
    return np.column_stack([np.interp(t, s, pts[:, 0]), np.interp(t, s, pts[:, 1])])


def heading_changes(pts: np.ndarray) -> np.ndarray:
    """Signed change in heading (degrees) between successive segments."""
    d = np.diff(pts, axis=0)
    heading = np.arctan2(d[:, 1], d[:, 0])
    turn = np.diff(heading)
    turn = (turn + np.pi) % (2 * np.pi) - np.pi  # wrap to [-pi, pi)
    return np.degrees(turn)


def total_turning(pts: np.ndarray, n: int = 32) -> float:
    """Net signed turning of the path in degrees (a full circle is about +-360)."""
    if len(pts) < 3:
        return 0.0
    return float(heading_changes(resample(pts, n)).sum())


def max_step_turn(pts: np.ndarray, n: int = 16) -> float:
    """Largest single heading change after resampling: high means a sharp corner."""
    if len(pts) < 3:
        return 0.0
    return float(np.abs(heading_changes(resample(pts, n))).max())


def corner_sharpness(pts: np.ndarray, n: int = 24) -> float:
    """Share of the total turning that happens within two resampled steps.

    Close to 1 for a crisp V, low for a rounded U whose bend is spread out.
    """
    if len(pts) < 4:
        return 0.0
    turn = heading_changes(resample(pts, n))
    total = abs(turn.sum())
    if total == 0:
        return 0.0
    pairs = np.abs(turn[:-1] + turn[1:]) if len(turn) > 1 else np.abs(turn)
    return float(pairs.max() / total)


def straightness(pts: np.ndarray) -> float:
    """Chord length / path length: 1.0 for a perfectly straight stroke."""
    s = cumulative_length(pts)
    return float(np.hypot(*(pts[-1] - pts[0])) / s[-1]) if s[-1] > 0 else 0.0
