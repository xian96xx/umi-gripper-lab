"""Write the fixtures that keep the Python rules and their JavaScript ports in step.

    python tests/make_fixtures.py

``expect`` in the state-machine cases is written by hand. Event times and gate results come
from the Python side, and the JavaScript tests must reproduce them.
"""
from __future__ import annotations

import itertools
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
OUT = ROOT / "tests" / "fixtures"

from umi_gripper_lab.quality import gates as G  # noqa: E402
from umi_gripper_lab.quality import verdict as V  # noqa: E402
from umi_gripper_lab.simulation.task_fsm import Obs, TaskFSM  # noqa: E402

HZ, WIDTH = 50, 35.0
# keyframes: t, gap mm, tcp xyz mm, obj xyz mm, flags: T touching, H holding, S supported, I in target, C collision
CASES = {
    "standard": {
        "expect": ["contact", "grasp", "lift", "move", "release", "stabilize", "success"], "done": True, "recovered": False,
        "keys": [(0.0, 80, (0, 0, 150), (0, 0, 0), "S"), (0.6, 80, (0, 0, 20), (0, 0, 0), "S"), (0.9, 35, (0, 0, 20), (0, 0, 0), "THS"), (1.0, 35, (0, 0, 20), (0, 0, 0), "TH"),
                 (1.5, 35, (0, 0, 100), (0, 0, 80), "TH"), (2.4, 35, (150, 0, 100), (150, 0, 80), "TH"), (2.9, 35, (150, 0, 25), (150, 0, 5), "THI"), (3.1, 60, (150, 0, 25), (150, 0, 5), "SI"),
                 (4.0, 80, (150, 0, 120), (150, 0, 5), "SI")],
    },
    "hover_over_target": {
        "expect": ["contact", "grasp", "lift", "move"], "done": False, "recovered": False,
        "keys": [(0.0, 80, (0, 0, 20), (0, 0, 0), "S"), (0.3, 35, (0, 0, 20), (0, 0, 0), "TH"), (0.8, 35, (0, 0, 100), (0, 0, 80), "TH"), (1.6, 35, (150, 0, 100), (150, 0, 80), "THI"), (4.0, 35, (150, 0, 100), (150, 0, 80), "THI")],
    },
    "miss_then_retry": {
        "expect": ["miss", "retry", "contact", "grasp", "lift", "move", "release", "stabilize", "recovery", "success"], "done": True, "recovered": True,
        "keys": [(0.0, 80, (0, 30, 20), (0, 0, 0), "S"), (0.5, 5, (0, 30, 20), (0, 0, 0), "S"), (0.9, 80, (0, 30, 20), (0, 0, 0), "S"), (1.3, 80, (0, 0, 20), (0, 0, 0), "S"), (1.6, 35, (0, 0, 20), (0, 0, 0), "TH"),
                 (2.1, 35, (0, 0, 100), (0, 0, 80), "TH"), (2.9, 35, (150, 0, 100), (150, 0, 80), "TH"), (3.3, 35, (150, 0, 25), (150, 0, 5), "THI"), (3.5, 60, (150, 0, 25), (150, 0, 5), "SI"), (4.2, 80, (150, 0, 100), (150, 0, 5), "SI")],
    },
    "drop_far_from_target": {
        "expect": ["contact", "grasp", "lift", "move", "release", "drop", "stabilize"], "done": False, "recovered": False,
        "keys": [(0.0, 80, (0, 0, 20), (0, 0, 0), "S"), (0.3, 35, (0, 0, 20), (0, 0, 0), "TH"), (0.8, 35, (0, 0, 100), (0, 0, 80), "TH"), (1.2, 35, (70, 0, 100), (70, 0, 80), "TH"), (1.3, 60, (80, 0, 100), (80, 0, 80), ""),
                 (1.42, 80, (90, 0, 100), (85, 0, 0), "S"), (2.4, 80, (150, 0, 100), (85, 0, 0), "S")],
    },
    "slip_in_hand": {
        "expect": ["contact", "grasp", "lift", "slip", "move"], "done": False, "recovered": False,
        "keys": [(0.0, 80, (0, 0, 20), (0, 0, 0), "S"), (0.3, 35, (0, 0, 20), (0, 0, 0), "TH"), (0.8, 35, (0, 0, 100), (0, 0, 80), "TH"), (1.2, 35, (0, 0, 100), (0, 0, 70), "TH"), (1.8, 35, (80, 0, 100), (80, 0, 70), "TH")],
    },
    "placed_outside": {
        "expect": ["contact", "grasp", "lift", "move", "release", "stabilize", "misplaced"], "done": False, "recovered": False,
        "keys": [(0.0, 80, (0, 0, 20), (0, 0, 0), "S"), (0.3, 35, (0, 0, 20), (0, 0, 0), "TH"), (0.8, 35, (0, 0, 100), (0, 0, 80), "TH"), (1.4, 35, (90, 0, 100), (90, 0, 80), "TH"), (1.8, 35, (90, 0, 20), (90, 0, 0), "TH"),
                 (2.0, 60, (90, 0, 20), (90, 0, 0), "S"), (2.8, 80, (90, 0, 100), (90, 0, 0), "S")],
    },
    "collision_while_carrying": {
        "expect": ["contact", "grasp", "lift", "collision", "move"], "done": False, "recovered": False,
        "keys": [(0.0, 80, (0, 0, 20), (0, 0, 0), "S"), (0.3, 35, (0, 0, 20), (0, 0, 0), "TH"), (0.8, 35, (0, 0, 60), (0, 0, 40), "TH"), (1.0, 35, (15, 0, 60), (15, 0, 40), "THC"), (1.1, 35, (20, 0, 60), (20, 0, 40), "TH"), (1.8, 35, (80, 0, 60), (80, 0, 40), "TH")],
    },
}


def sample_keys(keys: list) -> list[list]:
    rows, i, t = [], 0, 0.0
    n = int(round(keys[-1][0] * HZ))
    for k in range(n + 1):
        t = k / HZ
        while i + 1 < len(keys) - 1 and t >= keys[i + 1][0]:
            i += 1
        a, b = keys[i], keys[i + 1]
        u = min(1.0, max(0.0, (t - a[0]) / (b[0] - a[0])))
        lerp = lambda p, q: round(p + (q - p) * u, 3)  # noqa: E731
        rows.append([round(t, 3), lerp(a[1], b[1]), *[lerp(p, q) for p, q in zip(a[2], b[2])], *[lerp(p, q) for p, q in zip(a[3], b[3])], b[4] if u >= 1.0 else a[4]])
    return rows


def run_rows(rows: list) -> TaskFSM:
    fsm = TaskFSM()
    for t, gap, tx, ty, tz, ox, oy, oz, f in rows:
        fsm.step(Obs(t, gap, WIDTH, (tx / 1000, ty / 1000, tz / 1000), (ox / 1000, oy / 1000, oz / 1000), "T" in f, "H" in f, "S" in f, "I" in f, "C" in f))
    return fsm


def fsm_cases() -> dict:
    cases = []
    for name, c in CASES.items():
        rows = sample_keys(c["keys"])
        fsm = run_rows(rows)
        cases.append({"name": name, "width_mm": WIDTH, "expect": c["expect"], "done": c["done"], "recovered": c["recovered"], "events": fsm.events, "summary": fsm.summary(), "rows": rows})
    return {"columns": "t s, gap mm, tcp xyz mm, obj xyz mm, flags (T touching, H holding, S supported, I in target, C collision)", "cases": cases}


def gate_cases() -> dict:
    cfg, rows = G.load_gates(), []
    for g in cfg.gates + cfg.raw["trial_gates"]:
        L = g.get("limit")
        values = [True, False, None] if g["op"] == "is_true" else [L, L + 0.01, L - 0.01, -L, -L - 0.01, 0.0, 1234.56, None]
        for v in values:
            rows.append({"key": g["key"], "value": v, "status": G.check(g, v), "limit_text": G.limit_text(g), "value_text": G.value_text(g, v)})
    return {"cases": rows}


def delivery_cases() -> dict:
    orders = V.load_orders()["orders"]
    rows = []
    for t, o, b, order in itertools.product(V.TECHNICAL_ZH, V.OUTCOME_ZH, V.BEHAVIOR_ZH, orders):
        d = V.judge_delivery(t, o, b, order)
        rows.append({"technical": t, "outcome": o, "behavior": b, "order_id": order["order_id"], "status": d["status"], "reasons": d["reasons"]})
    return {"cases": rows}


def write_all(out: Path = OUT) -> None:
    out.mkdir(parents=True, exist_ok=True)
    for name, data in (("fsm_cases", fsm_cases()), ("gate_cases", gate_cases()), ("delivery_cases", delivery_cases())):
        (out / f"{name}.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    write_all()
    print("fixtures written to", OUT)
