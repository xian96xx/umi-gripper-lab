"""Data-origin labels. Every number shown to a user carries exactly one of these.

SYNTHETIC  produced by a simulator or a synthetic signal model
ESTIMATED  derived from assumptions or a heuristic score, not observed
MEASURED   observed on real hardware / real recordings (entered or imported by a person)
"""
from __future__ import annotations

SYNTHETIC = "Synthetic"
ESTIMATED = "Estimated"
MEASURED = "Measured"
ORIGINS = (SYNTHETIC, ESTIMATED, MEASURED)


def check_origin(origin: str) -> str:
    if origin not in ORIGINS:
        raise ValueError(f"origin must be one of {ORIGINS}, got {origin!r}")
    return origin
