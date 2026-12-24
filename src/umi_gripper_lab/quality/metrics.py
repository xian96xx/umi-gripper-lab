"""Metric definitions. Each function takes recorded signals and returns one number.

``None`` means "cannot be computed from this recording" and must never be read as a pass.
"""
from __future__ import annotations

import math

import numpy as np
from scipy.signal import savgol_filter

JERK_WINDOW_S = 0.30
SYNC_SEARCH_MS = 500.0
SYNC_MIN_CORR = 0.90
CLEAN_STATIC = 0.01   # static share in clean recordings (the gripper's own structure)


def encoder_span_deg(enc_rad: np.ndarray) -> float:
    """Total jaw opening travel, p99.5 - p0.5 so single noisy samples do not count."""
    lo, hi = np.percentile(enc_rad, [0.5, 99.5])
    return float(math.degrees(2.0 * (hi - lo)))


def sync_offset_ms(enc_t: np.ndarray, enc_rad: np.ndarray, vis_t: np.ndarray, vis_rad: np.ndarray) -> float | None:
    """Clock offset of the jaw encoder relative to the camera.

    Both sensors observe the same jaw motion. The offset is the time shift that
    maximises their correlation, refined with a parabola through the peak.
    """
    if math.degrees(2.0 * float(np.std(enc_rad))) < 1.0:
        return None
    lags = np.arange(-SYNC_SEARCH_MS, SYNC_SEARCH_MS + 1e-9, 4.0) / 1000.0
    keep = (vis_t > enc_t[0] + 0.05) & (vis_t < enc_t[-1] - 0.05)
    v = vis_rad[keep] - vis_rad[keep].mean()
    vn = float(np.linalg.norm(v))
    corr = np.empty(len(lags))
    for i, lag in enumerate(lags):
        e = np.interp(vis_t[keep] + lag, enc_t, enc_rad)
        e = e - e.mean()
        corr[i] = float(v @ e) / max(vn * float(np.linalg.norm(e)), 1e-12)
    k = int(np.argmax(corr))
    if corr[k] < SYNC_MIN_CORR or k in (0, len(lags) - 1):
        return None
    y0, y1, y2 = corr[k - 1], corr[k], corr[k + 1]
    shift = 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2) if (y0 - 2 * y1 + y2) != 0 else 0.0
    return float((lags[k] + shift * (lags[1] - lags[0])) * 1000.0)


def jerk_series(t: np.ndarray, pos_m: np.ndarray) -> np.ndarray:
    """|jerk| per sample after a 0.30 s quartic Savitzky-Golay fit; NaN where the window does not fit.

    Differentiating raw poses three times amplifies tracking noise by ~1/dt^3, so the
    unfiltered value mostly measures the tracker instead of the hand.
    """
    dt = float(np.median(np.diff(t)))
    win = max(7, int(round(JERK_WINDOW_S / dt)) | 1)
    out = np.full(len(pos_m), np.nan)
    if len(pos_m) <= win + 4:
        return out
    j = savgol_filter(pos_m, win, 4, deriv=3, delta=dt, axis=0)
    half = win // 2
    out[half:-half] = np.linalg.norm(j[half:-half], axis=1)
    return out


def jerk_p98(t: np.ndarray, pos_m: np.ndarray) -> float:
    """98th percentile of ``jerk_series``; 0 for a recording shorter than the window."""
    j = jerk_series(t, pos_m)
    j = j[~np.isnan(j)]
    return float(np.percentile(j, 98)) if len(j) else 0.0


def _gray(frames: np.ndarray) -> np.ndarray:
    f = np.asarray(frames, dtype=np.float32)
    return 0.299 * f[..., 0] + 0.587 * f[..., 1] + 0.114 * f[..., 2]


def scene_luma(frames: np.ndarray) -> float | None:
    """Median over frames of the 75th-percentile brightness (0-255) of the scene.

    Pixels fixed to the camera are left out, so a dark sleeve in front of the lens does
    not masquerade as a dark room.
    """
    mask = ~_static_mask(frames)
    if mask.mean() < 0.05:
        return None
    pad = 2
    g = _gray(frames)[:, pad:-pad, pad:-pad]
    return float(np.median(np.percentile(g[:, mask], 75, axis=1)))


def static_ratio(frames: np.ndarray, rel_std: float = 0.03) -> float:
    """Share of the wrist image that never changes while the hand moves.

    Anything fixed to the camera (palm, sleeve, tape, lens cap) is static whatever its
    colour; the scene is not. The gripper's own structure is static too, so
    ``occlusion_pct`` subtracts the value of clean recordings.
    """
    return float(np.mean(_static_mask(frames, rel_std)))


def _static_mask(frames: np.ndarray, rel_std: float = 0.03) -> np.ndarray:
    g = _gray(frames)
    level = max(float(np.percentile(g, 90)), 1.0)
    # box blur 5x5 suppresses render noise and thin texture
    k = 5
    c = np.cumsum(np.cumsum(np.pad(g, ((0, 0), (1, 0), (1, 0))), axis=1), axis=2)
    b = (c[:, k:, k:] - c[:, :-k, k:] - c[:, k:, :-k] + c[:, :-k, :-k]) / (k * k)
    return b.std(axis=0) < rel_std * level


def moving_frames(frames: np.ndarray, frame_pos_m: np.ndarray, min_step_m: float = 0.015, need: int = 4,
                  min_travel_m: float = 0.060) -> np.ndarray | None:
    """Keep frames taken from clearly different places. A hand that rests, or only moves up
    and down, leaves most pixels unchanged, which would look like a blocked lens."""
    if np.linalg.norm(np.ptp(frame_pos_m[:, :2], axis=0)) < min_travel_m:
        return None
    keep, last = [], None
    for i, p in enumerate(frame_pos_m):
        if last is None or np.linalg.norm(p - last) >= min_step_m:
            keep.append(i)
            last = p
    return np.asarray(frames)[keep] if len(keep) >= need else None


def occlusion_pct(frames: np.ndarray | None, clean_static: float = CLEAN_STATIC) -> float | None:
    """Blocked share of the view that a clean camera would have seen, in percent."""
    if frames is None:
        return None
    return float(100.0 * np.clip((static_ratio(frames) - clean_static) / (1.0 - clean_static), 0.0, 1.0))


def detour_ratio(t: np.ndarray, pos_m: np.ndarray, t0: float, t1: float) -> float | None:
    """Horizontal path length while carrying, divided by the straight-line distance.
    A direct carry is close to 1; heading for the wrong place and turning back is not."""
    p = pos_m[(t >= t0) & (t <= t1), :2]
    if len(p) < 8:
        return None
    net = float(np.linalg.norm(p[-1] - p[0]))
    return float(np.linalg.norm(np.diff(p, axis=0), axis=1).sum() / net) if net > 0.02 else None


def dark_ratio_legacy(frames: np.ndarray, thr: float = 38.0) -> float:
    """v1.0 occlusion metric (share of pixels darker than 38), kept for comparison only."""
    return float(max(np.mean(g < thr) for g in _gray(frames)))


def jerk_p98_legacy(t: np.ndarray, pos_m: np.ndarray) -> float:
    """v1.0 jerk metric: three plain finite differences, no filtering. Comparison only."""
    d = pos_m
    for _ in range(3):
        d = np.gradient(d, t, axis=0)
    return float(np.percentile(np.linalg.norm(d[4:-4], axis=1), 98))
