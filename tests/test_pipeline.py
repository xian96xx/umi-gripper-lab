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


def test_task_objects_and_pilot_batch_attribution() -> None:
    obj_dir = ROOT / "assets" / "task_objects"
    expected_objs = (
        "sculta_bottle_cap.obj",
        "sculta_bowl.obj",
        "sculta_box.obj",
        "sculta_crate_bin.obj",
        "sculta_divided_tray.obj",
        "sculta_flange_plate.obj",
        "sculta_mug_handle.obj",
        "sculta_pen_holder.obj",
        "sculta_pitcher.obj",
        "sculta_spur_gear.obj",
        "sculta_tray.obj",
        "sculta_wrench.obj",
    )
    for fname in expected_objs:
        p = obj_dir / fname
        assert p.exists(), f"Missing reused task object: {p}"
        m = trimesh.load(str(p), force="mesh", process=True)
        assert m.is_watertight, f"Task object not watertight: {fname}"

    pilot = json.loads((ROOT / "outputs" / "pilot_batch.json").read_text(encoding="utf-8"))
    assert pilot["total_samples"] == 30
    samples = pilot["samples"]
    assert sum(1 for s in samples if s["initial_status"] == "auto_pass") == 15
    assert len(pilot["pipeline_stages"]) == 5
    for s in samples:
        for k in ("encoder", "calib", "sync", "smoothness", "vision", "replay"):
            assert k in s["checks"]

    alerts = pilot["alerts"]
    assert len([a for a in alerts if a["type"] == "device" and a["target_id"] == "UMI-F3-03"]) == 1
    assert len([a for a in alerts if a["type"] == "pipeline" and a["target_id"] == "UMI-F3-04"]) == 1
    assert len([a for a in alerts if a["type"] == "operator" and a["target_id"] == "OP-B2"]) == 1
    assert len(alerts) == 3
    for a in alerts:
        assert len(a["sop_steps"]) == 4


def test_bimanual_sessions_exist() -> None:
    bi = json.loads((ROOT / "outputs" / "bimanual_sessions.json").read_text(encoding="utf-8"))
    sessions = bi["sessions"]
    assert "bimanual_bottle_pack" in sessions
    assert "bimanual_dual_sort" in sessions
    for _, s in sessions.items():
        assert len(s["frames"]) >= 80
        assert len(s["frames"][0]["offsets_ms"]) == 8


def test_slim_live_3d_web_bundle() -> None:
    web_dir = ROOT / "web"
    for f in ("index.html", "styles.css", "app.js", "studio3d.js", "assets_3d.js", "data.js", "bimanual_data.js"):
        assert (web_dir / f).exists(), f"Missing web file: {f}"
    assert (web_dir / "vendor" / "three.min.js").exists()
    assert (web_dir / "assets" / "calibration_compare.png").exists()
    assert (web_dir / "assets" / "tolerance_ruler.png").exists()
    # Confirm zero pre-rendered MP4 bloat remains inside web/
    assert list(web_dir.rglob("*.mp4")) == [], "web/ should be 100% live 3D with zero MP4 bloat!"
    raw = (web_dir / "assets_3d.js").read_text(encoding="utf-8")
    bundle = json.loads(raw[raw.index("{") : raw.rindex("}") + 1])
    assert len(bundle["catalog"]) == 25
    assert len(bundle["scene_objects"]) == 12
    for sid in ("kitchen_prep", "industrial_bench", "retail_pack"):
        scene = bundle["scenes"][sid]
        assert scene.get("props") and scene.get("tasks") and scene.get("demo")
    assert (ROOT / ".github" / "workflows" / "pages.yml").exists()
    assert (ROOT / "docs" / "PRD.md").exists()
