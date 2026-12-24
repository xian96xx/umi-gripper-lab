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

PART_INFO_ZH: dict[str, dict[str, str]] = {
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

# Scene object registry: ready to plug into both Asset Library and Live Bimanual Studio
SCENE_OBJECT_SPECS = {
    "bottle_obj": {
        "file": "sculta_bottle_cap.obj",
        "scale": 0.72,
        "rgb": [0.16, 0.68, 0.72],
        "name_zh": "青色实验水瓶",
        "category": "graspable",
        "cat_zh": "可抓物体",
        "role_zh": "中等难度圆柱抓放目标（适配收纳盒任务）",
        "grasp_half_z": 0.048,
    },
    "block_obj": {
        "file": "sculta_box.obj",
        "scale": 0.50,
        "rgb": [0.92, 0.42, 0.36],
        "name_zh": "珊瑚红物料块",
        "category": "graspable",
        "cat_zh": "可抓物体",
        "role_zh": "中偏严方形物料块（适配 3 格分格托盘）",
        "grasp_half_z": 0.0175,
    },
    "crate_bin": {
        "file": "sculta_crate_bin.obj",
        "scale": 1.0,
        "rgb": [0.86, 0.56, 0.24],
        "name_zh": "琥珀色收纳盒",
        "category": "container",
        "cat_zh": "容器工装",
        "role_zh": "双臂协同扶盒/装瓶容器（带双侧镂空提手）",
        "grasp_half_z": 0.037,
    },
    "divided_tray": {
        "file": "sculta_divided_tray.obj",
        "scale": 1.0,
        "rgb": [0.30, 0.62, 0.48],
        "name_zh": "三格分拣托盘",
        "category": "container",
        "cat_zh": "容器工装",
        "role_zh": "含 2 道隔板的分拣目标工装，考验定位精度",
        "grasp_half_z": 0.017,
    },
}

PROCEDURAL_CATALOG = [
    {
        "id": "cup_obj",
        "name_zh": "珊瑚红水杯",
        "category": "graspable",
        "cat_zh": "可抓物体",
        "kind": "procedural",
        "extents_mm": [64.0, 64.0, 80.0],
        "faces": 96,
        "watertight": True,
        "role_zh": "宽松难度抓放目标（验证宽任务会掩盖硬件装歪）",
    },
    {
        "id": "peg_obj",
        "name_zh": "金色精密圆销",
        "category": "graspable",
        "cat_zh": "可抓物体",
        "kind": "procedural",
        "extents_mm": [20.0, 20.0, 78.0],
        "faces": 64,
        "watertight": True,
        "role_zh": "高精密插孔目标（半径间隙仅 3 mm，歪 2° 必卡死）",
    },
    {
        "id": "socket_block",
        "name_zh": "精密圆孔底座",
        "category": "container",
        "cat_zh": "容器工装",
        "kind": "procedural",
        "extents_mm": [84.0, 84.0, 44.0],
        "faces": 128,
        "watertight": True,
        "role_zh": "Ø26 mm 内孔测试座（青色圈标出 3 mm 间隙）",
    },
]


def _export_assets_3d_js(out_js: Path) -> float:
    pdir = ROOT / "assets" / "gripper_parts"
    parts_data = {}
    catalog = [
        {
            "id": "umi_f3_full",
            "name_zh": "蓝白 UMI-F3 整机（双形态）",
            "category": "hardware",
            "cat_zh": "硬件设备",
            "kind": "assembly",
            "extents_mm": [98.0, 83.2, 198.0],
            "faces": 0,
            "watertight": True,
            "role_zh": "支持 0°~130° 开合、9 零件爆炸拆解、手持指套↔机械臂法兰切换",
        }
    ]

    total_gripper_faces = 0
    for name, spec in PART_SPECS.items():
        obj_p = pdir / f"{name}.obj"
        mesh = trimesh.load(str(obj_p), force="mesh", process=False)
        verts = [round(float(v), 4) for v in mesh.vertices.reshape(-1)]
        faces = [int(i) for i in mesh.faces.reshape(-1)]
        ext_mm = [round(float(x) * 1000.0, 1) for x in mesh.extents]
        n_faces = int(len(mesh.faces))
        total_gripper_faces += n_faces
        tb = PART_INFO_ZH[name]
        parts_data[name] = {
            "name_zh": tb["name_zh"],
            "desc_zh": tb["desc_zh"],
            "check_zh": tb["check_zh"],
            "frame": str(spec["frame"]),
            "rgba": [round(float(c), 3) for c in spec["rgba"]],  # type: ignore[attr-defined]
            "extents_mm": ext_mm,
            "faces": n_faces,
            "watertight": bool(mesh.is_watertight),
            "vertices": verts,
            "faces": faces,
        }
        catalog.append({
            "id": name,
            "name_zh": tb["name_zh"],
            "category": "hardware",
            "cat_zh": "硬件零件",
            "kind": "gripper_part",
            "extents_mm": ext_mm,
            "faces": n_faces,
            "watertight": bool(mesh.is_watertight),
            "role_zh": tb["desc_zh"],
            "check_zh": tb["check_zh"],
        })
    catalog[0]["faces"] = total_gripper_faces

    obj_dir = ROOT / "assets" / "task_objects"
    scene_objects = {}
    for key, spec in SCENE_OBJECT_SPECS.items():
        op = obj_dir / spec["file"]
        if not op.exists():
            continue
        om = trimesh.load(str(op), force="mesh", process=False)
        sc = float(spec["scale"])
        ext_mm = [round(float(x) * sc * 1000.0, 1) for x in om.extents]
        n_faces = int(len(om.faces))
        scene_objects[key] = {
            "name_zh": spec["name_zh"],
            "category": spec["category"],
            "cat_zh": spec["cat_zh"],
            "role_zh": spec["role_zh"],
            "rgb": spec["rgb"],
            "extents_mm": ext_mm,
            "faces": n_faces,
            "watertight": bool(om.is_watertight),
            "grasp_half_z": spec["grasp_half_z"],
            "vertices": [round(float(v) * sc, 4) for v in om.vertices.reshape(-1)],
            "faces": [int(i) for i in om.faces.reshape(-1)],
        }
        catalog.append({
            "id": key,
            "name_zh": spec["name_zh"],
            "category": spec["category"],
            "cat_zh": spec["cat_zh"],
            "kind": "mesh_object",
            "extents_mm": ext_mm,
            "faces": n_faces,
            "watertight": bool(om.is_watertight),
            "role_zh": spec["role_zh"],
        })

    catalog.extend(PROCEDURAL_CATALOG)

    payload = {
        "geom": {
            "hinge_local": list(GRIPPER_GEOM.hinge_local),
            "tcp_local": list(GRIPPER_GEOM.tcp_local),
            "slam_imu_local": list(GRIPPER_GEOM.slam_imu_local),
            "cam_local": list(GRIPPER_GEOM.cam_local),
            "cam_lookat_local": list(GRIPPER_GEOM.cam_lookat_local),
            "cam_fovy_deg": GRIPPER_GEOM.cam_fovy_deg,
            "slam_left_cam_local": list(GRIPPER_GEOM.slam_left_cam_local),
            "slam_left_lookat_local": list(GRIPPER_GEOM.slam_left_lookat_local),
            "slam_right_cam_local": list(GRIPPER_GEOM.slam_right_cam_local),
            "slam_right_lookat_local": list(GRIPPER_GEOM.slam_right_lookat_local),
            "slam_fovy_deg": GRIPPER_GEOM.slam_fovy_deg,
            "lever_arm_mm": round(GRIPPER_GEOM.lever_arm_m * 1000.0, 1),
        },
        "dimples_left": [[round(v, 4) for v in pt] for pt in get_pad_dimple_points(-1)],
        "dimples_right": [[round(v, 4) for v in pt] for pt in get_pad_dimple_points(+1)],
        "parts": parts_data,
        "scene_objects": scene_objects,
        "catalog": catalog,
    }
    text = "window.UMI_ASSETS_3D = " + json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + ";\n"
    out_js.write_text(text, encoding="utf-8")
    return round(out_js.stat().st_size / 1024.0, 1)


def main() -> int:
    web_dir = ROOT / "web"
    assets_dir = web_dir / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)

    # Remove stale pre-rendered MP4s and redundant scripts so web/ stays lightweight & 100% live 3D
    for sub in ("pilot", "bimanual"):
        d = assets_dir / sub
        if d.exists():
            shutil.rmtree(d)
    for mp4 in assets_dir.glob("*.mp4"):
        mp4.unlink()
    for stale_png in ("gripper_assembled.png", "gripper_exploded.png", "calibration_poses_grid.png", "pilot_tasks_preview.png", "bimanual_6cam_preview.png"):
        p = assets_dir / stale_png
        if p.exists():
            p.unlink()
    for stale_js in ("viewer3d.js", "bimanual3d.js", "gripper_3d.js"):
        p = web_dir / stale_js
        if p.exists():
            p.unlink()

    # Keep only the 2 scientific evidence charts (real OpenCV calibration & MuJoCo tolerance sweep)
    for name in ("calibration_compare.png", "tolerance_ruler.png"):
        src = ROOT / "outputs" / "media" / name
        if src.exists():
            shutil.copy2(src, assets_dir / name)

    gripper_manifest = json.loads((ROOT / "assets" / "gripper_parts" / "gripper_manifest.json").read_text(encoding="utf-8"))
    cal_result = json.loads((ROOT / "outputs" / "calibration" / "calibration_result.json").read_text(encoding="utf-8"))
    replay_result = json.loads((ROOT / "outputs" / "replay_results.json").read_text(encoding="utf-8"))
    pilot_path = ROOT / "outputs" / "pilot_batch.json"
    pilot_result = json.loads(pilot_path.read_text(encoding="utf-8")) if pilot_path.exists() else {}

    # Strip local absolute video paths from web payload
    for s in pilot_result.get("samples", []):
        s.pop("collect_mp4", None)
        s.pop("replay_mp4", None)
        s.pop("collect_rel", None)
        s.pop("replay_rel", None)
    for task, items in replay_result.get("replays", {}).items():
        for r in items:
            r.pop("video_mp4", None)
            r.pop("video_rel", None)

    (web_dir / "data.js").write_text(
        "window.UMI_LAB = "
        + json.dumps({"gripper": gripper_manifest, "calibration": cal_result, "replay": replay_result, "pilot": pilot_result}, ensure_ascii=False)
        + ";\n",
        encoding="utf-8",
    )

    bi_path = ROOT / "outputs" / "bimanual_sessions.json"
    if bi_path.exists():
        bi_data = json.loads(bi_path.read_text(encoding="utf-8"))
        for sid, s in bi_data.get("sessions", {}).items():
            s.pop("video_mp4", None)
            s.pop("video_rel", None)
        (web_dir / "bimanual_data.js").write_text(
            "window.UMI_BIMANUAL = " + json.dumps(bi_data, ensure_ascii=False, separators=(",", ":")) + ";\n",
            encoding="utf-8",
        )

    kb_3d = _export_assets_3d_js(web_dir / "assets_3d.js")
    total_mb = round(sum(p.stat().st_size for p in web_dir.rglob("*") if p.is_file()) / (1024 * 1024), 2)
    print(f"Built clean web bundle: assets_3d.js ({kb_3d} KB) | total web/ = {total_mb} MB (zero MP4 bloat!)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
