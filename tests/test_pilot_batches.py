"""The published batches: internally consistent, labelled, and independent of identifiers."""
from __future__ import annotations

import json
import random

import pytest

from umi_gripper_lab.paths import ROOT
from umi_gripper_lab.pilot_batch import OUT_FILES
from umi_gripper_lab.quality import gates as G
from umi_gripper_lab.quality import verdict as V
from umi_gripper_lab.quality.attribution import attribute

BATCHES = {k: json.loads((ROOT / "outputs" / f).read_text(encoding="utf-8")) for k, f in OUT_FILES.items()}
ID_FIELDS = ("device_id", "operator_id", "task_id", "scene_id", "processing_version")
batches = pytest.mark.parametrize("b", BATCHES.values(), ids=BATCHES)


@batches
def test_judged_with_the_current_configuration(b):
    assert b["gates_version"] == G.load_gates().version, "configs changed: run python -m umi_gripper_lab.pilot_batch"
    assert b["origin"] == "Synthetic" and all(s["origin"] == "Synthetic" for s in b["samples"])
    for s in b["samples"]:
        again = G.evaluate(s["metrics"])
        for k, c in s["checks"].items():
            assert c == again[k] if c["raw"] is not None else c["status"] in (G.NOT_EVALUABLE, G.NOT_APPLICABLE), (s["sample_id"], k)
        o, beh = s["verdict"]["outcome"]["status"], s["verdict"]["behavior"]["status"]
        for order in V.load_orders()["orders"]:
            assert s["verdict"]["delivery"][order["order_id"]] == V.judge_delivery(s["verdict"]["technical"]["status"], o, beh, order)


@batches
def test_injected_faults_are_found_and_clean_samples_stay_clean(b):
    c = b["self_check"]
    assert c["matched"] == c["faulty"] > 0 and c["false_alarms"] == 0


@batches
def test_attribution_of_the_real_batch_ignores_identifiers(b):
    rng, maps = random.Random(3), {}
    for f in ID_FIELDS:
        ids = sorted({s[f] for s in b["samples"]})
        new = [f"{f}-{i}" for i in range(len(ids))]
        rng.shuffle(new)
        maps[f] = dict(zip(ids, new))
    renamed = [{**s, **{f: maps[f][s[f]] for f in ID_FIELDS}} for s in b["samples"]]
    field = {"device": "device_id", "operator": "operator_id", "task": "task_id", "scene": "scene_id", "processing": "processing_version"}

    def key(result, m=None):
        out = []
        for f in result["findings"]:
            target = f["target_id"]
            if m and f["target_kind"] in field:
                target = m[field[f["target_kind"]]].get(target, target)
            out.append((f["category"], f["target_kind"], target, tuple(sorted(f["sample_ids"]))))
        return sorted(out)

    assert key(attribute(b["samples"]), maps) == key(attribute(renamed))


@batches
def test_unexplained_failures_are_only_the_planned_ones(b):
    for s in b["samples"]:
        if s["outcome"] in ("failure", "partial") and not s["attribution"]:
            assert s["intent"] != "standard", s["sample_id"]


@batches
def test_work_orders_show_evidence_confidence_and_a_way_to_reverify(b):
    ids = {s["sample_id"] for s in b["samples"]}
    for a in b["alerts"]:
        assert a["findings"] and all(f["evidence"] for f in a["findings"])
        assert set(a["affected_sample_ids"]) <= ids and a["opened_config_version"] == b["gates_version"]
        if a["type"] == "review":
            assert a["confidence"]["score"] is None and not a["trials"]
            continue
        assert 0 < a["confidence"]["score"] <= 1 and a["confidence"]["origin"] == a["estimate"]["origin"] == "Estimated"
        cfg = G.load_gates()
        passed = {t["level"]: t["episodes"] >= a["min_trials"] and all(G.check(cfg.gate(k), t["values"][k]) == G.PASS for k in a["required_gates"]) for t in a["trials"]}
        assert passed == {"none": False, "partial": False, "full": True}, a["alert_id"]
        assert {t["origin"] for t in a["trials"]} == {"Synthetic"}


def test_second_batch_covers_the_causes_the_first_one_lacks():
    kinds = {k: {f["category"] for a in b["alerts"] for f in a["findings"]} for k, b in BATCHES.items()}
    assert kinds["PILOT-202612-02"] == {"device_calibration", "encoder", "firmware_sync", "operator"}
    assert kinds["PILOT-202612-03"] == {"data_processing", "scene_environment", "task_design", "insufficient_evidence"}


def test_trajectories_exist_for_every_sample():
    traj = json.loads((ROOT / "outputs" / "physics_trajectories.json").read_text(encoding="utf-8"))
    assert traj["origin"] == "Synthetic"
    want = {f"{k}/{s['sample_id']}" for k, b in BATCHES.items() for s in b["samples"]}
    assert set(traj["items"]) == want
