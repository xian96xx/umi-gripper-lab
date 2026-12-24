"""Four independent questions about one recording.

technical  Is the recording itself sound?             pass / review / fail
outcome    What happened to the task?                 success / recovered_success / partial / failure / unknown
behavior   What kind of behaviour does it show?       standard_demo / recovery / correction / exploration / failure_case
delivery   Does this customer order accept it?        eligible / review / rejected, one answer per order

A dropped cup is a failed task, not bad data: only ``technical`` can make a recording unusable.
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

from ..paths import ROOT
from . import gates as G

ORDERS_PATH = ROOT / "configs" / "delivery_orders.json"
TECHNICAL_ZH = {"pass": "合格", "review": "待复核", "fail": "不合格"}
OUTCOME_ZH = {"success": "成功", "recovered_success": "恢复后成功", "partial": "部分成功", "failure": "失败", "unknown": "未知"}
BEHAVIOR_ZH = {
    "standard_demo": "标准示范", "recovery": "恢复行为", "correction": "异常纠正",
    "exploration": "探索行为", "failure_case": "失败案例",
}
DELIVERY_ZH = {"eligible": "可交付", "review": "待复核", "rejected": "不符合"}
STATUS_FROM_DELIVERY = {"eligible": "auto_pass", "review": "pending_review", "rejected": "intercepted"}

DETOUR_CORRECTION = 1.35   # carried path / straight line; a direct carry stays close to 1.0
LIFT_MM = 12.0


@lru_cache(maxsize=1)
def load_orders() -> dict:
    return json.loads(Path(ORDERS_PATH).read_text(encoding="utf-8"))


def judge_technical(checks: dict[str, dict], cfg: G.GateConfig | None = None) -> dict:
    cfg = cfg or G.default_gates()
    blocking, soft, unknown = [], [], []
    for g in cfg.gates:
        st = checks[g["key"]]["status"]
        if st == G.FAIL:
            (blocking if g["severity"] == "block" else soft).append(g["key"])
        elif st == G.NOT_EVALUABLE:
            unknown.append(g["key"])
    status = "fail" if blocking else "review" if soft or unknown else "pass"
    labels = lambda ks: "、".join(cfg.gate(k)["label_zh"] for k in ks)  # noqa: E731
    parts = []
    if blocking:
        parts.append(f"{labels(blocking)}不达标")
    if soft:
        parts.append(f"{labels(soft)}超限，需要人看")
    if unknown:
        parts.append(f"{labels(unknown)}无法计算")
    return {
        "status": status, "status_zh": TECHNICAL_ZH[status], "blocking": blocking, "soft": soft,
        "not_evaluable": unknown, "reason_zh": "；".join(parts) or "各项指标都在门槛内",
    }


def judge_outcome(fsm: dict | None, final_success: bool | None, in_target_xy: bool = False) -> str:
    if fsm is None or final_success is None:
        return "unknown"
    if final_success and fsm["done"]:
        return "recovered_success" if fsm["retries"] > 0 else "success"
    if in_target_xy and fsm["max_lift_mm"] >= LIFT_MM:
        return "partial"
    return "failure"


def judge_behavior(outcome: str, fsm: dict | None, detour_ratio: float | None) -> str:
    if outcome == "recovered_success":
        return "recovery"
    if outcome == "success":
        return "correction" if (detour_ratio or 1.0) >= DETOUR_CORRECTION else "standard_demo"
    if fsm is not None and fsm["max_lift_mm"] < LIFT_MM and fsm["attempts"] >= 2 and fsm["misses"] == 0:
        return "exploration"
    return "failure_case"


def judge_delivery(technical: str, outcome: str, behavior: str, order: dict) -> dict:
    reasons = []
    if outcome not in order["outcomes"]:
        reasons.append(f"任务结果为{OUTCOME_ZH[outcome]}，该订单只收{'、'.join(OUTCOME_ZH[o] for o in order['outcomes'])}")
    if behavior not in order["behaviors"]:
        reasons.append(f"行为类型为{BEHAVIOR_ZH[behavior]}，该订单只收{'、'.join(BEHAVIOR_ZH[b] for b in order['behaviors'])}")
    if technical == "fail" or reasons:
        status = "rejected"
        if technical == "fail":
            reasons.insert(0, "数据技术质量不合格")
    elif technical in order["technical"]:
        status = "eligible"
    else:
        status, reasons = "review", ["数据技术质量待人工复核"]
    return {"order_id": order["order_id"], "status": status, "status_zh": DELIVERY_ZH[status], "reasons": reasons}


def judge(checks: dict, fsm: dict | None, final_success: bool | None, in_target_xy: bool, detour_ratio: float | None,
          orders: dict | None = None, cfg: G.GateConfig | None = None) -> dict:
    orders = orders or load_orders()
    technical = judge_technical(checks, cfg)
    outcome = judge_outcome(fsm, final_success, in_target_xy)
    behavior = judge_behavior(outcome, fsm, detour_ratio)
    return {
        "technical": technical,
        "outcome": {"status": outcome, "status_zh": OUTCOME_ZH[outcome]},
        "behavior": {"status": behavior, "status_zh": BEHAVIOR_ZH[behavior]},
        "delivery": {o["order_id"]: judge_delivery(technical["status"], outcome, behavior, o) for o in orders["orders"]},
    }
