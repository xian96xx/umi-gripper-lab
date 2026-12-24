from __future__ import annotations

import json
from pathlib import Path

import mujoco
import numpy as np
import pytest
import trimesh

from umi_gripper_lab import mjcf_builder as mjcf
from umi_gripper_lab.paths import resolve_repo_path
from umi_gripper_lab.simulation.batches import TASKS
from umi_gripper_lab.simulation.episode import DeviceState, EpisodeSpec, run_collection, run_replay

ROOT = Path(__file__).resolve().parents[1]


def test_all_gripper_parts_exist_and_watertight() -> None:
    manifest = json.loads((ROOT / "assets" / "gripper_parts" / "gripper_manifest.json").read_text(encoding="utf-8"))
    parts = manifest["parts"]
    assert len(parts) == 9
    for name, info in parts.items():
        p = resolve_repo_path(info["obj_path"])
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
    assert resolve_repo_path(res["tolerance_ruler_png"]).exists()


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
        jerk = [f[k] for f in s["frames"] for k in ("l_jerk", "r_jerk") if f[k] is not None]
        assert s["origin"] == "Synthetic" and len(set(jerk)) > 20 and max(jerk) != 55.0, "jerk must not be clipped"


def test_physics_runs_here_and_now() -> None:
    """One take without cameras: MuJoCo itself works on this machine, not only its stored results."""
    log = run_collection(EpisodeSpec("cup_pick_place"), DeviceState(), render=False)
    assert log.outcome["success"] and log.fsm["done"]
    assert [e["event"] for e in log.events] == ["contact", "grasp", "lift", "move", "release", "stabilize", "success"]
    shifted = run_replay(run_collection(EpisodeSpec("peg_in_hole"), DeviceState(pod_tx_mm=15.0), render=False))
    assert not shifted["outcome"]["success"], "a 15 mm offset must not fit a hole with 3 mm clearance"


def _height(m, d, geoms, x: float, y: float) -> float:
    """Top surface of these geoms at (x, y), by a vertical ray."""
    top = -1.0
    for g in geoms:
        start, down = np.array([x, y, 0.5]), np.array([0.0, 0.0, -1.0])
        is_mesh = m.geom_type[g] == mujoco.mjtGeom.mjGEOM_MESH
        s = mujoco.mj_rayMesh(m, d, g, start, down) if is_mesh else mujoco.mju_rayGeom(d.geom_xpos[g], d.geom_xmat[g], m.geom_size[g], start, down, m.geom_type[g])
        top = max(top, 0.5 - s) if s >= 0 else top
    return top


@pytest.mark.parametrize("task, target, centre, half_width", [
    ("cup_pick_place", "target_tray", mjcf.CUP_TRAY_XY, mjcf.CUP_OUTER_R), ("bottle_to_bin", "crate_bin", mjcf.BIN_XY, mjcf.BOTTLE_R * 0.86),
    ("block_to_tray", "divided_tray", mjcf.DTRAY_SLOT_XY, mjcf.BLOCK_HALF), ("peg_in_hole", "socket_block", mjcf.SOCKET_XY, mjcf.PEG_R)])
def test_stated_clearances_match_the_model(task, target, centre, half_width) -> None:
    m = mujoco.MjModel.from_xml_string(mjcf.build_task_scene_xml(task))
    d = mujoco.MjData(m)
    mujoco.mj_forward(m, d)
    body = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, target)
    geoms = [g for g in range(m.ngeom) if m.geom_bodyid[g] == body and m.geom_contype[g]]
    floor = _height(m, d, geoms, *centre)
    walls = [next(r for r in np.arange(0.0, 0.14, 0.0005) if _height(m, d, geoms, centre[0] + ux * r, centre[1] + uy * r) > floor + 0.006)
             for ux, uy in ((1, 0), (-1, 0), (0, 1), (0, -1))]
    assert 1000.0 * (min(walls) - half_width) == pytest.approx(TASKS[task]["clearance_mm"], abs=0.6)
