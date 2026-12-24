"""Turn attribution findings into repair work orders.

One order per target: a device with a drifting clock *and* a frozen encoder is locked once
and lists both findings. Which measurements must pass before release is derived from the
findings. The release rule itself runs in the browser (``web/js/quality/workorder.js``).
"""
from __future__ import annotations

import json
from collections import OrderedDict
from functools import lru_cache
from pathlib import Path

from ..paths import ROOT
from ..provenance import ESTIMATED
from . import gates as G
from .attribution import FACTOR_KEY

CONFIG_PATH = ROOT / "configs" / "work_orders.json"


@lru_cache(maxsize=1)
def load_config() -> dict:
    return json.loads(Path(CONFIG_PATH).read_text(encoding="utf-8"))


def required_gates(findings: list[dict], conf: dict | None = None) -> list[str]:
    conf = conf or load_config()
    out: list[str] = []
    for f in findings:
        keys = list(conf["categories"][f["category"]]["required"])
        if f["category"] == "operator":
            keys += [s for s in f["symptoms"] if s in ("vision", "smoothness")]
        out += [k for k in keys if k not in out]
    return out


def sop_steps(findings: list[dict], conf: dict | None = None) -> list[str]:
    conf = conf or load_config()
    steps: list[str] = []
    for f in findings:
        c = conf["categories"][f["category"]]
        steps += [c["symptom_steps"][s] for s in f["symptoms"] if s in c.get("symptom_steps", {})]
        if f["category"] == "insufficient_evidence":
            steps += [c["steps"][0], *f.get("suggestions", []), *c["steps"][1:]]
        else:
            steps += c["steps"]
    for s in conf["common_steps"]:
        if len(steps) < 4:
            steps.append(s)
    return list(OrderedDict.fromkeys(steps))


def build_work_orders(findings: list[dict], samples: list[dict], names: dict[str, dict[str, str]],
                      cfg: G.GateConfig | None = None, conf: dict | None = None) -> list[dict]:
    cfg, conf = cfg or G.default_gates(), conf or load_config()
    eco = conf["economics"]
    by_target: OrderedDict[tuple[str, str], list[dict]] = OrderedDict()
    for f in findings:
        by_target.setdefault((f["target_kind"], f["target_id"]), []).append(f)
    orders = []
    for (kind, target), fs in by_target.items():
        lead = min(fs, key=lambda f: conf["categories"][f["category"]]["priority"])
        c = conf["categories"][lead["category"]]
        ids = list(OrderedDict.fromkeys(i for f in fs for i in f["sample_ids"]))
        group = [s for s in samples if s[FACTOR_KEY[kind]] == target] if kind in FACTOR_KEY else [s for s in samples if s["sample_id"] in ids]
        rate = len(ids) / max(len(group), 1)
        daily = round(eco["daily_quota"] * rate) if kind in ("device", "operator") else None
        name = names.get(kind, {}).get(target, target)
        cats = "、".join(OrderedDict.fromkeys(f["category_zh"] for f in fs))
        orders.append({
            "alert_id": f"WO-{kind[:3].upper()}-{target}",
            "type": c["type"], "level": {1: "critical", 2: "warning", 3: "warning", 4: "info"}[c["priority"]],
            "target_kind": kind, "target_id": target, "target_name": name,
            "title": f"{name}：{cats}" if kind != "batch" else f"{len(ids)} 条样本原因不明，待人工复核",
            "reason": "；".join(f["evidence"][0]["text_zh"] for f in fs) if kind != "batch" else "现有数据分不清是人、设备还是任务的问题",
            "findings": fs, "confidence": min((f["confidence"] for f in fs), key=lambda x: x["score"] if x["score"] is not None else -1),
            "action_type": c["action_type"], "action_label": c["action_label"], "unlock_label": c["unlock_label"],
            "sop_steps": sop_steps(fs, conf), "required_gates": required_gates(fs, conf), "min_trials": conf["min_trials"],
            "affected_sample_ids": ids, "group_size": len(group),
            "estimate": {
                "origin": ESTIMATED, "bad_rate": round(rate, 3), "daily_bad_clips": daily,
                "daily_loss_yuan": round(daily * eco["unit_price_yuan"]) if daily is not None else None,
                "batch_loss_yuan": round(len(ids) * eco["unit_price_yuan"]), "formula_zh": eco["formula_zh"],
            },
            "opened_config_version": cfg.version,
        })
    return sorted(orders, key=lambda o: conf["categories"][min(o["findings"], key=lambda f: conf["categories"][f["category"]]["priority"])["category"]]["priority"])
