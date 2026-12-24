from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from PIL import Image

from .cad_gripper import (
    GRIPPER_GEOM,
    _dimple_xml,
    _optics_decor_xml,
    camera_pos_xyaxes,
)
from .paths import ROOT

PARTS_DIR = ROOT / "assets" / "gripper_parts"
TASK_OBJECTS_DIR = ROOT / "assets" / "task_objects"

# Task physical constants shared across collect & replay
CUP_START_XY = (-0.10, 0.0)
CUP_TRAY_XY = (0.10, 0.0)
CUP_OUTER_R = 0.032      # 64 mm OD
CUP_WALL_T = 0.0045
CUP_HEIGHT = 0.080       # 80 mm tall

PEG_START_XY = (-0.09, 0.0)
SOCKET_XY = (0.09, 0.0)
PEG_R = 0.010            # 20 mm OD
PEG_HEIGHT = 0.078       # 78 mm tall
SOCKET_INNER_R = 0.013   # 26 mm ID (3.0 mm radial clearance!)
SOCKET_HEIGHT = 0.044    # 44 mm deep block

BOTTLE_START_XY = (-0.10, 0.0)
BIN_XY = (0.10, 0.0)
BOTTLE_SCALE = 0.72      # 44.6 mm OD x 97.2 mm tall
BOTTLE_R = 0.0223
BOTTLE_HEIGHT = 0.0972

BLOCK_START_XY = (-0.10, 0.0)
DTRAY_XY = (0.10, 0.0)
BLOCK_SCALE = 0.50       # 35 x 35 x 35 mm cube (fits cleanly inside 3-slot tray cell)
BLOCK_HALF = 0.0175
DTRAY_SLOT_XY = (0.051, 0.0)   # left cell center inside 3-compartment tray (world XY)


def _xml_esc(p: str | Path) -> str:
    return str(Path(p).resolve()).replace("&", "&amp;").replace('"', "&quot;")


def generate_chessboard_png(
    out_path: str | Path,
    cols: int = 8,
    rows: int = 6,
    sq_px: int = 100,
) -> Path:
    """Create a crisp 8x6 square (7x5 inner corners) calibration chessboard texture."""
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    w, h = cols * sq_px, rows * sq_px
    arr = np.full((h, w, 3), 248, dtype=np.uint8)
    for r in range(rows):
        for c in range(cols):
            if (r + c) % 2 == 0:
                arr[r * sq_px : (r + 1) * sq_px, c * sq_px : (c + 1) * sq_px] = (20, 24, 30)
    Image.fromarray(arr).save(str(out))
    return out


def _gripper_assets_xml(parts_dir: Path, robot_mode: bool) -> str:
    names = [
        "part_sensor_pod",
        "part_camera_optics",
        "part_hinge_hub",
        "part_jaw_left",
        "part_jaw_right",
        "part_pad_left",
        "part_pad_right",
    ]
    if not robot_mode:
        names += ["part_strap_left", "part_strap_right"]
    meshes = "\n".join(f'    <mesh name="{n}" file="{_xml_esc(parts_dir / (n + ".obj"))}"/>' for n in names)
    materials = """    <material name="pearl" rgba="0.91 0.94 0.98 1" specular="0.32" shininess="0.42" roughness="0.32"/>
    <material name="cobalt" rgba="0.14 0.46 0.96 1" specular="0.18" shininess="0.28" roughness="0.58"/>
    <material name="slate" rgba="0.20 0.25 0.33 1" specular="0.45" shininess="0.60" roughness="0.35"/>
    <material name="navy" rgba="0.09 0.16 0.32 1" specular="0.08" shininess="0.15" roughness="0.85"/>
    <material name="titanium" rgba="0.68 0.74 0.82 1" specular="0.55" shininess="0.72" roughness="0.28"/>
    <material name="glass_dark" rgba="0.04 0.08 0.14 1" specular="0.9" shininess="0.95" roughness="0.05"/>
    <material name="glass_pupil" rgba="0.08 0.24 0.48 1" specular="0.95" shininess="0.98" roughness="0.04"/>"""
    return f"{materials}\n{meshes}"


def _gripper_body_xml(
    robot_mode: bool,
    init_pos: tuple[float, float, float],
    occlude_cam: bool = False,
    prefix: str = "",
    primary_cam_name: str = "wrist_cam",
) -> str:
    cam_attr = camera_pos_xyaxes(
        np.array(GRIPPER_GEOM.cam_local),
        np.array(GRIPPER_GEOM.cam_lookat_local),
        up=np.array([0.0, 1.0, 0.0]),
    )
    slam_l_attr = camera_pos_xyaxes(
        np.array(GRIPPER_GEOM.slam_left_cam_local),
        np.array(GRIPPER_GEOM.slam_left_lookat_local),
        up=np.array([0.0, 1.0, 0.0]),
    )
    slam_r_attr = camera_pos_xyaxes(
        np.array(GRIPPER_GEOM.slam_right_cam_local),
        np.array(GRIPPER_GEOM.slam_right_lookat_local),
        up=np.array([0.0, 1.0, 0.0]),
    )
    hx, hy, hz = GRIPPER_GEOM.hinge_local
    sx, sy, sz = GRIPPER_GEOM.slam_imu_local
    tx, ty, tz = GRIPPER_GEOM.tcp_local

    # Robot wrist replay replaces under-arm Velcro finger straps with a rear white/titanium flange behind the pivot hinge
    if robot_mode:
        flange_xml = f"""
      <geom name="{prefix}robot_flange_base" type="cylinder" pos="0 {hy:.4f} 0.046" size="0.028 0.011" material="slate" contype="0" conaffinity="0"/>
      <geom name="{prefix}robot_flange_ring" type="cylinder" pos="0 {hy:.4f} 0.064" size="0.022 0.008" material="titanium" contype="0" conaffinity="0"/>
      <geom name="{prefix}robot_arm_link" type="cylinder" pos="0 {hy:.4f} 0.128" size="0.019 0.058" material="pearl" contype="0" conaffinity="0"/>
      <geom name="{prefix}robot_accent_band" type="cylinder" pos="0 {hy:.4f} 0.088" size="0.0205 0.007" material="cobalt" contype="0" conaffinity="0"/>"""
        strap_l_xml = ""
        strap_r_xml = ""
    else:
        flange_xml = ""
        strap_l_xml = f'        <geom name="{prefix}vis_sl" type="mesh" mesh="part_strap_left" material="navy" contype="0" conaffinity="0"/>'
        strap_r_xml = f'        <geom name="{prefix}vis_sr" type="mesh" mesh="part_strap_right" material="navy" contype="0" conaffinity="0"/>'

    ix, iy, iz = init_pos
    dimples_l = _dimple_xml(-1, f"{prefix}sim_")
    dimples_r = _dimple_xml(+1, f"{prefix}sim_")
    optics_xml = _optics_decor_xml(f"{prefix}sim_")
    occlude_xml = ""
    if occlude_cam:
        occlude_xml = f"""
      <geom name="{prefix}cam_occluder_main" type="box" pos="0.012 0.038 -0.056" euler="0.35 -0.10 0.25" size="0.040 0.030 0.004" rgba="0.10 0.12 0.16 1" contype="0" conaffinity="0"/>
      <geom name="{prefix}cam_occluder_side" type="sphere" pos="-0.004 0.046 -0.050" size="0.018" rgba="0.14 0.16 0.20 1" contype="0" conaffinity="0"/>"""

    slam_l_name = f"{prefix}slam_l_cam" if prefix else "slam_left_cam"
    slam_r_name = f"{prefix}slam_r_cam" if prefix else "slam_right_cam"
    return f"""
    <body name="{prefix}mocap_gripper" mocap="true" pos="{ix:.5f} {iy:.5f} {iz:.5f}">
      <site name="{prefix}mocap_ref" size="0.002" rgba="0 0 0 0"/>
    </body>
    <body name="{prefix}gripper_base" pos="{ix:.5f} {iy:.5f} {iz:.5f}">
      <freejoint name="{prefix}gripper_free"/>
      <inertial pos="0 0.01 0.01" mass="0.38" diaginertia="0.0008 0.0008 0.0006"/>
      <geom name="{prefix}vis_pod" type="mesh" mesh="part_sensor_pod" material="pearl" contype="0" conaffinity="0"/>
      <geom name="{prefix}vis_optics" type="mesh" mesh="part_camera_optics" material="slate" contype="0" conaffinity="0"/>
      <geom name="{prefix}vis_hub" type="mesh" mesh="part_hinge_hub" material="slate" contype="0" conaffinity="0"/>
{optics_xml}
{occlude_xml}
{flange_xml}
      <site name="{prefix}slam_site" pos="{sx:.5f} {sy:.5f} {sz:.5f}" size="0.004" rgba="0.10 0.88 0.45 0"/>
      <site name="{prefix}tcp_site" pos="{tx:.5f} {ty:.5f} {tz:.5f}" size="0.004" rgba="0.95 0.24 0.24 0"/>
      <camera name="{primary_cam_name}" {cam_attr} fovy="{GRIPPER_GEOM.cam_fovy_deg:.2f}"/>
      <camera name="{slam_l_name}" {slam_l_attr} fovy="{GRIPPER_GEOM.slam_fovy_deg:.2f}"/>
      <camera name="{slam_r_name}" {slam_r_attr} fovy="{GRIPPER_GEOM.slam_fovy_deg:.2f}"/>

      <body name="{prefix}left_finger" pos="{hx:.5f} {hy:.5f} {hz:.5f}">
        <joint name="{prefix}left_hinge" type="hinge" axis="0 1 0" range="{GRIPPER_GEOM.hinge_angle_min:.4f} {GRIPPER_GEOM.hinge_angle_max:.4f}" damping="0.8" armature="0.005"/>
        <inertial pos="-0.016 0 -0.068" mass="0.045" diaginertia="0.00006 0.00006 0.00002"/>
        <geom name="{prefix}vis_jl" type="mesh" mesh="part_jaw_left" material="pearl" contype="0" conaffinity="0"/>
        <geom name="{prefix}vis_pl" type="mesh" mesh="part_pad_left" material="cobalt" contype="0" conaffinity="0"/>
        <geom name="{prefix}vis_al" type="capsule" fromto="-0.0298 0.0005 -0.028 -0.0288 0.0005 -0.088" size="0.0014" material="cobalt" contype="0" conaffinity="0"/>
{strap_l_xml}
{dimples_l}
        <geom name="{prefix}col_pl" type="box" pos="-0.0048 0.001 -0.114" size="0.0028 0.012 0.021" rgba="0.14 0.46 0.96 0" friction="2.6 0.06 0.012" condim="6" solref="0.004 1"/>
      </body>

      <body name="{prefix}right_finger" pos="{hx:.5f} {hy:.5f} {hz:.5f}">
        <joint name="{prefix}right_hinge" type="hinge" axis="0 -1 0" range="{GRIPPER_GEOM.hinge_angle_min:.4f} {GRIPPER_GEOM.hinge_angle_max:.4f}" damping="0.8" armature="0.005"/>
        <inertial pos="0.016 0 -0.068" mass="0.045" diaginertia="0.00006 0.00006 0.00002"/>
        <geom name="{prefix}vis_jr" type="mesh" mesh="part_jaw_right" material="pearl" contype="0" conaffinity="0"/>
        <geom name="{prefix}vis_pr" type="mesh" mesh="part_pad_right" material="cobalt" contype="0" conaffinity="0"/>
        <geom name="{prefix}vis_ar" type="capsule" fromto="0.0298 0.0005 -0.028 0.0288 0.0005 -0.088" size="0.0014" material="cobalt" contype="0" conaffinity="0"/>
{strap_r_xml}
{dimples_r}
        <geom name="{prefix}col_pr" type="box" pos="0.0048 0.001 -0.114" size="0.0028 0.012 0.021" rgba="0.14 0.46 0.96 0" friction="2.6 0.06 0.012" condim="6" solref="0.004 1"/>
      </body>
    </body>"""


def _hollow_cup_xml(pos_xy: tuple[float, float]) -> str:
    px, py = pos_xy
    n_seg = 12
    r_mid = CUP_OUTER_R - CUP_WALL_T * 0.5
    seg_w = math.pi * r_mid / n_seg * 1.08
    wall_h = CUP_HEIGHT - 0.006
    wall_z = 0.006 + wall_h * 0.5
    geoms = [
        f'      <geom name="cup_base" type="cylinder" pos="0 0 0.003" size="{CUP_OUTER_R:.4f} 0.003" rgba="0.88 0.34 0.28 1" friction="1.4 0.01 0.0005"/>'
    ]
    for i in range(n_seg):
        ang = 2.0 * math.pi * i / n_seg
        cx = r_mid * math.cos(ang)
        cy = r_mid * math.sin(ang)
        geoms.append(
            f'      <geom name="cup_w{i:02d}" type="box" pos="{cx:.5f} {cy:.5f} {wall_z:.5f}" '
            f'euler="0 0 {ang:.5f}" size="{CUP_WALL_T*0.5:.5f} {seg_w:.5f} {wall_h*0.5:.5f}" '
            f'rgba="0.88 0.34 0.28 1" friction="2.4 0.05 0.008" condim="6"/>'
        )
    geoms.append(
        f'      <geom name="cup_rim_vis" type="cylinder" pos="0 0 {CUP_HEIGHT-0.0015:.5f}" size="{CUP_OUTER_R+0.0005:.4f} 0.0015" rgba="0.97 0.94 0.88 1" contype="0" conaffinity="0"/>'
    )
    tx, ty = CUP_TRAY_XY
    tray_xml = f"""
    <body name="target_tray" pos="{tx:.4f} {ty:.4f} 0.0">
      <geom name="tray_floor" type="box" pos="0 0 0.003" size="0.062 0.062 0.003" rgba="0.22 0.58 0.45 1" friction="1.3 0.01 0.0005"/>
      <geom name="tray_xp" type="box" pos="0.059 0 0.009" size="0.003 0.062 0.006" rgba="0.18 0.46 0.36 1"/>
      <geom name="tray_xn" type="box" pos="-0.059 0 0.009" size="0.003 0.062 0.006" rgba="0.18 0.46 0.36 1"/>
      <geom name="tray_yp" type="box" pos="0 0.059 0.009" size="0.062 0.003 0.006" rgba="0.18 0.46 0.36 1"/>
      <geom name="tray_yn" type="box" pos="0 -0.059 0.009" size="0.062 0.003 0.006" rgba="0.18 0.46 0.36 1"/>
    </body>"""
    return f"""
    <body name="cup_obj" pos="{px:.4f} {py:.4f} 0.0005">
      <freejoint name="cup_free"/>
      <inertial pos="0 0 0.036" mass="0.12" diaginertia="0.00018 0.00018 0.00010"/>
{chr(10).join(geoms)}
    </body>
{tray_xml}"""


def _peg_in_hole_xml(pos_xy: tuple[float, float], inner_r: float = SOCKET_INNER_R) -> str:
    px, py = pos_xy
    sx, sy = SOCKET_XY
    n_seg = 16
    wall_t = 0.032
    r_mid = inner_r + wall_t * 0.5
    seg_w = math.pi * inner_r / n_seg * 1.15
    geoms = [
        f'      <geom name="sock_floor" type="box" pos="0 0 0.002" size="0.045 0.045 0.002" rgba="0.18 0.22 0.28 1"/>'
    ]
    for i in range(n_seg):
        ang = 2.0 * math.pi * i / n_seg
        cx = r_mid * math.cos(ang)
        cy = r_mid * math.sin(ang)
        geoms.append(
            f'      <geom name="sock_w{i:02d}" type="box" pos="{cx:.5f} {cy:.5f} {SOCKET_HEIGHT*0.5:.5f}" '
            f'euler="0 0 {ang:.5f}" size="{wall_t*0.5:.5f} {seg_w:.5f} {SOCKET_HEIGHT*0.5:.5f}" '
            f'rgba="0.22 0.27 0.34 1" friction="0.7 0.008 0.0003"/>'
        )
    ring_geoms = []
    for i in range(16):
        ang = 2.0 * math.pi * i / 16
        rx = (inner_r + 0.002) * math.cos(ang)
        ry = (inner_r + 0.002) * math.sin(ang)
        ring_geoms.append(
            f'      <geom type="box" pos="{rx:.5f} {ry:.5f} {SOCKET_HEIGHT+0.0006:.5f}" '
            f'euler="0 0 {ang:.5f}" size="0.0018 0.0032 0.0006" rgba="0.14 0.78 0.88 1" contype="0" conaffinity="0"/>'
        )
    return f"""
    <body name="peg_obj" pos="{px:.4f} {py:.4f} 0.0005">
      <freejoint name="peg_free"/>
      <inertial pos="0 0 {PEG_HEIGHT*0.5:.4f}" mass="0.06" diaginertia="0.00004 0.00004 0.000008"/>
      <geom name="peg_geom" type="cylinder" pos="0 0 {PEG_HEIGHT*0.5:.4f}" size="{PEG_R:.4f} {PEG_HEIGHT*0.5:.4f}" rgba="0.95 0.62 0.14 1" friction="2.6 0.06 0.012" condim="6"/>
      <geom name="peg_cap_vis" type="cylinder" pos="0 0 {PEG_HEIGHT-0.003:.4f}" size="{PEG_R+0.0003:.4f} 0.003" rgba="0.99 0.88 0.48 1" contype="0" conaffinity="0"/>
    </body>
    <body name="socket_block" pos="{sx:.4f} {sy:.4f} 0.0">
{chr(10).join(geoms)}
{chr(10).join(ring_geoms)}
    </body>"""


def _bottle_to_bin_xml(pos_xy: tuple[float, float]) -> str:
    px, py = pos_xy
    bx, by = BIN_XY
    return f"""
    <body name="bottle_obj" pos="{px:.4f} {py:.4f} 0.0005">
      <freejoint name="bottle_free"/>
      <inertial pos="0 0 {BOTTLE_HEIGHT*0.48:.4f}" mass="0.11" diaginertia="0.00014 0.00014 0.00004"/>
      <geom name="bottle_vis" type="mesh" mesh="obj_bottle" rgba="0.16 0.68 0.72 1" contype="0" conaffinity="0"/>
      <geom name="bottle_col" type="cylinder" pos="0 0 {BOTTLE_HEIGHT*0.44:.4f}" size="{BOTTLE_R*0.86:.4f} {BOTTLE_HEIGHT*0.44:.4f}" rgba="0.16 0.68 0.72 0" friction="2.4 0.05 0.010" condim="6"/>
    </body>
    <body name="crate_bin" pos="{bx:.4f} {by:.4f} 0.0">
      <geom name="bin_vis" type="mesh" mesh="obj_crate" rgba="0.86 0.56 0.24 1" contype="0" conaffinity="0"/>
      <geom name="bin_floor" type="box" pos="0 0 0.004" size="0.072 0.052 0.004" rgba="0.86 0.56 0.24 0" friction="1.4 0.01 0.0005"/>
      <geom name="bin_xp" type="box" pos="0.068 0 0.037" size="0.004 0.052 0.037" rgba="0.86 0.56 0.24 0"/>
      <geom name="bin_xn" type="box" pos="-0.068 0 0.037" size="0.004 0.052 0.037" rgba="0.86 0.56 0.24 0"/>
      <geom name="bin_yp" type="box" pos="0 0.048 0.037" size="0.072 0.004 0.037" rgba="0.86 0.56 0.24 0"/>
      <geom name="bin_yn" type="box" pos="0 -0.048 0.037" size="0.072 0.004 0.037" rgba="0.86 0.56 0.24 0"/>
    </body>"""


def _block_to_tray_xml(pos_xy: tuple[float, float]) -> str:
    px, py = pos_xy
    tx, ty = DTRAY_XY
    return f"""
    <body name="block_obj" pos="{px:.4f} {py:.4f} 0.0005">
      <freejoint name="block_free"/>
      <inertial pos="0 0 {BLOCK_HALF:.4f}" mass="0.08" diaginertia="0.00005 0.00005 0.00005"/>
      <geom name="block_vis" type="mesh" mesh="obj_block" rgba="0.92 0.42 0.36 1" contype="0" conaffinity="0"/>
      <geom name="block_col" type="box" pos="0 0 {BLOCK_HALF:.4f}" size="{BLOCK_HALF:.4f} {BLOCK_HALF:.4f} {BLOCK_HALF:.4f}" rgba="0.92 0.42 0.36 0" friction="2.5 0.06 0.012" condim="6"/>
    </body>
    <body name="divided_tray" pos="{tx:.4f} {ty:.4f} 0.0">
      <geom name="dtray_vis" type="mesh" mesh="obj_dtray" rgba="0.30 0.62 0.48 1" contype="0" conaffinity="0"/>
      <geom name="dtray_floor" type="box" pos="0 0 0.003" size="0.078 0.054 0.003" rgba="0.30 0.62 0.48 0" friction="1.4 0.01 0.0005"/>
      <geom name="dtray_xp" type="box" pos="0.074 0 0.017" size="0.004 0.054 0.017" rgba="0.30 0.62 0.48 0"/>
      <geom name="dtray_xn" type="box" pos="-0.074 0 0.017" size="0.004 0.054 0.017" rgba="0.30 0.62 0.48 0"/>
      <geom name="dtray_yp" type="box" pos="0 0.050 0.017" size="0.078 0.004 0.017" rgba="0.30 0.62 0.48 0"/>
      <geom name="dtray_yn" type="box" pos="0 -0.050 0.017" size="0.078 0.004 0.017" rgba="0.30 0.62 0.48 0"/>
      <geom name="dtray_div_l" type="box" pos="-0.0245 0 0.017" size="0.0025 0.050 0.017" rgba="0.30 0.62 0.48 0"/>
      <geom name="dtray_div_r" type="box" pos="0.0245 0 0.017" size="0.0025 0.050 0.017" rgba="0.30 0.62 0.48 0"/>
    </body>"""


def build_calibration_scene_xml(
    chessboard_png: str | Path,
    parts_dir: str | Path = PARTS_DIR,
    init_pos: tuple[float, float, float] = (0.0, 0.10, 0.28),
) -> str:
    """Build MuJoCo scene with a flat 8x6 (7x5 inner corners, 20mm sq) chessboard."""
    pdir = Path(parts_dir)
    board_mesh_xml = _xml_esc(chessboard_png)
    ext_cam = camera_pos_xyaxes(np.array([0.28, 0.36, 0.28]), np.array([0.0, 0.02, 0.14]), up=np.array([0.0, 0.0, 1.0]))
    return f"""<mujoco model="umi_calibration">
  <compiler angle="radian"/>
  <option timestep="0.002" gravity="0 0 -9.81" integrator="implicitfast"/>
  <visual>
    <global offwidth="640" offheight="480"/>
    <headlight ambient="0.46 0.46 0.48" diffuse="0.52 0.52 0.54" specular="0.10 0.10 0.10"/>
  </visual>
  <asset>
    <texture name="sky" type="skybox" builtin="gradient" rgb1="0.80 0.86 0.93" rgb2="0.62 0.70 0.80" width="64" height="64"/>
    <texture name="table_grid" type="2d" builtin="checker" rgb1="0.72 0.77 0.84" rgb2="0.66 0.71 0.78" width="128" height="128"/>
    <material name="table_mat" texture="table_grid" texrepeat="12 12" roughness="0.90"/>
    <texture name="cb_tex" type="2d" file="{board_mesh_xml}"/>
    <material name="cb_mat" texture="cb_tex" specular="0.04" shininess="0.05" roughness="0.95"/>
{_gripper_assets_xml(pdir, robot_mode=False)}
  </asset>
  <worldbody>
    <light pos="0.3 0.2 1.2" dir="-0.2 -0.1 -1.0" diffuse="0.55 0.55 0.56" castshadow="false"/>
    <light pos="-0.3 -0.2 1.0" dir="0.2 0.2 -1.0" diffuse="0.35 0.35 0.36" castshadow="false"/>
    <geom name="table" type="plane" size="2 2 0.01" material="table_mat"/>
    <body name="chessboard" pos="0 0 0.0008">
      <geom name="cb_border" type="box" size="0.092 0.072 0.0005" pos="0 0 -0.0003" rgba="0.97 0.97 0.98 1" contype="0" conaffinity="0"/>
      <geom name="cb_face" type="box" size="0.080 0.060 0.0004" pos="0 0 0.0002" material="cb_mat" contype="0" conaffinity="0"/>
    </body>
    <camera name="ext_cam" {ext_cam} fovy="44"/>
{_gripper_body_xml(robot_mode=False, init_pos=init_pos)}
  </worldbody>
  <equality>
    <weld body1="mocap_gripper" body2="gripper_base" solref="0.004 1"/>
  </equality>
  <actuator>
    <position name="act_left" joint="left_hinge" kp="28" forcerange="-12 12"/>
    <position name="act_right" joint="right_hinge" kp="28" forcerange="-12 12"/>
  </actuator>
</mujoco>
"""


def build_bimanual_scene_xml(
    scenario_name: str,
    parts_dir: str | Path = PARTS_DIR,
) -> str:
    """Build a dual-gripper (left + right UMI-F3) bimanual scene with 6 onboard cameras + POV."""
    pdir = Path(parts_dir)
    if scenario_name == "bimanual_bottle_pack":
        # Left hand holds/steers amber crate bin at center-left; right hand picks cyan bottle and packs it in
        extra_assets = (
            f'    <mesh name="obj_bottle" file="{_xml_esc(TASK_OBJECTS_DIR / "sculta_bottle_cap.obj")}" scale="{BOTTLE_SCALE} {BOTTLE_SCALE} {BOTTLE_SCALE}"/>\n'
            f'    <mesh name="obj_crate" file="{_xml_esc(TASK_OBJECTS_DIR / "sculta_crate_bin.obj")}"/>'
        )
        task_xml = f"""
    <body name="crate_bin" pos="-0.18 0.01 0.0005">
      <geom name="bin_vis" type="mesh" mesh="obj_crate" rgba="0.86 0.56 0.24 1" contype="0" conaffinity="0"/>
      <geom name="bin_floor" type="box" pos="0 0 0.004" size="0.072 0.052 0.004" rgba="0.86 0.56 0.24 0" friction="1.4 0.01 0.0005"/>
      <geom name="bin_xp" type="box" pos="0.068 0 0.037" size="0.004 0.052 0.037" rgba="0.86 0.56 0.24 0"/>
      <geom name="bin_xn" type="box" pos="-0.068 0 0.037" size="0.004 0.052 0.037" rgba="0.86 0.56 0.24 0"/>
      <geom name="bin_yp" type="box" pos="0 0.048 0.037" size="0.072 0.004 0.037" rgba="0.86 0.56 0.24 0"/>
      <geom name="bin_yn" type="box" pos="0 -0.048 0.037" size="0.072 0.004 0.037" rgba="0.86 0.56 0.24 0"/>
    </body>
    <body name="bottle_obj" pos="0.18 -0.01 0.0005">
      <freejoint name="bottle_free"/>
      <inertial pos="0 0 {BOTTLE_HEIGHT*0.48:.4f}" mass="0.11" diaginertia="0.00014 0.00014 0.00004"/>
      <geom name="bottle_vis" type="mesh" mesh="obj_bottle" rgba="0.16 0.68 0.72 1" contype="0" conaffinity="0"/>
      <geom name="bottle_col" type="cylinder" pos="0 0 {BOTTLE_HEIGHT*0.44:.4f}" size="{BOTTLE_R*0.86:.4f} {BOTTLE_HEIGHT*0.44:.4f}" rgba="0.16 0.68 0.72 0" friction="2.4 0.05 0.010" condim="6"/>
    </body>"""
        left_init = (-0.18, 0.01, 0.26)
        right_init = (0.18, -0.01, 0.26)
    elif scenario_name == "bimanual_dual_sort":
        # Left hand picks coral block -> green 3-cell tray left slot; Right hand picks amber peg -> cyan socket
        extra_assets = (
            f'    <mesh name="obj_block" file="{_xml_esc(TASK_OBJECTS_DIR / "sculta_box.obj")}" scale="{BLOCK_SCALE} {BLOCK_SCALE} {BLOCK_SCALE}"/>\n'
            f'    <mesh name="obj_dtray" file="{_xml_esc(TASK_OBJECTS_DIR / "sculta_divided_tray.obj")}"/>'
        )
        n_seg = 16
        wall_t = 0.032
        r_mid = SOCKET_INNER_R + wall_t * 0.5
        seg_w = math.pi * SOCKET_INNER_R / n_seg * 1.15
        sock_geoms = ['      <geom name="sock_floor" type="box" pos="0 0 0.002" size="0.045 0.045 0.002" rgba="0.18 0.22 0.28 1"/>']
        for i in range(n_seg):
            ang = 2.0 * math.pi * i / n_seg
            sock_geoms.append(
                f'      <geom name="sock_w{i:02d}" type="box" pos="{r_mid*math.cos(ang):.5f} {r_mid*math.sin(ang):.5f} {SOCKET_HEIGHT*0.5:.5f}" '
                f'euler="0 0 {ang:.5f}" size="{wall_t*0.5:.5f} {seg_w:.5f} {SOCKET_HEIGHT*0.5:.5f}" '
                f'rgba="0.22 0.27 0.34 1" friction="0.7 0.008 0.0003"/>'
            )
            rx = (SOCKET_INNER_R + 0.002) * math.cos(ang)
            ry = (SOCKET_INNER_R + 0.002) * math.sin(ang)
            sock_geoms.append(
                f'      <geom type="box" pos="{rx:.5f} {ry:.5f} {SOCKET_HEIGHT+0.0006:.5f}" '
                f'euler="0 0 {ang:.5f}" size="0.0018 0.0032 0.0006" rgba="0.14 0.78 0.88 1" contype="0" conaffinity="0"/>'
            )
        task_xml = f"""
    <body name="block_obj" pos="-0.25 0.0 0.0005">
      <freejoint name="block_free"/>
      <inertial pos="0 0 {BLOCK_HALF:.4f}" mass="0.08" diaginertia="0.00005 0.00005 0.00005"/>
      <geom name="block_vis" type="mesh" mesh="obj_block" rgba="0.92 0.42 0.36 1" contype="0" conaffinity="0"/>
      <geom name="block_col" type="box" pos="0 0 {BLOCK_HALF:.4f}" size="{BLOCK_HALF:.4f} {BLOCK_HALF:.4f} {BLOCK_HALF:.4f}" rgba="0.92 0.42 0.36 0" friction="2.5 0.06 0.012" condim="6"/>
    </body>
    <body name="divided_tray" pos="-0.09 0.0 0.0">
      <geom name="dtray_vis" type="mesh" mesh="obj_dtray" rgba="0.30 0.62 0.48 1" contype="0" conaffinity="0"/>
      <geom name="dtray_floor" type="box" pos="0 0 0.003" size="0.078 0.054 0.003" rgba="0.30 0.62 0.48 0" friction="1.4 0.01 0.0005"/>
      <geom name="dtray_xp" type="box" pos="0.074 0 0.017" size="0.004 0.054 0.017" rgba="0.30 0.62 0.48 0"/>
      <geom name="dtray_xn" type="box" pos="-0.074 0 0.017" size="0.004 0.054 0.017" rgba="0.30 0.62 0.48 0"/>
      <geom name="dtray_yp" type="box" pos="0 0.050 0.017" size="0.078 0.004 0.017" rgba="0.30 0.62 0.48 0"/>
      <geom name="dtray_yn" type="box" pos="0 -0.050 0.017" size="0.078 0.004 0.017" rgba="0.30 0.62 0.48 0"/>
      <geom name="dtray_div_l" type="box" pos="-0.0245 0 0.017" size="0.0025 0.050 0.017" rgba="0.30 0.62 0.48 0"/>
      <geom name="dtray_div_r" type="box" pos="0.0245 0 0.017" size="0.0025 0.050 0.017" rgba="0.30 0.62 0.48 0"/>
    </body>
    <body name="peg_obj" pos="0.25 0.0 0.0005">
      <freejoint name="peg_free"/>
      <inertial pos="0 0 {PEG_HEIGHT*0.5:.4f}" mass="0.06" diaginertia="0.00004 0.00004 0.000008"/>
      <geom name="peg_geom" type="cylinder" pos="0 0 {PEG_HEIGHT*0.5:.4f}" size="{PEG_R:.4f} {PEG_HEIGHT*0.5:.4f}" rgba="0.95 0.62 0.14 1" friction="2.6 0.06 0.012" condim="6"/>
      <geom name="peg_cap_vis" type="cylinder" pos="0 0 {PEG_HEIGHT-0.003:.4f}" size="{PEG_R+0.0003:.4f} 0.003" rgba="0.99 0.88 0.48 1" contype="0" conaffinity="0"/>
    </body>
    <body name="socket_block" pos="0.11 0.0 0.0">
{chr(10).join(sock_geoms)}
    </body>"""
        left_init = (-0.25, 0.0, 0.25)
        right_init = (0.25, 0.0, 0.25)
    else:
        raise ValueError(f"Unknown bimanual scenario: {scenario_name}")

    operator_pov = camera_pos_xyaxes(np.array([0.0, -0.46, 0.42]), np.array([0.0, 0.04, 0.04]), up=np.array([0.0, 0.0, 1.0]))
    studio_cam = camera_pos_xyaxes(np.array([0.0, 0.62, 0.34]), np.array([0.0, 0.0, 0.07]), up=np.array([0.0, 0.0, 1.0]))
    return f"""<mujoco model="umi_bimanual_{scenario_name}">
  <compiler angle="radian"/>
  <option timestep="0.002" gravity="0 0 -9.81" integrator="implicitfast" cone="elliptic" impratio="10"/>
  <visual>
    <global offwidth="640" offheight="480"/>
    <headlight ambient="0.38 0.40 0.44" diffuse="0.46 0.47 0.50" specular="0.18 0.20 0.22"/>
  </visual>
  <asset>
    <texture name="sky" type="skybox" builtin="gradient" rgb1="0.44 0.53 0.66" rgb2="0.26 0.33 0.45" width="64" height="64"/>
    <texture name="table_grid" type="2d" builtin="checker" rgb1="0.54 0.60 0.69" rgb2="0.48 0.54 0.63" width="128" height="128"/>
    <material name="table_mat" texture="table_grid" texrepeat="12 12" roughness="0.88"/>
{_gripper_assets_xml(pdir, robot_mode=False)}
{extra_assets}
  </asset>
  <worldbody>
    <light pos="0.6 0.7 1.3" dir="-0.4 -0.5 -1.0" diffuse="0.55 0.56 0.58"/>
    <light pos="-0.6 -0.4 1.0" dir="0.4 0.4 -0.8" diffuse="0.30 0.32 0.36"/>
    <geom name="table" type="plane" size="2 2 0.01" material="table_mat" friction="1.2 0.01 0.0005"/>
    <camera name="operator_pov" {operator_pov} fovy="52"/>
    <camera name="studio_cam" {studio_cam} fovy="44"/>
{_gripper_body_xml(robot_mode=False, init_pos=left_init, prefix="L_", primary_cam_name="L_rgb_cam")}
{_gripper_body_xml(robot_mode=False, init_pos=right_init, prefix="R_", primary_cam_name="R_rgb_cam")}
{task_xml}
  </worldbody>
  <equality>
    <weld body1="L_mocap_gripper" body2="L_gripper_base" solref="0.003 1" solimp="0.95 0.99 0.001"/>
    <weld body1="R_mocap_gripper" body2="R_gripper_base" solref="0.003 1" solimp="0.95 0.99 0.001"/>
  </equality>
  <actuator>
    <position name="L_act_left" joint="L_left_hinge" kp="28" forcerange="-12 12"/>
    <position name="L_act_right" joint="L_right_hinge" kp="28" forcerange="-12 12"/>
    <position name="R_act_left" joint="R_left_hinge" kp="28" forcerange="-12 12"/>
    <position name="R_act_right" joint="R_right_hinge" kp="28" forcerange="-12 12"/>
  </actuator>
</mujoco>
"""


def build_task_scene_xml(
    task_name: str,
    robot_mode: bool = False,
    parts_dir: str | Path = PARTS_DIR,
    init_pos: tuple[float, float, float] = (0.0, 0.0, 0.24),
    occlude_cam: bool = False,
    socket_inner_r: float = SOCKET_INNER_R,
) -> str:
    """Build MuJoCo manipulation scene for cup, peg, bottle_to_bin, or block_to_tray."""
    pdir = Path(parts_dir)
    extra_assets = ""
    if task_name == "cup_pick_place":
        task_xml = _hollow_cup_xml(CUP_START_XY)
        ext_cam = camera_pos_xyaxes(np.array([0.0, 0.44, 0.25]), np.array([0.0, 0.0, 0.08]), up=np.array([0.0, 0.0, 1.0]))
    elif task_name == "peg_in_hole":
        task_xml = _peg_in_hole_xml(PEG_START_XY, inner_r=socket_inner_r)
        ext_cam = camera_pos_xyaxes(np.array([0.0, 0.39, 0.21]), np.array([0.0, 0.0, 0.06]), up=np.array([0.0, 0.0, 1.0]))
    elif task_name == "bottle_to_bin":
        extra_assets = (
            f'    <mesh name="obj_bottle" file="{_xml_esc(TASK_OBJECTS_DIR / "sculta_bottle_cap.obj")}" scale="{BOTTLE_SCALE} {BOTTLE_SCALE} {BOTTLE_SCALE}"/>\n'
            f'    <mesh name="obj_crate" file="{_xml_esc(TASK_OBJECTS_DIR / "sculta_crate_bin.obj")}"/>'
        )
        task_xml = _bottle_to_bin_xml(BOTTLE_START_XY)
        ext_cam = camera_pos_xyaxes(np.array([0.0, 0.46, 0.26]), np.array([0.0, 0.0, 0.08]), up=np.array([0.0, 0.0, 1.0]))
    elif task_name == "block_to_tray":
        extra_assets = (
            f'    <mesh name="obj_block" file="{_xml_esc(TASK_OBJECTS_DIR / "sculta_box.obj")}" scale="{BLOCK_SCALE} {BLOCK_SCALE} {BLOCK_SCALE}"/>\n'
            f'    <mesh name="obj_dtray" file="{_xml_esc(TASK_OBJECTS_DIR / "sculta_divided_tray.obj")}"/>'
        )
        task_xml = _block_to_tray_xml(BLOCK_START_XY)
        ext_cam = camera_pos_xyaxes(np.array([0.0, 0.44, 0.25]), np.array([0.0, 0.0, 0.06]), up=np.array([0.0, 0.0, 1.0]))
    else:
        raise ValueError(f"Unknown task: {task_name}")

    return f"""<mujoco model="umi_task_{task_name}">
  <compiler angle="radian"/>
  <option timestep="0.002" gravity="0 0 -9.81" integrator="implicitfast" cone="elliptic" impratio="10"/>
  <visual>
    <global offwidth="640" offheight="480"/>
    <headlight ambient="0.38 0.40 0.44" diffuse="0.44 0.45 0.48" specular="0.16 0.18 0.20"/>
  </visual>
  <asset>
    <texture name="sky" type="skybox" builtin="gradient" rgb1="0.44 0.53 0.66" rgb2="0.26 0.33 0.45" width="64" height="64"/>
    <texture name="table_grid" type="2d" builtin="checker" rgb1="0.54 0.60 0.69" rgb2="0.48 0.54 0.63" width="128" height="128"/>
    <material name="table_mat" texture="table_grid" texrepeat="12 12" roughness="0.88"/>
{_gripper_assets_xml(pdir, robot_mode=robot_mode)}
{extra_assets}
  </asset>
  <worldbody>
    <light pos="0.5 0.6 1.2" dir="-0.4 -0.5 -1.0" diffuse="0.55 0.55 0.57"/>
    <light pos="-0.5 -0.4 0.9" dir="0.4 0.4 -0.8" diffuse="0.26 0.28 0.32"/>
    <geom name="table" type="plane" size="2 2 0.01" material="table_mat" friction="1.2 0.01 0.0005"/>
    <camera name="ext_cam" {ext_cam} fovy="44"/>
{_gripper_body_xml(robot_mode=robot_mode, init_pos=init_pos, occlude_cam=occlude_cam)}
{task_xml}
  </worldbody>
  <equality>
    <weld body1="mocap_gripper" body2="gripper_base" solref="0.003 1" solimp="0.95 0.99 0.001"/>
  </equality>
  <actuator>
    <position name="act_left" joint="left_hinge" kp="28" forcerange="-12 12"/>
    <position name="act_right" joint="right_hinge" kp="28" forcerange="-12 12"/>
  </actuator>
</mujoco>
"""


def build_bimanual_scene_xml(
    scenario_name: str,
    parts_dir: str | Path = PARTS_DIR,
) -> str:
    """Build a dual-gripper (left + right UMI-F3) bimanual scene with 6 onboard cameras + POV."""
    pdir = Path(parts_dir)
    if scenario_name == "bimanual_bottle_pack":
        # Left hand holds/steers amber crate bin at center-left; right hand picks cyan bottle and packs it in
        extra_assets = (
            f'    <mesh name="obj_bottle" file="{_xml_esc(TASK_OBJECTS_DIR / "sculta_bottle_cap.obj")}" scale="{BOTTLE_SCALE} {BOTTLE_SCALE} {BOTTLE_SCALE}"/>\n'
            f'    <mesh name="obj_crate" file="{_xml_esc(TASK_OBJECTS_DIR / "sculta_crate_bin.obj")}"/>'
        )
        task_xml = f"""
    <body name="crate_bin" pos="-0.18 0.01 0.0005">
      <geom name="bin_vis" type="mesh" mesh="obj_crate" rgba="0.86 0.56 0.24 1" contype="0" conaffinity="0"/>
      <geom name="bin_floor" type="box" pos="0 0 0.004" size="0.072 0.052 0.004" rgba="0.86 0.56 0.24 0" friction="1.4 0.01 0.0005"/>
      <geom name="bin_xp" type="box" pos="0.068 0 0.037" size="0.004 0.052 0.037" rgba="0.86 0.56 0.24 0"/>
      <geom name="bin_xn" type="box" pos="-0.068 0 0.037" size="0.004 0.052 0.037" rgba="0.86 0.56 0.24 0"/>
      <geom name="bin_yp" type="box" pos="0 0.048 0.037" size="0.072 0.004 0.037" rgba="0.86 0.56 0.24 0"/>
      <geom name="bin_yn" type="box" pos="0 -0.048 0.037" size="0.072 0.004 0.037" rgba="0.86 0.56 0.24 0"/>
    </body>
    <body name="bottle_obj" pos="0.18 -0.01 0.0005">
      <freejoint name="bottle_free"/>
      <inertial pos="0 0 {BOTTLE_HEIGHT*0.48:.4f}" mass="0.11" diaginertia="0.00014 0.00014 0.00004"/>
      <geom name="bottle_vis" type="mesh" mesh="obj_bottle" rgba="0.16 0.68 0.72 1" contype="0" conaffinity="0"/>
      <geom name="bottle_col" type="cylinder" pos="0 0 {BOTTLE_HEIGHT*0.44:.4f}" size="{BOTTLE_R*0.86:.4f} {BOTTLE_HEIGHT*0.44:.4f}" rgba="0.16 0.68 0.72 0" friction="2.4 0.05 0.010" condim="6"/>
    </body>"""
        left_init = (-0.18, 0.01, 0.26)
        right_init = (0.18, -0.01, 0.26)
    elif scenario_name == "bimanual_dual_sort":
        # Left hand picks coral block -> green 3-cell tray left slot; Right hand picks amber peg -> cyan socket
        extra_assets = (
            f'    <mesh name="obj_block" file="{_xml_esc(TASK_OBJECTS_DIR / "sculta_box.obj")}" scale="{BLOCK_SCALE} {BLOCK_SCALE} {BLOCK_SCALE}"/>\n'
            f'    <mesh name="obj_dtray" file="{_xml_esc(TASK_OBJECTS_DIR / "sculta_divided_tray.obj")}"/>'
        )
        n_seg = 16
        wall_t = 0.032
        r_mid = SOCKET_INNER_R + wall_t * 0.5
        seg_w = math.pi * SOCKET_INNER_R / n_seg * 1.15
        sock_geoms = ['      <geom name="sock_floor" type="box" pos="0 0 0.002" size="0.045 0.045 0.002" rgba="0.18 0.22 0.28 1"/>']
        for i in range(n_seg):
            ang = 2.0 * math.pi * i / n_seg
            sock_geoms.append(
                f'      <geom name="sock_w{i:02d}" type="box" pos="{r_mid*math.cos(ang):.5f} {r_mid*math.sin(ang):.5f} {SOCKET_HEIGHT*0.5:.5f}" '
                f'euler="0 0 {ang:.5f}" size="{wall_t*0.5:.5f} {seg_w:.5f} {SOCKET_HEIGHT*0.5:.5f}" '
                f'rgba="0.22 0.27 0.34 1" friction="0.7 0.008 0.0003"/>'
            )
            rx = (SOCKET_INNER_R + 0.002) * math.cos(ang)
            ry = (SOCKET_INNER_R + 0.002) * math.sin(ang)
            sock_geoms.append(
                f'      <geom type="box" pos="{rx:.5f} {ry:.5f} {SOCKET_HEIGHT+0.0006:.5f}" '
                f'euler="0 0 {ang:.5f}" size="0.0018 0.0032 0.0006" rgba="0.14 0.78 0.88 1" contype="0" conaffinity="0"/>'
            )
        task_xml = f"""
    <body name="block_obj" pos="-0.25 0.0 0.0005">
      <freejoint name="block_free"/>
      <inertial pos="0 0 {BLOCK_HALF:.4f}" mass="0.08" diaginertia="0.00005 0.00005 0.00005"/>
      <geom name="block_vis" type="mesh" mesh="obj_block" rgba="0.92 0.42 0.36 1" contype="0" conaffinity="0"/>
      <geom name="block_col" type="box" pos="0 0 {BLOCK_HALF:.4f}" size="{BLOCK_HALF:.4f} {BLOCK_HALF:.4f} {BLOCK_HALF:.4f}" rgba="0.92 0.42 0.36 0" friction="2.5 0.06 0.012" condim="6"/>
    </body>
    <body name="divided_tray" pos="-0.09 0.0 0.0">
      <geom name="dtray_vis" type="mesh" mesh="obj_dtray" rgba="0.30 0.62 0.48 1" contype="0" conaffinity="0"/>
      <geom name="dtray_floor" type="box" pos="0 0 0.003" size="0.078 0.054 0.003" rgba="0.30 0.62 0.48 0" friction="1.4 0.01 0.0005"/>
      <geom name="dtray_xp" type="box" pos="0.074 0 0.017" size="0.004 0.054 0.017" rgba="0.30 0.62 0.48 0"/>
      <geom name="dtray_xn" type="box" pos="-0.074 0 0.017" size="0.004 0.054 0.017" rgba="0.30 0.62 0.48 0"/>
      <geom name="dtray_yp" type="box" pos="0 0.050 0.017" size="0.078 0.004 0.017" rgba="0.30 0.62 0.48 0"/>
      <geom name="dtray_yn" type="box" pos="0 -0.050 0.017" size="0.078 0.004 0.017" rgba="0.30 0.62 0.48 0"/>
      <geom name="dtray_div_l" type="box" pos="-0.0245 0 0.017" size="0.0025 0.050 0.017" rgba="0.30 0.62 0.48 0"/>
      <geom name="dtray_div_r" type="box" pos="0.0245 0 0.017" size="0.0025 0.050 0.017" rgba="0.30 0.62 0.48 0"/>
    </body>
    <body name="peg_obj" pos="0.25 0.0 0.0005">
      <freejoint name="peg_free"/>
      <inertial pos="0 0 {PEG_HEIGHT*0.5:.4f}" mass="0.06" diaginertia="0.00004 0.00004 0.000008"/>
      <geom name="peg_geom" type="cylinder" pos="0 0 {PEG_HEIGHT*0.5:.4f}" size="{PEG_R:.4f} {PEG_HEIGHT*0.5:.4f}" rgba="0.95 0.62 0.14 1" friction="2.6 0.06 0.012" condim="6"/>
      <geom name="peg_cap_vis" type="cylinder" pos="0 0 {PEG_HEIGHT-0.003:.4f}" size="{PEG_R+0.0003:.4f} 0.003" rgba="0.99 0.88 0.48 1" contype="0" conaffinity="0"/>
    </body>
    <body name="socket_block" pos="0.11 0.0 0.0">
{chr(10).join(sock_geoms)}
    </body>"""
        left_init = (-0.25, 0.0, 0.25)
        right_init = (0.25, 0.0, 0.25)
    else:
        raise ValueError(f"Unknown bimanual scenario: {scenario_name}")

    operator_pov = camera_pos_xyaxes(np.array([0.0, -0.46, 0.42]), np.array([0.0, 0.04, 0.04]), up=np.array([0.0, 0.0, 1.0]))
    studio_cam = camera_pos_xyaxes(np.array([0.0, 0.62, 0.34]), np.array([0.0, 0.0, 0.07]), up=np.array([0.0, 0.0, 1.0]))
    return f"""<mujoco model="umi_bimanual_{scenario_name}">
  <compiler angle="radian"/>
  <option timestep="0.002" gravity="0 0 -9.81" integrator="implicitfast" cone="elliptic" impratio="10"/>
  <visual>
    <global offwidth="640" offheight="480"/>
    <headlight ambient="0.38 0.40 0.44" diffuse="0.46 0.47 0.50" specular="0.18 0.20 0.22"/>
  </visual>
  <asset>
    <texture name="sky" type="skybox" builtin="gradient" rgb1="0.44 0.53 0.66" rgb2="0.26 0.33 0.45" width="64" height="64"/>
    <texture name="table_grid" type="2d" builtin="checker" rgb1="0.54 0.60 0.69" rgb2="0.48 0.54 0.63" width="128" height="128"/>
    <material name="table_mat" texture="table_grid" texrepeat="12 12" roughness="0.88"/>
{_gripper_assets_xml(pdir, robot_mode=False)}
{extra_assets}
  </asset>
  <worldbody>
    <light pos="0.6 0.7 1.3" dir="-0.4 -0.5 -1.0" diffuse="0.55 0.56 0.58"/>
    <light pos="-0.6 -0.4 1.0" dir="0.4 0.4 -0.8" diffuse="0.30 0.32 0.36"/>
    <geom name="table" type="plane" size="2 2 0.01" material="table_mat" friction="1.2 0.01 0.0005"/>
    <camera name="operator_pov" {operator_pov} fovy="52"/>
    <camera name="studio_cam" {studio_cam} fovy="44"/>
{_gripper_body_xml(robot_mode=False, init_pos=left_init, prefix="L_", primary_cam_name="L_rgb_cam")}
{_gripper_body_xml(robot_mode=False, init_pos=right_init, prefix="R_", primary_cam_name="R_rgb_cam")}
{task_xml}
  </worldbody>
  <equality>
    <weld body1="L_mocap_gripper" body2="L_gripper_base" solref="0.003 1" solimp="0.95 0.99 0.001"/>
    <weld body1="R_mocap_gripper" body2="R_gripper_base" solref="0.003 1" solimp="0.95 0.99 0.001"/>
  </equality>
  <actuator>
    <position name="L_act_left" joint="L_left_hinge" kp="28" forcerange="-12 12"/>
    <position name="L_act_right" joint="L_right_hinge" kp="28" forcerange="-12 12"/>
    <position name="R_act_left" joint="R_left_hinge" kp="28" forcerange="-12 12"/>
    <position name="R_act_right" joint="R_right_hinge" kp="28" forcerange="-12 12"/>
  </actuator>
</mujoco>
"""
