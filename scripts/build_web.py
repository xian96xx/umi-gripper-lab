from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

import trimesh

ROOT = Path(__file__).resolve().parents[1]
SRC_DIR = ROOT / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from umi_gripper_lab.cad_gripper import GRIPPER_GEOM, PART_SPECS, get_pad_dimple_points  # noqa: E402

PART_TROUBLESHOOT_ZH: dict[str, dict[str, str]] = {
    "part_sensor_pod": {
        "name_zh": "倒 Y 形三目视觉仓",
        "desc_zh": "珍珠白多面切面仓体，内置顶部广角 RGB 与双路 SLAM 模组。",
        "check_zh": "排查点：确认底座 4 颗锁紧螺丝无松动，磕碰后必须复拍 16 张棋盘格重标。",
    },
    "part_camera_optics": {
        "name_zh": "三目阶梯镜头环",
        "desc_zh": "冷钛灰金属镜筒，保护 1 颗广角 RGB 与 2 颗 SLAM 镜头。",
        "check_zh": "排查点：检查镜片表面有无指纹、划痕或遮光罩松脱导致的视野暗角。",
    },
    "part_hinge_hub": {
        "name_zh": "后置圆柱铰链轴座",
        "desc_zh": "Ø28 mm 倒角转轴座，内置磁编检测剪刀臂 0°~130° 开合角。",
        "check_zh": "排查点：开机空载开合 3 次校验磁编行程（≥8°），异常时检查磁环间距与线束。",
    },
    "part_jaw_left": {
        "name_zh": "左剪刀式夹爪臂",
        "desc_zh": "珍珠白倒角收窄水平臂（拇指操控侧）。",
        "check_zh": "排查点：检查与右臂的交叉间隙是否顺滑无擦碰，避免编码器读数阶跃。",
    },
    "part_jaw_right": {
        "name_zh": "右剪刀式夹爪臂",
        "desc_zh": "珍珠白倒角收窄水平臂（食/中指操控侧）。",
        "check_zh": "排查点：检查受载闭合时有无明显弹性偏摆或指尖不对齐。",
    },
    "part_pad_left": {
        "name_zh": "左钴蓝弧面触觉指垫",
        "desc_zh": "凹弧贴合圆柱物体，内侧带双排/三排触觉圆点防滑纹。",
        "check_zh": "排查点：定期检查橡胶表面磨损与油污，防止抓持水杯/水瓶时发生打滑。",
    },
    "part_pad_right": {
        "name_zh": "右钴蓝弧面触觉指垫",
        "desc_zh": "凹弧贴合圆柱物体，内侧带双排/三排触觉圆点防滑纹。",
        "check_zh": "排查点：与左垫闭合时应平行贴合（闭合缝隙 ≈ 4 mm），不齐则校准零位。",
    },
    "part_strap_left": {
        "name_zh": "左拇指魔术贴指套",
        "desc_zh": "腕下卡槽支架 + 深海蓝紧凑拇指套环。",
        "check_zh": "排查点：检查魔术贴黏合度与朝向，佩戴过松会导致抓持角度滞后抖动。",
    },
    "part_strap_right": {
        "name_zh": "右食中指魔术贴指套",
        "desc_zh": "腕下卡槽支架 + 深海蓝加宽双指套环。",
        "check_zh": "排查点：确认指背不挡住顶部广角 RGB 视野（遮挡率需 < 20%）。",
    },
}


def _export_gripper_3d_js(out_js: Path) -> float:
    pdir = ROOT / "assets" / "gripper_parts"
    parts_data = {}
    for name, spec in PART_SPECS.items():
        obj_p = pdir / f"{name}.obj"
        mesh = trimesh.load(str(obj_p), force="mesh", process=False)
        # Compact rounded flat arrays for fast web loading
        verts = [round(float(v), 4) for v in mesh.vertices.reshape(-1)]
        faces = [int(i) for i in mesh.faces.reshape(-1)]
        tb = PART_TROUBLESHOOT_ZH[name]
        parts_data[name] = {
            "name_zh": tb["name_zh"],
            "desc_zh": tb["desc_zh"],
            "check_zh": tb["check_zh"],
            "frame": str(spec["frame"]),
            "rgba": [round(float(c), 3) for c in spec["rgba"]],  # type: ignore[attr-defined]
            "vertices": verts,
            "faces": faces,
        }

    dimples_l = [[round(v, 4) for v in pt] for pt in get_pad_dimple_points(-1)]
    dimples_r = [[round(v, 4) for v in pt] for pt in get_pad_dimple_points(+1)]

    # Export task objects for real-time bimanual 3D stage
    obj_dir = ROOT / "assets" / "task_objects"
    obj_specs = {
        "bottle_obj": ("sculta_bottle_cap.obj", 0.72, [0.16, 0.68, 0.72]),
        "crate_bin": ("sculta_crate_bin.obj", 1.0, [0.86, 0.56, 0.24]),
        "block_obj": ("sculta_box.obj", 0.50, [0.92, 0.42, 0.36]),
        "divided_tray": ("sculta_divided_tray.obj", 1.0, [0.30, 0.62, 0.48]),
    }
    scene_objects = {}
    for key, (fname, scale, rgb) in obj_specs.items():
        op = obj_dir / fname
        if op.exists():
            om = trimesh.load(str(op), force="mesh", process=False)
            scene_objects[key] = {
                "rgb": rgb,
                "vertices": [round(float(v) * scale, 4) for v in om.vertices.reshape(-1)],
                "faces": [int(i) for i in om.faces.reshape(-1)],
            }

    payload = {
        "geom": {
            "hinge_local": list(GRIPPER_GEOM.hinge_local),
            "tcp_local": list(GRIPPER_GEOM.tcp_local),
            "slam_imu_local": list(GRIPPER_GEOM.slam_imu_local),
            "cam_local": list(GRIPPER_GEOM.cam_local),
            "lever_arm_mm": round(GRIPPER_GEOM.lever_arm_m * 1000.0, 1),
        },
        "dimples_left": dimples_l,
        "dimples_right": dimples_r,
        "parts": parts_data,
        "scene_objects": scene_objects,
    }
    text = "window.UMI_GRIPPER_3D = " + json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + ";\n"
    out_js.write_text(text, encoding="utf-8")
    return round(out_js.stat().st_size / 1024.0, 1)


def main() -> int:
    web_dir = ROOT / "web"
    assets_dir = web_dir / "assets"
    pilot_assets = assets_dir / "pilot"
    assets_dir.mkdir(parents=True, exist_ok=True)
    pilot_assets.mkdir(parents=True, exist_ok=True)

    gripper_manifest = json.loads((ROOT / "assets" / "gripper_parts" / "gripper_manifest.json").read_text(encoding="utf-8"))
    cal_result = json.loads((ROOT / "outputs" / "calibration" / "calibration_result.json").read_text(encoding="utf-8"))
    replay_result = json.loads((ROOT / "outputs" / "replay_results.json").read_text(encoding="utf-8"))

    pilot_path = ROOT / "outputs" / "pilot_batch.json"
    pilot_result = json.loads(pilot_path.read_text(encoding="utf-8")) if pilot_path.exists() else {}

    demos = {}
    for task in ("cup_pick_place", "peg_in_hole"):
        p = ROOT / "outputs" / "demos" / f"{task}_summary.json"
        if p.exists():
            demos[task] = json.loads(p.read_text(encoding="utf-8"))

    for name in (
        "gripper_assembled.png",
        "gripper_exploded.png",
        "calibration_compare.png",
        "calibration_poses_grid.png",
        "tolerance_ruler.png",
        "pilot_tasks_preview.png",
    ):
        src = ROOT / "outputs" / "media" / name
        if src.exists():
            shutil.copy2(src, assets_dir / name)

    for task, d in demos.items():
        mp4 = Path(d["sync_mp4"])
        if mp4.exists():
            shutil.copy2(mp4, assets_dir / mp4.name)
            d["sync_mp4_rel"] = f"assets/{mp4.name}"

    for task, items in replay_result["replays"].items():
        for r in items:
            mp4 = r.get("video_mp4")
            if mp4 and Path(mp4).exists():
                dst = assets_dir / Path(mp4).name
                shutil.copy2(mp4, dst)
                r["video_rel"] = f"assets/{dst.name}"

    for p in pilot_assets.glob("*.mp4"):
        p.unlink()
    copied: set[str] = set()
    for s in pilot_result.get("samples", []):
        for key_src, key_rel in (("collect_mp4", "collect_rel"), ("replay_mp4", "replay_rel")):
            mp4 = s.get(key_src)
            if mp4 and Path(mp4).exists():
                name = Path(mp4).name
                if name not in copied:
                    shutil.copy2(mp4, pilot_assets / name)
                    copied.add(name)
                s[key_rel] = f"assets/pilot/{name}"

    payload = {
        "gripper": gripper_manifest,
        "calibration": cal_result,
        "demos": demos,
        "replay": replay_result,
        "pilot": pilot_result,
    }
    (web_dir / "data.js").write_text(
        "window.UMI_LAB = " + json.dumps(payload, ensure_ascii=False) + ";\n",
        encoding="utf-8",
    )
    # Copy bimanual 6-cam videos & write web/bimanual_data.js
    bi_assets = assets_dir / "bimanual"
    bi_assets.mkdir(parents=True, exist_ok=True)
    bi_path = ROOT / "outputs" / "bimanual_sessions.json"
    bi_count = 0
    if bi_path.exists():
        bi_data = json.loads(bi_path.read_text(encoding="utf-8"))
        for sid, s in bi_data.get("sessions", {}).items():
            mp4 = Path(s["video_mp4"])
            if mp4.exists():
                shutil.copy2(mp4, bi_assets / mp4.name)
                s["video_rel"] = f"assets/bimanual/{mp4.name}"
                bi_count += 1
        pv = ROOT / "outputs" / "media" / "bimanual_6cam_preview.png"
        if pv.exists():
            shutil.copy2(pv, assets_dir / pv.name)
        (web_dir / "bimanual_data.js").write_text(
            "window.UMI_BIMANUAL = " + json.dumps(bi_data, ensure_ascii=False, separators=(",", ":")) + ";\n",
            encoding="utf-8",
        )

    kb_3d = _export_gripper_3d_js(web_dir / "gripper_3d.js")
    print(f"Built {web_dir / 'data.js'} ({len(copied)} pilot MP4s), gripper_3d.js ({kb_3d} KB), bimanual ({bi_count} 6-cam MP4s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
