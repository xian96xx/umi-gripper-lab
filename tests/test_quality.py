"""Four separate verdicts, the task state machine, and the fixtures shared with JavaScript."""
from __future__ import annotations

import json

import pytest
from make_fixtures import CASES, OUT, delivery_cases, fsm_cases, gate_cases, run_rows, sample_keys

from umi_gripper_lab.gate_evidence import first_failure
from umi_gripper_lab.paths import ROOT
from umi_gripper_lab.quality import gates as G
from umi_gripper_lab.quality import verdict as V

GOOD = {
    "frame_loss_pct": 0.0, "encoder_span_deg": 24.0, "sync_offset_ms": 4.0, "calib_reproj_px": 0.42, "tcp_touch_mm": 0.3,
    "scene_luma": 200.0, "occlusion_pct": 1.0, "jerk_p98_mps3": 14.0, "replay_same_outcome": True, "replay_dev_mm": 0.6,
}
FSM = {"done": True, "retries": 0, "attempts": 1, "misses": 0, "drops": 0, "slips": 0, "collisions": 0, "max_lift_mm": 90.0}


def judge(fsm=None, success=True, in_target=True, detour=1.0, **metrics):
    v = V.judge(G.evaluate({**GOOD, **metrics}), {**FSM, **(fsm or {})}, success, in_target, detour)
    return v["technical"]["status"], v["outcome"]["status"], v["behavior"]["status"], {k: d["status"] for k, d in v["delivery"].items()}


def test_retry_then_success_goes_to_the_recovery_set_and_is_not_scrap():
    tech, outcome, behavior, delivery = judge(fsm={"retries": 1, "attempts": 2, "misses": 1})
    assert (tech, outcome, behavior) == ("pass", "recovered_success", "recovery")
    assert delivery == {"ORD-STD": "rejected", "ORD-REC": "eligible", "ORD-FAIL": "rejected"}


def test_real_failure_with_sound_data_is_deliverable_as_a_failure_case():
    tech, outcome, behavior, delivery = judge(fsm={"done": False, "drops": 1}, success=False, in_target=False)
    assert (tech, outcome, behavior) == ("pass", "failure", "failure_case")
    assert delivery["ORD-FAIL"] == "eligible" and delivery["ORD-STD"] == "rejected"


def test_task_success_never_repairs_bad_data():
    tech, outcome, _, delivery = judge(sync_offset_ms=68.0)
    assert (tech, outcome) == ("fail", "success")
    assert set(delivery.values()) == {"rejected"}


def test_a_metric_that_cannot_be_computed_is_sent_to_a_person():
    tech, _, _, delivery = judge(occlusion_pct=None)
    assert tech == "review" and delivery["ORD-STD"] == "review"


def test_holding_an_object_over_the_target_is_not_success():
    assert judge(fsm={"done": False}, success=False)[1] == "partial"


@pytest.mark.parametrize("name", CASES)
def test_state_machine_against_hand_written_expectations(name):
    case = CASES[name]
    fsm = run_rows(sample_keys(case["keys"]))
    assert [e["event"] for e in fsm.events] == case["expect"]
    assert (fsm.done, fsm.recovered) == (case["done"], case["recovered"])


@pytest.mark.parametrize("name, build", [("fsm_cases", fsm_cases), ("gate_cases", gate_cases), ("delivery_cases", delivery_cases)])
def test_shared_fixtures_are_current(name, build):
    stored = json.loads((OUT / f"{name}.json").read_text(encoding="utf-8"))
    assert stored == json.loads(json.dumps(build(), ensure_ascii=False)), "run: python tests/make_fixtures.py"


def test_gate_version_changes_with_any_limit():
    cfg = G.load_gates()
    edited = json.loads(json.dumps(cfg.raw))
    edited["gates"][0]["limit"] = (edited["gates"][0]["limit"] or 0) + 1
    assert G.GateConfig(edited).version != cfg.version


def test_gate_version_ignores_rewording():
    cfg = G.load_gates()
    edited = json.loads(json.dumps(cfg.raw))
    edited["gates"][0]["basis_zh"] += "补充一句说明。"
    assert G.GateConfig(edited).version == cfg.version


def test_product_metrics_quote_the_real_rules():
    load = lambda f: json.loads((ROOT / "configs" / f).read_text(encoding="utf-8"))  # noqa: E731
    metrics = {m["key"]: m for m in load("product_metrics.json")["metrics"]}
    assert all(m["formula_zh"] and m["business_zh"] and m["origin"] in ("Synthetic", "Estimated") for m in metrics.values())
    conf = load("attribution.json")["confidence"]
    for number in [f"{w:.0%}" for w in conf["weights"].values()] + [f"{v:.2f}" for v in conf["levels"].values()]:
        assert number in metrics["confidence"]["formula_zh"]
    assert metrics["daily_loss"]["formula_zh"] == load("work_orders.json")["economics"]["formula_zh"]


def test_generated_documents_are_current():
    import build_docs as D
    assert D.OUT.read_text(encoding="utf-8") == D.metrics_md(), "run: python scripts/run_all.py docs"
    readme = D.README.read_text(encoding="utf-8")
    assert readme == D.readme_md(readme), "run: python scripts/run_all.py docs"
    designer = D.DESIGNER.read_text(encoding="utf-8")
    assert designer == D.designer_md(designer), "run: python scripts/run_all.py docs"
    dataset = D.DATASET.read_text(encoding="utf-8")
    assert dataset == D.dataset_md(dataset), "run: python scripts/run_all.py docs"


# ---------------------------------------------------------------------------
# Where the limits come from
# ---------------------------------------------------------------------------
EVIDENCE = json.loads((ROOT / "outputs" / "gate_evidence.json").read_text(encoding="utf-8"))


def test_every_limit_separates_sound_from_faulty_recordings():
    cfg = G.load_gates()
    assert EVIDENCE["origin"] == "Synthetic" and EVIDENCE["gates_version"] == cfg.version, "run: python scripts/run_all.py evidence"
    assert {g["key"] for g in EVIDENCE["gates"]} == {g["key"] for g in cfg.gates} - {"replay"}      # yes/no, has no limit
    for g in EVIDENCE["gates"]:
        assert g["limit"] == cfg.gate(g["key"])["limit"]
        assert g["separates"] and all(x["n"] >= 6 for x in g["groups"]), g["key"]


def test_each_device_check_is_blind_to_the_other_fault():
    """Why both checks are needed: the chessboard cannot see a pod that moved as a whole."""
    cfg = G.load_gates()
    seen = {d["group"]: (G.check(cfg.gate("calib"), d["calib_reproj_px"]["max"]), G.check(cfg.gate("tcp"), d["tcp_touch_mm"]["max"])) for d in EVIDENCE["device_checks"]}
    assert seen == {"sound": (G.PASS, G.PASS), "camera_loose": (G.FAIL, G.PASS), "pod_knocked": (G.PASS, G.FAIL)}


def test_fingertip_limit_warns_before_any_task_fails():
    limit = G.load_gates().gate("tcp")["limit"]
    first = {t: min(x for k in ("shift", "tilt") if (x := first_failure(EVIDENCE["pod_offset"], "offset_mm", task_id=t, kind=k)) is not None)
             for t in ("cup_pick_place", "block_to_tray", "peg_in_hole")}
    assert min(first.values()) == first["peg_in_hole"] >= 2 * limit


def test_replay_alone_cannot_find_a_68_ms_lag():
    rows = [r for r in EVIDENCE["clock_lag"]["rows"] if r["lag_ms"] == 68.0]
    assert len(rows) == 4 and all(r["success"] == r["n"] for r in rows)
    assert EVIDENCE["clock_lag"]["max_error_ms"] < G.load_gates().gate("sync")["limit"]


def test_every_gate_explains_itself():
    raw = G.load_gates().raw
    for g in raw["gates"] + raw["trial_gates"]:
        assert g["formula_zh"] and g["business_zh"] and g["basis_zh"], g["key"]
