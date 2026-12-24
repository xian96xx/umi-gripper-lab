from __future__ import annotations

import json
from pathlib import Path

import trimesh

ROOT = Path(__file__).resolve().parents[1]


def test_all_gripper_parts_exist_and_watertight() -> None:
    manifest = json.loads((ROOT / "assets" / "gripper_parts" / "gripper_manifest.json").read_text(encoding="utf-8"))
    parts = manifest["parts"]
    assert len(parts) == 9
    for name, info in parts.items():
        p = Path(info["obj_path"])
        assert p.exists(), f"Missing part mesh: {p}"
        mesh = trimesh.load(str(p), force="mesh", process=True)
        assert mesh.is_watertight, f"Part not watertight: {name}"
    assert 120.0 <= manifest["lever_arm_mm"] <= 135.0


def test_calibration_solves_and_improves_accuracy() -> None:
    cal = json.loads((ROOT / "outputs" / "calibration" / "calibration_result.json").read_text(encoding="utf-8"))
    assert cal["n_poses_valid"] >= 12
    assert cal["opencv_rms_reproj_px"] < 1.0
    assert cal["after_calibration"]["reproj_error_px"] < 1.0
    assert cal["after_calibration"]["tcp_rot_error_deg"] < 0.5
    assert cal["after_calibration"]["tcp_pos_error_mm"] < cal["before_calibration"]["tcp_pos_error_mm"]


def test_replay_baseline_passes_and_errors_break_peg_in_hole() -> None:
    res = json.loads((ROOT / "outputs" / "replay_results.json").read_text(encoding="utf-8"))
    cup_by_id = {r["cond_id"]: r for r in res["replays"]["cup_pick_place"]}
    peg_by_id = {r["cond_id"]: r for r in res["replays"]["peg_in_hole"]}

    assert cup_by_id["calibrated"]["success"] is True
    assert peg_by_id["calibrated"]["success"] is True
    assert peg_by_id["trans_5mm"]["success"] is False
    assert peg_by_id["trans_10mm"]["success"] is False
    assert peg_by_id["rot_2deg"]["success"] is False
    assert peg_by_id["rot_5deg"]["success"] is False
    assert peg_by_id["combo_5mm_2deg"]["success"] is False
    assert Path(res["tolerance_ruler_png"]).exists()


def test_web_bundle_assets_exist() -> None:
    web_dir = ROOT / "web"
    assert (web_dir / "index.html").exists()
    assert (web_dir / "data.js").exists()
    for img in (
        "gripper_assembled.png",
        "gripper_exploded.png",
        "calibration_compare.png",
        "calibration_poses_grid.png",
        "tolerance_ruler.png",
        "pilot_tasks_preview.png",
    ):
        assert (web_dir / "assets" / img).exists(), f"Missing web asset: {img}"


def test_task_objects_and_pilot_batch_attribution() -> None:
    obj_dir = ROOT / "assets" / "task_objects"
    for fname in ("sculta_bottle_cap.obj", "sculta_crate_bin.obj", "sculta_box.obj", "sculta_divided_tray.obj"):
        p = obj_dir / fname
        assert p.exists(), f"Missing reused task object: {p}"
        m = trimesh.load(str(p), force="mesh", process=True)
        assert m.is_watertight, f"Task object not watertight: {fname}"

    pilot = json.loads((ROOT / "outputs" / "pilot_batch.json").read_text(encoding="utf-8"))
    assert pilot["total_samples"] == 30
    samples = pilot["samples"]
    assert sum(1 for s in samples if s["initial_status"] == "auto_pass") == 15
    assert len(pilot["pipeline_stages"]) == 5

    # All 6 checks must exist on every sample
    for s in samples:
        for k in ("encoder", "calib", "sync", "smoothness", "vision", "replay"):
            assert k in s["checks"], f"Missing check {k} on {s['sample_id']}"

    # Attribution must cleanly isolate UMI-F3-03 (device), UMI-F3-04 (pipeline), and OP-B2 (operator)
    alerts = pilot["alerts"]
    dev_alerts = [a for a in alerts if a["type"] == "device" and a["target_id"] == "UMI-F3-03"]
    pipe_alerts = [a for a in alerts if a["type"] == "pipeline" and a["target_id"] == "UMI-F3-04"]
    op_alerts = [a for a in alerts if a["type"] == "operator" and a["target_id"] == "OP-B2"]
    assert len(dev_alerts) == 1
    assert len(pipe_alerts) == 1
    assert len(op_alerts) == 1
    assert len(alerts) == 3
    for a in alerts:
        assert len(a["sop_steps"]) == 4

    # Check web pilot videos & 3D assets exist
    for s in samples:
        assert (ROOT / "web" / "assets" / "pilot" / Path(s["collect_mp4"]).name).exists()
        assert (ROOT / "web" / "assets" / "pilot" / Path(s["replay_mp4"]).name).exists()
    assert (ROOT / "web" / "vendor" / "three.min.js").exists()
    assert (ROOT / "web" / "gripper_3d.js").exists()
    assert (ROOT / "web" / "viewer3d.js").exists()
    assert (ROOT / ".github" / "workflows" / "pages.yml").exists()

    assert (ROOT / "docs" / "PRD.md").exists()
    assert (ROOT / "docs" / "INTERVIEW_PITCH.md").exists()


def test_bimanual_6cam_sessions_and_web_bundle() -> None:
    bi = json.loads((ROOT / "outputs" / "bimanual_sessions.json").read_text(encoding="utf-8"))
    sessions = bi["sessions"]
    assert "bimanual_bottle_pack" in sessions
    assert "bimanual_dual_sort" in sessions
    for sid, s in sessions.items():
        assert len(s["frames"]) >= 80
        f0 = s["frames"][0]
        assert len(f0["offsets_ms"]) == 8
        mp4 = ROOT / "web" / "assets" / "bimanual" / Path(s["video_mp4"]).name
        assert mp4.exists(), f"Missing bimanual web MP4: {mp4}"
    assert (ROOT / "web" / "bimanual_data.js").exists()
    assert (ROOT / "web" / "bimanual3d.js").exists()
    assert (ROOT / "web" / "assets" / "bimanual_6cam_preview.png").exists()

