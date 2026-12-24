from __future__ import annotations

import shutil
from pathlib import Path

from umi_gripper_lab.cad_gripper import generate_gripper_parts, render_gripper_showcases
from umi_gripper_lab.calibration import run_chessboard_calibration
from umi_gripper_lab.bimanual_sim import generate_bimanual_sessions
from umi_gripper_lab.pilot_batch import generate_pilot_batch
from umi_gripper_lab.sim_collect import collect_handheld_demo
from umi_gripper_lab.sim_replay import run_all_replays

ROOT = Path(__file__).resolve().parents[1]


def main() -> int:
    print("=== [1/5] Generating 3D Blue & White UMI-F3 Gripper ===", flush=True)
    generate_gripper_parts()
    render_gripper_showcases()

    print("=== [2/5] Running OpenCV Chessboard Hand-Eye Calibration ===", flush=True)
    run_chessboard_calibration()

    print("=== [3/5] Running Handheld Collection Demos ===", flush=True)
    for task in ("cup_pick_place", "peg_in_hole"):
        collect_handheld_demo(task)

    print("=== [4/5] Replaying 6 Calibration Errors + Tolerance Sweep ===", flush=True)
    run_all_replays()

    print("=== [5/7] Generating 30-Sample Supplier Pilot Batch & Attribution ===", flush=True)
    generate_pilot_batch()

    print("=== [6/7] Generating Bimanual 6-Camera Sync Sessions ===", flush=True)
    generate_bimanual_sessions()

    print("=== [7/7] Building Web Showcase Bundle ===", flush=True)
    import build_web
    build_web.main()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
