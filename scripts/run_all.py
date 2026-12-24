"""Regenerate every artefact of the lab, in dependency order.

Each step runs in its own process. Steps that do not need each other's output run side by side.
Usage: python scripts/run_all.py [step ...]      (no arguments = all steps)
"""
from __future__ import annotations

import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def human() -> None:
    import build_human
    build_human.main()


def gripper() -> None:
    from umi_gripper_lab.cad_gripper import generate_gripper_parts, render_gripper_showcases
    generate_gripper_parts()
    render_gripper_showcases()


def calibration() -> None:
    from umi_gripper_lab.calibration import run_chessboard_calibration
    run_chessboard_calibration()


def replay() -> None:
    from umi_gripper_lab.sim_collect import collect_handheld_demo
    from umi_gripper_lab.sim_replay import run_all_replays
    for task in ("cup_pick_place", "peg_in_hole"):
        collect_handheld_demo(task)
    run_all_replays()


def evidence() -> None:
    from umi_gripper_lab.gate_evidence import generate_gate_evidence
    bad = [g["key"] for g in generate_gate_evidence()["gates"] if not g["separates"]]
    if bad:
        raise SystemExit(f"These limits do not separate sound from faulty recordings: {', '.join(bad)}")


def pilot() -> None:
    from umi_gripper_lab.pilot_batch import generate_pilot_batches
    generate_pilot_batches()


def bimanual() -> None:
    from umi_gripper_lab.bimanual_sim import generate_bimanual_sessions
    generate_bimanual_sessions()


def capture() -> None:
    node = shutil.which("node")
    if not node:
        print("Node.js is not installed: outputs/capture_plans.json keeps its committed state")
        return
    subprocess.run([node, str(ROOT / "scripts" / "capture_plans.js")], cwd=ROOT, check=True)


def sample() -> None:
    import build_sample_recording
    build_sample_recording.main([])


def ledger() -> None:
    from umi_gripper_lab import sample_ledger
    sample_ledger.main()


def orders() -> None:
    node = shutil.which("node")
    if not node:
        print("Node.js is not installed: outputs/dataset_demo.json keeps its committed state")
        return
    subprocess.run([node, str(ROOT / "scripts" / "dataset_demo.js")], cwd=ROOT, check=True)


def web() -> None:
    import build_web
    build_web.main()


def docs() -> None:
    import build_docs
    build_docs.main()


STEPS = {f.__name__: f for f in (human, gripper, calibration, replay, evidence, pilot, bimanual, capture, sample, ledger, orders, web, docs)}
ORDER = [["human", "gripper"], ["calibration", "replay", "bimanual", "capture", "sample", "ledger"], ["evidence"], ["pilot", "orders"], ["web", "docs"]]   # evidence and pilot already use several cores


def _start(name: str) -> subprocess.Popen:
    return subprocess.Popen([sys.executable, str(Path(__file__).resolve()), "--step", name], cwd=ROOT)


def main(argv: list[str]) -> int:
    if argv[:1] == ["--step"]:
        sys.path[:0] = [str(ROOT / "src"), str(ROOT / "scripts")]
        STEPS[argv[1]]()
        return 0
    wanted = set(argv) or set(STEPS)
    if wanted - set(STEPS):
        raise SystemExit(f"Unknown step: {', '.join(sorted(wanted - set(STEPS)))}. Known: {', '.join(STEPS)}")
    for group in ORDER:
        names = [n for n in group if n in wanted]
        t0 = time.time()
        failed = [n for n, p in [(n, _start(n)) for n in names] if p.wait() != 0]
        if failed:
            raise SystemExit(f"Step failed: {', '.join(failed)}")
        if names:
            print(f"=== {' + '.join(names)} done in {time.time() - t0:.0f} s ===", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
