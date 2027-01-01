from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

import numpy as np
import trimesh

ROOT = Path(__file__).resolve().parents[1]
SRC_DIR = ROOT / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from umi_gripper_lab import mjcf_builder as mjcf  # noqa: E402
from umi_gripper_lab.cad_gripper import GRIPPER_GEOM, PART_SPECS, get_pad_dimple_points  # noqa: E402
from umi_gripper_lab.pilot_batch import OUT_FILES  # noqa: E402
from umi_gripper_lab.quality.gates import load_gates  # noqa: E402
from umi_gripper_lab.simulation.episode import SOCKET_INNER_R_BY_TASK  # noqa: E402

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

# 12 real watertight .obj scene objects
SCENE_OBJECT_SPECS = {
    "mug_obj": {
        "file": "sculta_mug_handle.obj", "scale": 0.72, "rgb": [0.94, 0.90, 0.84],
        "name_zh": "陶瓷咖啡杯", "category": "graspable", "cat_zh": "可抓物体",
        "role_zh": "厨房备餐台核心物体，带侧面把手，考验抓持角度", "grasp_half_z": 0.035,
    },
    "bowl_obj": {
        "file": "sculta_bowl.obj", "scale": 0.78, "rgb": [0.92, 0.76, 0.56],
        "name_zh": "奶油汤碗", "category": "container", "cat_zh": "容器工装",
        "role_zh": "厨房备餐台碗具，可作放置目标或双手端取练习", "grasp_half_z": 0.022,
    },
    "pitcher_obj": {
        "file": "sculta_pitcher.obj", "scale": 0.76, "rgb": [0.28, 0.58, 0.88],
        "name_zh": "蓝白水壶", "category": "graspable", "cat_zh": "可抓物体",
        "role_zh": "高重心壶具，适合演示倾倒与防急甩平滑度", "grasp_half_z": 0.050,
    },
    "tray_obj": {
        "file": "sculta_tray.obj", "scale": 1.45, "rgb": [0.46, 0.56, 0.62],
        "name_zh": "备餐托盘", "category": "container", "cat_zh": "容器工装",
        "role_zh": "厨房备餐台宽敞承托盘（203 × 145 mm）", "grasp_half_z": 0.016,
    },
    "bottle_obj": {
        "file": "sculta_bottle_cap.obj", "scale": 0.72, "rgb": [0.16, 0.68, 0.72],
        "name_zh": "青色实验水瓶", "category": "graspable", "cat_zh": "可抓物体",
        "role_zh": "中等难度圆柱抓放目标（适配收纳盒/餐盘）", "grasp_half_z": 0.048,
    },
    "block_obj": {
        "file": "sculta_box.obj", "scale": 0.50, "rgb": [0.92, 0.42, 0.36],
        "name_zh": "珊瑚红物料块", "category": "graspable", "cat_zh": "可抓物体",
        "role_zh": "中偏严方形物料块（适配 3 格分格托盘）", "grasp_half_z": 0.0175,
    },
    "wrench_obj": {
        "file": "sculta_wrench.obj", "scale": 0.90, "rgb": [0.68, 0.73, 0.80],
        "name_zh": "开口扳手", "category": "graspable", "cat_zh": "可抓物体",
        "role_zh": "工业装配台扁平工具，考验低高度夹爪对位", "grasp_half_z": 0.006,
    },
    "gear_obj": {
        "file": "sculta_spur_gear.obj", "scale": 0.72, "rgb": [0.40, 0.48, 0.58],
        "name_zh": "精密直齿轮", "category": "graspable", "cat_zh": "可抓物体",
        "role_zh": "工业装配台齿形零件，适合分格归类与对位", "grasp_half_z": 0.012,
    },
    "flange_obj": {
        "file": "sculta_flange_plate.obj", "scale": 0.82, "rgb": [0.52, 0.58, 0.66],
        "name_zh": "工业法兰盘", "category": "container", "cat_zh": "容器工装",
        "role_zh": "工业装配台安装底座（带多孔定位特征）", "grasp_half_z": 0.012,
    },
    "pen_holder_obj": {
        "file": "sculta_pen_holder.obj", "scale": 0.82, "rgb": [0.36, 0.48, 0.78],
        "name_zh": "桌面笔筒", "category": "container", "cat_zh": "容器工装",
        "role_zh": "商超/桌面收纳筒，可演示竖直插放动作", "grasp_half_z": 0.040,
    },
    "crate_bin": {
        "file": "sculta_crate_bin.obj", "scale": 1.0, "rgb": [0.86, 0.56, 0.24],
        "name_zh": "琥珀色收纳盒", "category": "container", "cat_zh": "容器工装",
        "role_zh": "商超打包台主力容器（带双侧镂空提手）", "grasp_half_z": 0.037,
    },
    "divided_tray": {
        "file": "sculta_divided_tray.obj", "scale": 1.0, "rgb": [0.30, 0.62, 0.48],
        "name_zh": "三格分拣托盘", "category": "container", "cat_zh": "容器工装",
        "role_zh": "含 2 道隔板的分拣目标工装，考验定位精度", "grasp_half_z": 0.017,
    },
}

PROCEDURAL_CATALOG = [
    {
        "id": "cup_obj", "name_zh": "珊瑚红水杯", "category": "graspable", "cat_zh": "可抓物体",
        "kind": "procedural", "extents_mm": [64.0, 64.0, 80.0], "faces": 96, "watertight": True,
        "role_zh": "宽松难度抓放目标（验证宽任务会掩盖硬件装歪）",
    },
    {
        "id": "peg_obj", "name_zh": "金色精密圆销", "category": "graspable", "cat_zh": "可抓物体",
        "kind": "procedural", "extents_mm": [20.0, 20.0, 78.0], "faces": 64, "watertight": True,
        "role_zh": "高精密插孔目标（半径间隙仅 3 mm，歪 2° 必卡死）",
    },
    {
        "id": "socket_block", "name_zh": "精密圆孔底座", "category": "container", "cat_zh": "容器工装",
        "kind": "procedural", "extents_mm": [84.0, 84.0, 44.0], "faces": 128, "watertight": True,
        "role_zh": "Ø26 mm 内孔测试座（青色圈标出 3 mm 间隙）",
    },
]

# 3 rich themed data-collection scenes (editable props + live goal checks + dual-hand demo path)
THEMED_SCENES = {
    "kitchen_prep": {
        "scene_id": "kitchen_prep",
        "name_zh": "厨房备餐台",
        "desc_zh": "浅橡木台面 + 瓷砖背墙。左手将咖啡杯放到备餐托盘左区，右手将青色水瓶摆到托盘右区。",
        "theme": {
            "table_color": "#d6be9c",
            "mat_color": "#3d5a58",
            "wall_color": "#dde5ec",
            "accent_color": "#2f855a",
            "zone_box": [-0.0, 0.04, 0.24, 0.16],
        },
        "props": [
            {"id": "tray_main", "assetId": "tray_obj", "pos": [0.0, 0.04, 0.0], "rotDeg": 0, "scale": 1.0, "static": True},
            {"id": "mug_1", "assetId": "mug_obj", "pos": [-0.21, -0.02, 0.0], "rotDeg": -25, "scale": 1.0},
            {"id": "bottle_1", "assetId": "bottle_obj", "pos": [0.22, -0.02, 0.0], "rotDeg": 0, "scale": 1.0},
            {"id": "bowl_1", "assetId": "bowl_obj", "pos": [-0.25, 0.13, 0.0], "rotDeg": 0, "scale": 1.0},
            {"id": "pitcher_1", "assetId": "pitcher_obj", "pos": [0.26, 0.13, 0.0], "rotDeg": 135, "scale": 0.92},
        ],
        "tasks": [
            {"id": "t_mug", "propId": "mug_1", "label_zh": "左手将咖啡杯摆入餐盘左区", "target": [-0.055, 0.04, 0.02], "radiusMm": 58},
            {"id": "t_btl", "propId": "bottle_1", "label_zh": "右手将水瓶摆入餐盘右区", "target": [0.055, 0.04, 0.02], "radiusMm": 58},
        ],
        "demo": {
            "duration_s": 7.0,
            # One after the other: the grippers are wider than the 110 mm between the two places on the tray.
            "left_wps": [
                {"t": 0.0, "pos": [-0.21, -0.02, 0.20], "open": 48},
                {"t": 0.9, "pos": [-0.21, -0.02, 0.045], "open": 48},
                {"t": 1.4, "pos": [-0.21, -0.02, 0.045], "open": 18, "grab": "mug_1"},
                {"t": 2.1, "pos": [-0.21, -0.02, 0.16], "open": 18},
                {"t": 3.2, "pos": [-0.055, 0.04, 0.16], "open": 18},
                {"t": 3.9, "pos": [-0.055, 0.04, 0.052], "open": 18},
                {"t": 4.3, "pos": [-0.055, 0.04, 0.052], "open": 48, "release": "mug_1"},
                {"t": 5.2, "pos": [-0.20, -0.04, 0.20], "open": 48},
            ],
            "right_wps": [
                {"t": 0.0, "pos": [0.22, -0.02, 0.20], "open": 46},
                {"t": 1.5, "pos": [0.22, -0.02, 0.05], "open": 46},
                {"t": 2.1, "pos": [0.22, -0.02, 0.05], "open": 14, "grab": "bottle_1"},
                {"t": 3.0, "pos": [0.22, -0.02, 0.17], "open": 14},
                {"t": 5.1, "pos": [0.055, 0.04, 0.17], "open": 14},
                {"t": 5.8, "pos": [0.055, 0.04, 0.055], "open": 14},
                {"t": 6.2, "pos": [0.055, 0.04, 0.055], "open": 46, "release": "bottle_1"},
                {"t": 7.0, "pos": [0.20, -0.04, 0.20], "open": 46},
            ],
        },
    },
    "industrial_bench": {
        "scene_id": "industrial_bench",
        "name_zh": "工业装配台",
        "desc_zh": "防静电蓝灰工位垫 + 金属背板。左手把物料块入 3 格托盘左格，右手把金色圆销插入单边间隙 3 mm 的圆孔。",
        "theme": {
            "table_color": "#4f5b6b",
            "mat_color": "#1e3a5f",
            "wall_color": "#394452",
            "accent_color": "#06b6d4",
            "zone_box": [0.0, 0.02, 0.36, 0.18],
        },
        "props": [
            {"id": "dtray_1", "assetId": "divided_tray", "pos": [-0.09, 0.02, 0.0], "rotDeg": 0, "scale": 1.0, "static": True},
            {"id": "sock_1", "assetId": "socket_block", "pos": [0.11, 0.02, 0.0], "rotDeg": 0, "scale": 1.0, "static": True},
            {"id": "blk_1", "assetId": "block_obj", "pos": [-0.25, -0.02, 0.0], "rotDeg": 0, "scale": 1.0},
            {"id": "peg_1", "assetId": "peg_obj", "pos": [0.25, -0.02, 0.0], "rotDeg": 0, "scale": 1.0},
            {"id": "gear_1", "assetId": "gear_obj", "pos": [-0.26, 0.13, 0.0], "rotDeg": 15, "scale": 1.0},
            {"id": "wrench_1", "assetId": "wrench_obj", "pos": [0.26, 0.12, 0.0], "rotDeg": 32, "scale": 1.0},
            {"id": "flange_1", "assetId": "flange_obj", "pos": [0.01, 0.15, 0.0], "rotDeg": 0, "scale": 0.9, "static": True},
        ],
        "tasks": [
            {"id": "t_blk", "propId": "blk_1", "label_zh": "左手将物料块放入托盘左格", "target": [-0.14, 0.02, 0.02], "radiusMm": 38},
            {"id": "t_peg", "propId": "peg_1", "label_zh": "右手将圆销插入精密圆孔", "target": [0.11, 0.02, 0.02], "radiusMm": 24},
        ],
        "demo": {
            "duration_s": 5.0,
            "left_wps": [
                {"t": 0.0, "pos": [-0.25, -0.02, 0.19], "open": 44},
                {"t": 0.8, "pos": [-0.25, -0.02, 0.032], "open": 44},
                {"t": 1.3, "pos": [-0.25, -0.02, 0.032], "open": 13, "grab": "blk_1"},
                {"t": 2.0, "pos": [-0.25, -0.02, 0.15], "open": 13},
                {"t": 3.0, "pos": [-0.14, 0.02, 0.15], "open": 13},
                {"t": 3.7, "pos": [-0.14, 0.02, 0.038], "open": 13},
                {"t": 4.1, "pos": [-0.14, 0.02, 0.038], "open": 44, "release": "blk_1"},
                {"t": 5.0, "pos": [-0.23, -0.03, 0.19], "open": 44},
            ],
            "right_wps": [
                {"t": 0.0, "pos": [0.25, -0.02, 0.19], "open": 36},
                {"t": 0.85, "pos": [0.25, -0.02, 0.052], "open": 36},
                {"t": 1.35, "pos": [0.25, -0.02, 0.052], "open": 6, "grab": "peg_1"},
                {"t": 2.05, "pos": [0.25, -0.02, 0.165], "open": 6},
                {"t": 3.05, "pos": [0.11, 0.02, 0.165], "open": 6},
                {"t": 3.75, "pos": [0.11, 0.02, 0.068], "open": 6},
                {"t": 4.15, "pos": [0.11, 0.02, 0.068], "open": 36, "release": "peg_1"},
                {"t": 5.0, "pos": [0.23, -0.03, 0.19], "open": 36},
            ],
        },
    },
    "retail_pack": {
        "scene_id": "retail_pack",
        "name_zh": "商超打包台",
        "desc_zh": "暖木打包工位 + 分拣框线。左手扶稳琥珀收纳盒，右手将青色饮料瓶与珊瑚红水杯装盒打包。",
        "theme": {
            "table_color": "#c9a77e",
            "mat_color": "#445163",
            "wall_color": "#e2e6ea",
            "accent_color": "#d97706",
            "zone_box": [-0.08, 0.03, 0.22, 0.16],
        },
        "props": [
            {"id": "bin_1", "assetId": "crate_bin", "pos": [-0.10, 0.03, 0.0], "rotDeg": 0, "scale": 1.0, "static": True},
            {"id": "btl_r", "assetId": "bottle_obj", "pos": [0.20, -0.02, 0.0], "rotDeg": 0, "scale": 1.0},
            {"id": "cup_r", "assetId": "cup_obj", "pos": [0.18, 0.11, 0.0], "rotDeg": 0, "scale": 1.0},
            {"id": "pen_1", "assetId": "pen_holder_obj", "pos": [-0.28, 0.10, 0.0], "rotDeg": 0, "scale": 1.0},
        ],
        "tasks": [
            {"id": "t_pack_btl", "propId": "btl_r", "label_zh": "右手将饮料瓶装入打包盒", "target": [-0.10, 0.03, 0.02], "radiusMm": 68},
            {"id": "t_brace_bin", "propId": "bin_1", "label_zh": "确认打包盒位于工位框内", "target": [-0.10, 0.03, 0.0], "radiusMm": 45},
        ],
        "demo": {
            "duration_s": 5.6,
            # The left hand takes the rim of the box (6 mm wall), then makes room for the right one.
            "left_wps": [
                {"t": 0.0, "pos": [-0.25, 0.01, 0.20], "open": 48},
                {"t": 0.8, "pos": [-0.1695, 0.03, 0.12], "open": 22},
                {"t": 1.3, "pos": [-0.1695, 0.03, 0.066], "open": 22},
                {"t": 1.7, "pos": [-0.1695, 0.03, 0.066], "open": 1},
                {"t": 2.2, "pos": [-0.1695, 0.03, 0.066], "open": 1},
                {"t": 2.5, "pos": [-0.1695, 0.03, 0.066], "open": 22},
                {"t": 3.7, "pos": [-0.25, 0.01, 0.20], "open": 48},
            ],
            "right_wps": [
                {"t": 0.0, "pos": [0.20, -0.02, 0.20], "open": 46},
                {"t": 1.0, "pos": [0.20, -0.02, 0.05], "open": 46},
                {"t": 1.5, "pos": [0.20, -0.02, 0.05], "open": 14, "grab": "btl_r"},
                {"t": 2.3, "pos": [0.20, -0.02, 0.185], "open": 14},
                {"t": 3.8, "pos": [-0.10, 0.03, 0.185], "open": 14},
                {"t": 4.5, "pos": [-0.10, 0.03, 0.072], "open": 14},
                {"t": 4.9, "pos": [-0.10, 0.03, 0.072], "open": 46, "release": "btl_r"},
                {"t": 5.6, "pos": [0.18, -0.03, 0.20], "open": 46},
            ],
        },
    },
}


def _height_map(verts: np.ndarray, faces: np.ndarray, step: float = 0.004) -> dict:
    """Top surface of a container on a regular grid (z-buffer over its triangles), in mm.
    The preview uses it to decide where an object comes to rest."""
    lo, hi = verts[:, :2].min(0), verts[:, :2].max(0)
    nx, ny = (np.ceil((hi - lo) / step).astype(int)).tolist()
    gx, gy = np.meshgrid(lo[0] + (np.arange(nx) + 0.5) * step, lo[1] + (np.arange(ny) + 0.5) * step)
    z = np.zeros((ny, nx))
    for a, b, c in verts[faces]:
        d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(d) < 1e-12:
            continue
        u = ((b[1] - c[1]) * (gx - c[0]) + (c[0] - b[0]) * (gy - c[1])) / d
        v = ((c[1] - a[1]) * (gx - c[0]) + (a[0] - c[0]) * (gy - c[1])) / d
        m = (u >= -1e-9) & (v >= -1e-9) & (u + v <= 1 + 1e-9)
        if m.any():
            z[m] = np.maximum(z[m], (u * a[2] + v * b[2] + (1 - u - v) * c[2])[m])
    return {"kind": "grid", "step": step, "nx": nx, "ny": ny, "x0": round(float(lo[0]), 4), "y0": round(float(lo[1]), 4), "mm": np.round(z * 1000).astype(int).ravel().tolist()}


def _kinematic_specs(scene_objects: dict) -> dict:
    """Numbers the Kinematic Preview needs per asset."""
    out = {}
    for k, s in scene_objects.items():
        x, y, h = s["extents_mm"]
        v = np.asarray(s["vertices"]).reshape(-1, 3)
        spec = {"width_mm": min(x, y), "height_m": round(h / 1000, 4), "footprint_r": round(min(x, y) / 2000, 4)}
        if s["category"] == "container":
            spec["heightmap"] = _height_map(v, np.asarray(s["faces"]).reshape(-1, 3))
        out[k] = spec
    out["cup_obj"] = {"width_mm": 64.0, "height_m": 0.080, "footprint_r": 0.030}
    out["peg_obj"] = {"width_mm": 20.0, "height_m": 0.078, "footprint_r": 0.010}
    out["socket_block"] = {"width_mm": 84.0, "height_m": 0.044, "footprint_r": 0.042,
                           "heightmap": {"kind": "socket", "inner_r": 0.013, "outer_r": 0.042, "floor": 0.004, "top": 0.044}}
    return out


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
            "face_count": n_faces,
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
        # Use 3-decimal compact coords on higher-poly meshes to keep web payload super snappy
        prec = 3 if n_faces > 700 else 4
        scene_objects[key] = {
            "name_zh": spec["name_zh"],
            "category": spec["category"],
            "cat_zh": spec["cat_zh"],
            "role_zh": spec["role_zh"],
            "rgb": spec["rgb"],
            "extents_mm": ext_mm,
            "face_count": n_faces,
            "watertight": bool(om.is_watertight),
            "grasp_half_z": spec["grasp_half_z"],
            "vertices": [round(float(v) * sc, prec) for v in om.vertices.reshape(-1)],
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
        "kinematic_specs": _kinematic_specs(scene_objects),
        "catalog": catalog,
        "scenes": THEMED_SCENES,
    }
    text = "window.UMI_ASSETS_3D = " + json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + ";\n"
    out_js.write_text(text, encoding="utf-8", newline="\n")
    return round(out_js.stat().st_size / 1024.0, 1)


def _write_js(path: Path, name: str, data: dict) -> None:
    path.write_text(f"window.{name} = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8", newline="\n")


def _physics_scenes() -> dict:
    """What stands on the table in each MuJoCo task, from the same constants the simulation uses."""
    tray = [[0, 0, 0.003, 0.062, 0.062, 0.003], [0.059, 0, 0.009, 0.003, 0.062, 0.006], [-0.059, 0, 0.009, 0.003, 0.062, 0.006],
            [0, 0.059, 0.009, 0.062, 0.003, 0.006], [0, -0.059, 0.009, 0.062, 0.003, 0.006]]
    out = {
        "cup_pick_place": {"object": "cup_obj", "target": list(mjcf.CUP_TRAY_XY), "container": {"kind": "boxes", "color": 0x38946F, "boxes": tray}},
        "bottle_to_bin": {"object": "bottle_obj", "target": list(mjcf.BIN_XY), "container": {"kind": "asset", "asset": "crate_bin"}},
        "block_to_tray": {"object": "block_obj", "target": list(mjcf.DTRAY_XY), "container": {"kind": "asset", "asset": "divided_tray"}},
    }
    for task, r in SOCKET_INNER_R_BY_TASK.items():
        out[task] = {"object": "peg_obj", "target": list(mjcf.SOCKET_XY), "container": {"kind": "socket", "inner_r": round(r, 5)}}
    return out


def main() -> int:
    web_dir = ROOT / "web"
    assets_dir = web_dir / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)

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
    for stale_js in ("viewer3d.js", "bimanual3d.js", "gripper_3d.js", "studio3d.js"):
        p = web_dir / stale_js
        if p.exists():
            p.unlink()

    for name in ("calibration_compare.png", "tolerance_ruler.png"):
        src = ROOT / "outputs" / "media" / name
        if src.exists():
            shutil.copy2(src, assets_dir / name)

    # The page needs the batches plus the exact configs they were judged with.
    load = lambda *parts: json.loads(ROOT.joinpath(*parts).read_text(encoding="utf-8"))  # noqa: E731
    batches = [load("outputs", f) for f in OUT_FILES.values()]
    gates = load("configs", "quality_gates.json")
    for b in batches:
        if b["gates_version"] != load_gates().version:
            raise SystemExit(f"{b['batch_id']} was judged with gates {b['gates_version']}, configs are now {load_gates().version}. Run: python -m umi_gripper_lab.pilot_batch")
    _write_js(web_dir / "data.js", "UMI_LAB", {"batches": batches, "gates": gates, "orders": load("configs", "delivery_orders.json"),
                                        "product_metrics": load("configs", "product_metrics.json")["metrics"]})
    _write_js(web_dir / "capture_config.js", "UMI_CAPTURE", load("configs", "capture_designer.json"))
    _write_js(web_dir / "library_data.js", "UMI_LIBRARY", {
        "recording_checks": load("configs", "recording_checks.json"), "task_rules": load("configs", "task_library.json"), "dataset_rules": load("configs", "dataset_rules.json"),
        "sample": {"tasks_csv": (ROOT / "assets" / "tasks" / "sample_tasks.csv").read_text(encoding="utf-8-sig"), "ledger": load("outputs", "sample_ledger.json")}})
    _write_js(web_dir / "physics_data.js", "UMI_PHYSICS", {**load("outputs", "physics_trajectories.json"), "scenes": _physics_scenes()})

    bi_path = ROOT / "outputs" / "bimanual_sessions.json"
    if bi_path.exists():
        bi_data = json.loads(bi_path.read_text(encoding="utf-8"))
        for _, s in bi_data.get("sessions", {}).items():
            s.pop("video_mp4", None)
            s.pop("video_rel", None)
        (web_dir / "bimanual_data.js").write_text(
            "window.UMI_BIMANUAL = " + json.dumps(bi_data, ensure_ascii=False, separators=(",", ":")) + ";\n",
            encoding="utf-8",
            newline="\n",
        )

    kb_3d = _export_assets_3d_js(web_dir / "assets_3d.js")
    total_mb = round(sum(p.stat().st_size for p in web_dir.rglob("*") if p.is_file()) / (1024 * 1024), 2)
    print(f"Built web bundle: assets_3d.js {kb_3d} KB, {len(batches)} batches, web/ total {total_mb} MB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
