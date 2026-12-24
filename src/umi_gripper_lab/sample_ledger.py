"""Fictional collection ledger for Task Studio and Dataset Builder.

Every number comes from the probabilities in configs/dataset_rules.json ("ledger") and one seed. It is not a record of anything
that was collected. The page shows it with the label Synthetic.
"""
from __future__ import annotations

import csv
import json
from datetime import date, timedelta
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
TASKS = ROOT / "assets" / "tasks" / "sample_tasks.csv"
RULES = ROOT / "configs" / "dataset_rules.json"
OUT = ROOT / "outputs" / "sample_ledger.json"
MODALITIES = ["ego_video", "exo_video", "wrist_video", "ee_pose", "gripper", "imu", "camera_pose", "calibration"]      # order of web/js/dataset/model.js
OF_CAPTURE = {"Ego": ["ego_video", "camera_pose"], "Exo": ["exo_video"], "Wrist": ["wrist_video"], "UMI": ["ee_pose", "gripper", "imu"]}
OUTCOMES = ["success", "recovered_success", "partial", "failure"]
BEHAVIORS = ["standard_demo", "recovery", "correction", "exploration", "failure_case"]
TECHNICAL = ["pass", "review", "fail"]
COLUMNS = ["task", "day", "operator", "location", "device", "raw_s", "processed_s", "labelled_pct", "technical", "reason", "ok", "faulty", "outcome", "behavior", "failures", "recoveries", "rights"]


def load_tasks() -> list[dict]:
    with open(TASKS, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def generate() -> dict:
    cfg = json.loads(RULES.read_text(encoding="utf-8"))["ledger"]
    tasks, rng = load_tasks(), np.random.default_rng(cfg["seed"])
    places = [(d, n) for d, names in cfg["locations"].items() for n in names]
    reasons = [""] + cfg["fail_reasons"] + [cfg["bad_device"]["reason"]]
    skill = rng.normal(0, 0.05, cfg["operators"])                               # some people succeed more often
    share = 1 / np.arange(1, cfg["operators"] + 1) ** cfg["operator_skew"]
    crews = {d: rng.permutation(cfg["operators"]) for d in cfg["locations"]}    # each domain is mostly covered by its own people
    rows: list[list] = []
    for k, t in enumerate(tasks):
        low, high = cfg["progress"][t["domain"]]
        count = round(int(t["target"]) * cfg["special_progress"].get(t["task_id"], rng.uniform(low, high)))
        here = [i for i, (d, _) in enumerate(places) if d == t["domain"]]
        weight = rng.dirichlet(np.full(len(here), 1.6)) if len(here) > 1 else [1.0]
        wanted = [m for c in t["capture"].split("|") for m in OF_CAPTURE[c]]
        base = float(t["duration_s"])
        for _ in range(count):
            who = int(crews[t["domain"]][rng.choice(cfg["operators"], p=share / share.sum())])
            device = int(rng.integers(cfg["devices"]))
            p = float(np.clip(cfg["success_by_difficulty"][t["difficulty"]] + skill[who], 0.05, 0.99))
            u = rng.random()
            outcome = "success" if u < p else "recovered_success" if u < p + cfg["recovered"] * (1 - p) * 4 else "partial" if u < p + (1 - p) * 0.65 else "failure"
            behavior = {"success": "standard_demo", "recovered_success": "recovery", "partial": "failure_case", "failure": "failure_case"}[outcome]
            if outcome == "success" and rng.random() < 0.03:
                behavior = "correction"
            work = base * float(np.exp(rng.normal(0, cfg["duration_spread"]))) * (cfg["retry_longer"] if outcome == "recovered_success" else 1.0) * (0.7 if outcome == "failure" else 1.0)
            raw = work + float(rng.uniform(*cfg["idle_s"]))
            bad = cfg["bad_device"]
            technical, reason = "pass", 0
            if device == bad["index"] and "gripper" in wanted and rng.random() < bad["fail_rate"]:
                technical, reason = "fail", len(reasons) - 1
            elif rng.random() < cfg["technical_fail"]:
                technical, reason = "fail", 1 + int(rng.integers(len(cfg["fail_reasons"])))
            elif rng.random() < cfg["still_open"]:
                technical = "review"
            ok = faulty = 0
            for m in [*wanted, "calibration"]:
                broken = rng.random() < cfg["stream_fault"] or (reason == len(reasons) - 1 and m == "gripper")
                if broken:
                    faulty |= 1 << MODALITIES.index(m)
                else:
                    ok |= 1 << MODALITIES.index(m)
            u = rng.random()
            labelled = 0.0 if technical == "review" or u < cfg["unlabelled"] else float(rng.uniform(70, 94)) if u < cfg["unlabelled"] + cfg["partly_labelled"] else float(rng.uniform(96, 100))
            rights = sum(1 << i for i, key in enumerate(("consent", "commercial", "deidentified")) if rng.random() < cfg[key])
            failed = 0 if outcome == "success" else 1 + int(rng.random() < 0.15)
            rows.append([k, int(rng.integers(cfg["days"])), who, here[int(rng.choice(len(here), p=weight))], device, round(raw, 1), round(work, 1), round(labelled, 1), TECHNICAL.index(technical), reason,
                         ok, faulty, OUTCOMES.index(outcome), BEHAVIORS.index(behavior), failed, 1 if outcome == "recovered_success" else 0, rights])
    rows.sort(key=lambda r: (r[1], r[0]))
    first = date.fromisoformat(cfg["first_day"])
    return {"schema": "edl-ledger/1", "origin": "Synthetic", "note_zh": cfg["note_zh"], "seed": cfg["seed"], "tasks": [t["task_id"] for t in tasks],
            "days": [(first + timedelta(days=i)).isoformat() for i in range(cfg["days"])], "locations": [n for _, n in places], "reasons": reasons, "columns": COLUMNS, "rows": rows}


def main() -> None:
    data = generate()
    head = {k: v for k, v in data.items() if k != "rows"}
    text = json.dumps(head, ensure_ascii=False, indent=1)[:-2] + ',\n "rows": [\n' + ",\n".join(json.dumps(r, separators=(",", ":")) for r in data["rows"]) + "\n ]\n}\n"
    OUT.write_text(text, encoding="utf-8", newline="\n")
    raw = sum(r[5] for r in data["rows"]) / 3600
    print(f"Wrote {OUT.relative_to(ROOT).as_posix()}: {len(data['rows'])} fictional episodes, {raw:.1f} raw hours, {OUT.stat().st_size / 1e3:.0f} KB")


if __name__ == "__main__":
    main()
