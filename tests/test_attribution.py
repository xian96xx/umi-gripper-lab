"""Attribution must follow metrics and statistics, never identifiers."""
from __future__ import annotations

import copy
import random

import pytest

from umi_gripper_lab.quality import gates as G
from umi_gripper_lab.quality.attribution import attribute, stratified_p

GOOD = {
    "frame_loss_pct": 0.0, "encoder_span_deg": 24.0, "sync_offset_ms": 4.0, "calib_reproj_px": 0.42, "tcp_touch_mm": 0.3,
    "scene_luma": 200.0, "occlusion_pct": 1.0, "jerk_p98_mps3": 14.0, "replay_same_outcome": True, "replay_dev_mm": 0.6,
}


def sample(i, dev, op, task, scene="SC-1", proc="proc-1", outcome="success", intent="standard", **metrics):
    return {
        "sample_id": f"X-{i:02d}", "device_id": dev, "operator_id": op, "task_id": task, "scene_id": scene,
        "processing_version": proc, "outcome": outcome, "intent": intent, "checks": G.evaluate({**GOOD, **metrics}),
    }


def baseline(n=16, devs=("D1", "D2"), ops=("P1", "P2"), tasks=("T1", "T2")):
    return [sample(i, devs[i % len(devs)], ops[(i // 2) % len(ops)], tasks[(i // 4) % len(tasks)]) for i in range(n)]


def mixed_batch():
    """A knocked device, a drifting clock, a frozen encoder, and one careless operator."""
    s = baseline(16)
    k = 16
    for i in range(5):
        s.append(sample(k, "D3", ("P1", "P2")[i % 2], ("T1", "T2")[i % 2], tcp_touch_mm=9.3)); k += 1
    for i in range(3):
        s.append(sample(k, "D4", "P1", "T1", sync_offset_ms=68.0)); k += 1
    for i in range(3):
        s.append(sample(k, "D4", "P1", "T2", encoder_span_deg=0.3, sync_offset_ms=None, replay_same_outcome=False, replay_dev_mm=None)); k += 1
    for i in range(6):
        bad = i < 4
        s.append(sample(k, "D2", "P3", ("T1", "T2")[i % 2], outcome="failure" if bad and i < 2 else "success",
                        jerk_p98_mps3=80.0 if i == 2 else 14.0, occlusion_pct=70.0 if i == 3 else 1.0)); k += 1
    return s


def key(result):
    return sorted((f["category"], f["target_kind"], f["target_id"], tuple(sorted(f["sample_ids"])), f["confidence"]["level"]) for f in result["findings"])


def test_mixed_batch_finds_each_cause():
    got = {(f["category"], f["target_id"]) for f in attribute(mixed_batch())["findings"]}
    assert got == {("device_calibration", "D3"), ("firmware_sync", "D4"), ("encoder", "D4"), ("operator", "P3")}


@pytest.mark.parametrize("seed", range(5))
def test_renaming_every_id_does_not_change_the_answer(seed):
    s = mixed_batch()
    rng = random.Random(seed)
    maps = {}
    for f in ("device_id", "operator_id", "task_id", "scene_id", "processing_version"):
        ids = sorted({x[f] for x in s})
        new = [f"{f[:2]}-{n:03d}" for n in rng.sample(range(1000), len(ids))]
        maps[f] = dict(zip(ids, new))
    renamed = copy.deepcopy(s)
    for x in renamed:
        for f, m in maps.items():
            x[f] = m[x[f]]
    back = {v: k for m in maps.values() for k, v in m.items()}
    a, b = attribute(s), attribute(renamed)
    for f in b["findings"]:
        f["target_id"] = back.get(f["target_id"], f["target_id"])
    assert key(a) == key(b)


def test_swapping_ids_moves_the_alert_with_the_fault():
    """Give the healthy device the broken device's old ID (and vice versa)."""
    s = mixed_batch()
    for x in s:
        x["device_id"] = {"D1": "D3", "D3": "D1"}.get(x["device_id"], x["device_id"])
    dev = {f["target_id"] for f in attribute(s)["findings"] if f["category"] == "device_calibration"}
    assert dev == {"D1"}


def test_healthy_device_with_a_formerly_faulty_id_is_silent():
    s = baseline(20, devs=("UMI-F3-03", "UMI-F3-04"), ops=("OP-A1", "OP-B2"))
    assert attribute(s)["findings"] == []


def test_same_task_failing_across_devices_and_operators_is_a_task_problem():
    s = baseline(16)
    for i in range(6):
        s.append(sample(20 + i, ("D1", "D2")[i % 2], ("P1", "P2", "P3")[i % 3], "T9", outcome="failure" if i != 5 else "success"))
    f = attribute(s)["findings"]
    assert [(x["category"], x["target_id"]) for x in f] == [("task_design", "T9")]


def test_too_few_samples_never_blames_the_operator():
    s = baseline(16)
    s += [sample(30, "D1", "P9", "T1", outcome="failure"), sample(31, "D1", "P9", "T2", outcome="failure")]
    f = attribute(s)["findings"]
    assert [x["category"] for x in f] == ["insufficient_evidence"]
    assert "2 条样本" in f[0]["evidence"][0]["text_zh"]


def test_operator_without_a_control_group_is_not_blamed():
    """Only P9 ever did T9 on D9, so person, task and device cannot be told apart."""
    s = baseline(16) + [sample(30 + i, "D9", "P9", "T9", outcome="failure") for i in range(8)]
    assert [x["category"] for x in attribute(s)["findings"]] == ["insufficient_evidence"]


def test_operator_on_a_hard_task_is_not_blamed_for_the_task():
    s = baseline(16)
    for i in range(12):
        s.append(sample(30 + i, ("D1", "D2")[i % 2], ("P1", "P2", "P9", "P9")[i % 4], "T9", outcome="failure"))
    cats = {(x["category"], x["target_id"]) for x in attribute(s)["findings"]}
    assert cats == {("task_design", "T9")}


def test_dark_scene_and_processing_bug():
    s = baseline(16)
    s += [sample(30 + i, ("D1", "D2")[i % 2], ("P1", "P2")[i % 2], "T1", scene="SC-9", scene_luma=25.0) for i in range(4)]
    s += [sample(40 + i, ("D1", "D2")[i % 2], ("P1", "P2")[i % 2], "T2", proc="proc-2", frame_loss_pct=13.0) for i in range(4)]
    got = {(f["category"], f["target_id"]) for f in attribute(s)["findings"]}
    assert got == {("scene_environment", "SC-9"), ("data_processing", "proc-2")}


def test_clock_offset_on_all_devices_of_one_version_is_a_processing_problem():
    s = baseline(16) + [sample(30 + i, ("D1", "D2")[i % 2], "P1", "T1", proc="proc-2", sync_offset_ms=40.0) for i in range(6)]
    assert [(f["category"], f["target_id"]) for f in attribute(s)["findings"]] == [("data_processing", "proc-2")]


def test_planned_failure_and_recovery_are_not_anomalies():
    s = baseline(16)
    s += [sample(30 + i, "D1", "P1", "T1", outcome="failure", intent="failure_case") for i in range(3)]
    s += [sample(40 + i, "D1", "P1", "T1", outcome="recovered_success") for i in range(3)]
    assert attribute(s)["findings"] == []


def test_every_failing_sample_is_accounted_for():
    s = mixed_batch()
    res = attribute(s)
    bad = {x["sample_id"] for x in s if x["outcome"] == "failure" or any(c["status"] == G.FAIL for c in x["checks"].values())}
    assert bad == set(res["by_sample"])
    for f in res["findings"]:
        assert f["evidence"] and f["sample_ids"] and f["confidence"]["origin"] == "Estimated"


def test_stratified_p_matches_fisher_by_hand():
    pool = [{"sample_id": str(i), "g": i < 6} for i in range(11)]
    p = stratified_p(pool, {"0", "1", "2", "3"}, {str(i) for i in range(6)}, None)
    assert p == pytest.approx(15 / 330)
