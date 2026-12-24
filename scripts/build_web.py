from __future__ import annotations

import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main() -> int:
    web_dir = ROOT / "web"
    assets_dir = web_dir / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)

    gripper_manifest = json.loads((ROOT / "assets" / "gripper_parts" / "gripper_manifest.json").read_text(encoding="utf-8"))
    cal_result = json.loads((ROOT / "outputs" / "calibration" / "calibration_result.json").read_text(encoding="utf-8"))
    replay_result = json.loads((ROOT / "outputs" / "replay_results.json").read_text(encoding="utf-8"))

    demos = {}
    for task in ("cup_pick_place", "peg_in_hole"):
        p = ROOT / "outputs" / "demos" / f"{task}_summary.json"
        if p.exists():
            d = json.loads(p.read_text(encoding="utf-8"))
            demos[task] = d

    # Copy images
    for name in (
        "gripper_assembled.png",
        "gripper_exploded.png",
        "calibration_compare.png",
        "calibration_poses_grid.png",
        "tolerance_ruler.png",
    ):
        src = ROOT / "outputs" / "media" / name
        if src.exists():
            shutil.copy2(src, assets_dir / name)

    # Copy collect sync MP4s
    for task, d in demos.items():
        mp4 = Path(d["sync_mp4"])
        if mp4.exists():
            shutil.copy2(mp4, assets_dir / mp4.name)
            d["sync_mp4_rel"] = f"assets/{mp4.name}"

    # Copy replay MP4s
    for task, items in replay_result["replays"].items():
        for r in items:
            mp4 = r.get("video_mp4")
            if mp4 and Path(mp4).exists():
                dst = assets_dir / Path(mp4).name
                shutil.copy2(mp4, dst)
                r["video_rel"] = f"assets/{dst.name}"

    payload = {
        "gripper": gripper_manifest,
        "calibration": cal_result,
        "demos": demos,
        "replay": replay_result,
    }
    (web_dir / "data.js").write_text(
        "window.UMI_LAB = " + json.dumps(payload, ensure_ascii=False) + ";\n",
        encoding="utf-8",
    )
    print(f"Built {web_dir / 'data.js'} and copied assets into {assets_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
