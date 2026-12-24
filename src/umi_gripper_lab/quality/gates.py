"""Quality gates: thresholds live in ``configs/quality_gates.json``, not in code.

``web/js/quality/gates.js`` implements the same operators; ``tests/fixtures/gate_cases.json``
keeps the two in step.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from ..paths import ROOT

GATES_PATH = ROOT / "configs" / "quality_gates.json"
PASS, FAIL, NOT_EVALUABLE, NOT_APPLICABLE = "pass", "fail", "not_evaluable", "not_applicable"
_OP_TEXT = {">=": "≥", "<=": "≤", "<": "<", ">": ">", "abs<=": "±"}


@dataclass(frozen=True)
class GateConfig:
    raw: dict

    @property
    def version(self) -> str:
        """Version plus a hash of everything that decides, so an edited limit can never hide behind an
        old number. Rewording an explanation does not change it."""
        rules = [{k: v for k, v in g.items() if not k.endswith("_zh")} for g in self.gates + self.raw["trial_gates"]]
        canon = json.dumps(rules, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
        return f"{self.raw['version']}+{hashlib.sha256(canon.encode('utf-8')).hexdigest()[:8]}"

    @property
    def gates(self) -> list[dict]:
        return self.raw["gates"]

    def gate(self, key: str) -> dict:
        return next(g for g in self.gates + self.raw["trial_gates"] if g["key"] == key)


def load_gates(path: str | Path = GATES_PATH) -> GateConfig:
    return GateConfig(json.loads(Path(path).read_text(encoding="utf-8")))


@lru_cache(maxsize=1)
def default_gates() -> GateConfig:
    return load_gates()


def limit_text(gate: dict) -> str:
    if gate["op"] == "is_true":
        return "一致"
    lim = f"{gate['limit']:g}"
    unit = f" {gate['unit']}" if gate["unit"] not in ("", "°", "%") else gate["unit"]
    return f"{_OP_TEXT[gate['op']]}{'' if gate['op'] == 'abs<=' else ' '}{lim}{unit}"


def value_text(gate: dict, value: Any) -> str:
    if value is None:
        return "—"
    if gate["op"] == "is_true":
        return "一致" if value else "不一致"
    unit = f" {gate['unit']}" if gate["unit"] not in ("", "°", "%") else gate["unit"]
    return f"{value:.{gate['digits']}f}{unit}"


def check(gate: dict, value: Any, na_kind: str = NOT_EVALUABLE) -> str:
    if value is None:
        return na_kind
    op, lim = gate["op"], gate["limit"]
    ok = {
        ">=": lambda: value >= lim,
        ">": lambda: value > lim,
        "<=": lambda: value <= lim,
        "<": lambda: value < lim,
        "abs<=": lambda: abs(value) <= lim,
        "is_true": lambda: bool(value),
    }[op]()
    return PASS if ok else FAIL


def margin_ratio(gate: dict, value: Any) -> float:
    """How many times over the limit a failing value is (1.0 = exactly at the limit)."""
    if value is None or gate["op"] == "is_true":
        return 4.0
    v, lim = abs(float(value)), abs(float(gate["limit"]))
    if gate["op"] in (">=", ">"):
        return lim / max(v, lim / 16.0)
    return v / max(lim, 1e-9)


def evaluate(metrics: dict[str, Any], na: dict[str, dict] | None = None, cfg: GateConfig | None = None) -> dict[str, dict]:
    """Metric values -> per-gate result, in gate order."""
    cfg, na = cfg or default_gates(), na or {}
    out = {}
    for g in cfg.gates:
        value = metrics.get(g["metric"])
        why = na.get(g["metric"], {})
        status = check(g, value, why.get("kind", NOT_EVALUABLE))
        out[g["key"]] = {
            "status": status,
            "pass": status in (PASS, NOT_APPLICABLE),
            "raw": value,
            "label_zh": g["label_zh"],
            "value": why.get("why_zh", "无法计算") if value is None else value_text(g, value),
            "threshold": limit_text(g),
        }
    return out
