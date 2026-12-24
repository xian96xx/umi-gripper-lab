"""Post-processing of a raw recording into the delivered file, including one realistic bug.

proc-1.1.0  keeps every frame
proc-1.2.0  loses the last 4 of every 30 frames, then renumbers them at a constant rate,
            so the pose track runs 13 % ahead of the jaw track
proc-1.2.1  incomplete fix, still loses 1 of every 30
proc-1.2.2  fixed
"""
from __future__ import annotations

from dataclasses import replace

import numpy as np

from .episode import SLAM_HZ, VISION_HZ, EpisodeLog

LOST_OF_30 = {"proc-1.1.0": 0, "proc-1.2.0": 4, "proc-1.2.1": 1, "proc-1.2.2": 0}


def _kept(t: np.ndarray, lost: int) -> np.ndarray:
    return (t - t[0]) % 1.0 < 1.0 - lost / 30.0 - 1e-9


def process(log: EpisodeLog, version: str) -> EpisodeLog:
    lost = LOST_OF_30[version]
    n = len(log.vision["t"])
    if lost == 0:
        return replace(log, raw_frame_count=n, kept_frame_count=n)
    ks, kv = _kept(log.slam["t"], lost), _kept(log.vision["t"], lost)
    slam = {k: v[ks] for k, v in log.slam.items()}
    slam["t"] = log.slam["t"][0] + np.arange(ks.sum()) / SLAM_HZ
    vision = {k: v[kv] for k, v in log.vision.items()}
    vision["t"] = log.vision["t"][0] + np.arange(kv.sum()) / VISION_HZ
    return replace(log, slam=slam, vision=vision, raw_frame_count=n, kept_frame_count=int(kv.sum()))
