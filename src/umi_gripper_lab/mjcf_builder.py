from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from PIL import Image

from .cad_gripper import GRIPPER_GEOM, PART_SPECS, ROOT, camera_pos_xyaxes

PARTS_DIR = ROOT / "assets" / "gripper_parts"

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
    names = ["part_rail_body", "part_finger_left", "part_finger_right", "part_pad_left", "part_pad_right", "part_cam_mount"]
    if not robot_mode:
        names += ["part_handle", "part_tracker_mount"]
    return "\n".join(f'    <mesh name="{n}" file="{_xml_esc(parts_dir / (n + ".obj"))}"/>' for n in names)


def _gripper_body_xml(robot_mode: bool, init_pos: tuple[float, float, float]) -> str:
    cx, cy, cz = GRIPPER_GEOM.cam_local
    cam_attr = camera_pos_xyaxes(
        np.array(GRIPPER_GEOM.cam_local),
        np.array(GRIPPER_GEOM.cam_lookat_local),
        up=np.array([0.0, 1.0, 0.0]),
    )
    kx, ky, kz = GRIPPER_GEOM.tracker_local
    tx, ty, tz = GRIPPER_GEOM.tcp_local

    # Visual upper assembly distinguishes handheld UMI collection vs robot wrist replay
    if robot_mode:
        upper_xml = """
      <geom name="robot_flange_base" type="cylinder" pos="0 0 0.036" size="0.032 0.012" rgba="0.22 0.27 0.34 1" contype="0" conaffinity="0"/>
      <geom name="robot_flange_ring" type="cylinder" pos="0 0 0.056" size="0.025 0.010" rgba="0.62 0.68 0.76 1" contype="0" conaffinity="0"/>
      <geom name="robot_arm_link" type="cylinder" pos="0 0 0.130" size="0.021 0.068" rgba="0.88 0.90 0.93 1" contype="0" conaffinity="0"/>
      <geom name="robot_accent_band" type="cylinder" pos="0 0 0.088" size="0.0225 0.008" rgba="0.16 0.45 0.92 1" contype="0" conaffinity="0"/>"""
    else:
        upper_xml = f"""
      <geom name="vis_handle" type="mesh" mesh="part_handle" rgba="0.20 0.23 0.28 1" contype="0" conaffinity="0"/>
      <geom name="vis_tracker" type="mesh" mesh="part_tracker_mount" rgba="0.14 0.42 0.92 1" contype="0" conaffinity="0"/>
      <site name="tracker_site" pos="{kx:.5f} {ky:.5f} {kz:.5f}" size="0.005" rgba="0.10 0.92 0.45 0.9"/>"""

    ix, iy, iz = init_pos
    return f"""
    <body name="mocap_gripper" mocap="true" pos="{ix:.5f} {iy:.5f} {iz:.5f}">
      <site name="mocap_ref" size="0.002" rgba="0 0 0 0"/>
    </body>
    <body name="gripper_base" pos="{ix:.5f} {iy:.5f} {iz:.5f}">
      <freejoint name="gripper_free"/>
      <inertial pos="0 0 0.02" mass="0.38" diaginertia="0.0008 0.0008 0.0006"/>
      <geom name="vis_rail" type="mesh" mesh="part_rail_body" rgba="0.46 0.51 0.58 1" contype="0" conaffinity="0"/>
      <geom name="vis_cam" type="mesh" mesh="part_cam_mount" rgba="0.16 0.20 0.26 1" contype="0" conaffinity="0"/>
      <geom name="vis_lens" type="sphere" pos="{cx:.5f} {cy-0.004:.5f} {cz+0.006:.5f}" size="0.0055" rgba="0.10 0.78 0.85 0.95" contype="0" conaffinity="0"/>
      {upper_xml}
      <site name="tcp_site" pos="{tx:.5f} {ty:.5f} {tz:.5f}" size="0.004" rgba="0.95 0.24 0.24 0.8"/>
      <camera name="wrist_cam" {cam_attr} fovy="{GRIPPER_GEOM.cam_fovy_deg:.2f}"/>

      <body name="left_finger" pos="0 0 0">
        <joint name="left_slide" type="slide" axis="-1 0 0" range="{GRIPPER_GEOM.finger_half_open_min:.4f} {GRIPPER_GEOM.finger_half_open_max:.4f}" damping="6.0" armature="0.01"/>
        <inertial pos="-0.010 0 -0.055" mass="0.045" diaginertia="0.00004 0.00004 0.00002"/>
        <geom name="vis_fl" type="mesh" mesh="part_finger_left" rgba="0.72 0.76 0.82 1" contype="0" conaffinity="0"/>
        <geom name="vis_pl" type="mesh" mesh="part_pad_left" rgba="0.95 0.45 0.14 1" contype="0" conaffinity="0"/>
        <geom name="col_pl" type="box" pos="-0.003 0 -0.073" size="0.003 0.013 0.023" rgba="0.95 0.45 0.14 0" friction="2.2 0.04 0.008" condim="6" solref="0.004 1"/>
      </body>

      <body name="right_finger" pos="0 0 0">
        <joint name="right_slide" type="slide" axis="1 0 0" range="{GRIPPER_GEOM.finger_half_open_min:.4f} {GRIPPER_GEOM.finger_half_open_max:.4f}" damping="6.0" armature="0.01"/>
        <inertial pos="0.010 0 -0.055" mass="0.045" diaginertia="0.00004 0.00004 0.00002"/>
        <geom name="vis_fr" type="mesh" mesh="part_finger_right" rgba="0.72 0.76 0.82 1" contype="0" conaffinity="0"/>
        <geom name="vis_pr" type="mesh" mesh="part_pad_right" rgba="0.95 0.45 0.14 1" contype="0" conaffinity="0"/>
        <geom name="col_pr" type="box" pos="0.003 0 -0.073" size="0.003 0.013 0.023" rgba="0.95 0.45 0.14 0" friction="2.2 0.04 0.008" condim="6" solref="0.004 1"/>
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
            f'rgba="0.88 0.34 0.28 1" friction="1.8 0.02 0.001" condim="4"/>'
        )
    # Subtle cream rim ring for strong visual clarity
    geoms.append(
        f'      <geom name="cup_rim_vis" type="cylinder" pos="0 0 {CUP_HEIGHT-0.0015:.5f}" size="{CUP_OUTER_R+0.0005:.4f} 0.0015" rgba="0.97 0.94 0.88 1" contype="0" conaffinity="0"/>'
    )
    # Tray at CUP_TRAY_XY
    tx, ty = CUP_TRAY_XY
    tray_xml = f"""
    <body name="target_tray" pos="{tx:.4f} {ty:.4f} 0.0">
      <geom name="tray_floor" type="box" pos="0 0 0.003" size="0.062 0.062 0.003" rgba="0.28 0.62 0.48 1" friction="1.3 0.01 0.0005"/>
      <geom name="tray_xp" type="box" pos="0.059 0 0.009" size="0.003 0.062 0.006" rgba="0.22 0.50 0.38 1"/>
      <geom name="tray_xn" type="box" pos="-0.059 0 0.009" size="0.003 0.062 0.006" rgba="0.22 0.50 0.38 1"/>
      <geom name="tray_yp" type="box" pos="0 0.059 0.009" size="0.062 0.003 0.006" rgba="0.22 0.50 0.38 1"/>
      <geom name="tray_yn" type="box" pos="0 -0.059 0.009" size="0.062 0.003 0.006" rgba="0.22 0.50 0.38 1"/>
    </body>"""
    return f"""
    <body name="cup_obj" pos="{px:.4f} {py:.4f} 0.0005">
      <freejoint name="cup_free"/>
      <inertial pos="0 0 0.036" mass="0.12" diaginertia="0.00018 0.00018 0.00010"/>
{chr(10).join(geoms)}
    </body>
{tray_xml}"""


def _peg_in_hole_xml(pos_xy: tuple[float, float]) -> str:
    px, py = pos_xy
    sx, sy = SOCKET_XY
    n_seg = 16
    wall_t = 0.032
    r_mid = SOCKET_INNER_R + wall_t * 0.5
    seg_w = math.pi * SOCKET_INNER_R / n_seg * 1.15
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
    # Bright cyan ring marker around hole top so clearance is unmistakable in video
    ring_geoms = []
    for i in range(16):
        ang = 2.0 * math.pi * i / 16
        rx = (SOCKET_INNER_R + 0.002) * math.cos(ang)
        ry = (SOCKET_INNER_R + 0.002) * math.sin(ang)
        ring_geoms.append(
            f'      <geom type="box" pos="{rx:.5f} {ry:.5f} {SOCKET_HEIGHT+0.0006:.5f}" '
            f'euler="0 0 {ang:.5f}" size="0.0018 0.0032 0.0006" rgba="0.14 0.78 0.88 1" contype="0" conaffinity="0"/>'
        )
    return f"""
    <body name="peg_obj" pos="{px:.4f} {py:.4f} 0.0005">
      <freejoint name="peg_free"/>
      <inertial pos="0 0 {PEG_HEIGHT*0.5:.4f}" mass="0.06" diaginertia="0.00004 0.00004 0.000008"/>
      <geom name="peg_geom" type="cylinder" pos="0 0 {PEG_HEIGHT*0.5:.4f}" size="{PEG_R:.4f} {PEG_HEIGHT*0.5:.4f}" rgba="0.95 0.62 0.14 1" friction="2.2 0.04 0.008" condim="6"/>
      <geom name="peg_cap_vis" type="cylinder" pos="0 0 {PEG_HEIGHT-0.003:.4f}" size="{PEG_R+0.0003:.4f} 0.003" rgba="0.99 0.88 0.48 1" contype="0" conaffinity="0"/>
    </body>
    <body name="socket_block" pos="{sx:.4f} {sy:.4f} 0.0">
{chr(10).join(geoms)}
{chr(10).join(ring_geoms)}
    </body>"""


def build_calibration_scene_xml(
    chessboard_png: str | Path,
    parts_dir: str | Path = PARTS_DIR,
    init_pos: tuple[float, float, float] = (0.0, 0.0, 0.24),
) -> str:
    """Build MuJoCo scene with a flat 8x6 (7x5 inner corners, 20mm sq) chessboard."""
    pdir = Path(parts_dir)
    # 8x6 squares * 20mm = 160x120mm => half-extents 0.080 x 0.060 m
    board_mesh_xml = _xml_esc(chessboard_png)
    ext_cam = camera_pos_xyaxes(np.array([0.28, 0.34, 0.28]), np.array([0.0, 0.0, 0.12]))
    return f"""<mujoco model="umi_calibration">
  <compiler angle="radian"/>
  <option timestep="0.002" gravity="0 0 -9.81" integrator="implicitfast"/>
  <visual>
    <global offwidth="640" offheight="480"/>
    <headlight ambient="0.46 0.46 0.48" diffuse="0.52 0.52 0.54" specular="0.10 0.10 0.10"/>
  </visual>
  <asset>
    <texture name="sky" type="skybox" builtin="gradient" rgb1="0.88 0.91 0.96" rgb2="0.76 0.81 0.88" width="64" height="64"/>
    <texture name="table_grid" type="2d" builtin="checker" rgb1="0.84 0.87 0.91" rgb2="0.78 0.82 0.87" width="128" height="128"/>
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
    <position name="act_left" joint="left_slide" kp="280" forcerange="-45 45"/>
    <position name="act_right" joint="right_slide" kp="280" forcerange="-45 45"/>
  </actuator>
</mujoco>
"""


def build_task_scene_xml(
    task_name: str,
    robot_mode: bool = False,
    parts_dir: str | Path = PARTS_DIR,
    init_pos: tuple[float, float, float] = (0.0, 0.0, 0.24),
) -> str:
    """Build MuJoCo manipulation scene for cup_pick_place or peg_in_hole."""
    pdir = Path(parts_dir)
    if task_name == "cup_pick_place":
        task_xml = _hollow_cup_xml(CUP_START_XY)
        ext_cam = camera_pos_xyaxes(np.array([0.0, 0.42, 0.24]), np.array([0.0, 0.0, 0.06]))
    elif task_name == "peg_in_hole":
        task_xml = _peg_in_hole_xml(PEG_START_XY)
        ext_cam = camera_pos_xyaxes(np.array([0.0, 0.36, 0.20]), np.array([0.0, 0.0, 0.05]))
    else:
        raise ValueError(f"Unknown task: {task_name}")

    return f"""<mujoco model="umi_task_{task_name}">
  <compiler angle="radian"/>
  <option timestep="0.002" gravity="0 0 -9.81" integrator="implicitfast" cone="elliptic" impratio="10"/>
  <visual>
    <global offwidth="640" offheight="480"/>
    <headlight ambient="0.38 0.40 0.44" diffuse="0.44 0.45 0.48" specular="0.14 0.14 0.14"/>
  </visual>
  <asset>
    <texture name="sky" type="skybox" builtin="gradient" rgb1="0.88 0.91 0.96" rgb2="0.76 0.81 0.88" width="64" height="64"/>
    <texture name="table_grid" type="2d" builtin="checker" rgb1="0.86 0.89 0.93" rgb2="0.80 0.84 0.89" width="128" height="128"/>
    <material name="table_mat" texture="table_grid" texrepeat="12 12" roughness="0.88"/>
{_gripper_assets_xml(pdir, robot_mode=robot_mode)}
  </asset>
  <worldbody>
    <light pos="0.5 0.6 1.2" dir="-0.4 -0.5 -1.0" diffuse="0.55 0.55 0.57"/>
    <light pos="-0.5 -0.4 0.9" dir="0.4 0.4 -0.8" diffuse="0.26 0.28 0.32"/>
    <geom name="table" type="plane" size="2 2 0.01" material="table_mat" friction="1.2 0.01 0.0005"/>
    <camera name="ext_cam" {ext_cam} fovy="44"/>
{_gripper_body_xml(robot_mode=robot_mode, init_pos=init_pos)}
{task_xml}
  </worldbody>
  <equality>
    <weld body1="mocap_gripper" body2="gripper_base" solref="0.003 1" solimp="0.95 0.99 0.001"/>
  </equality>
  <actuator>
    <position name="act_left" joint="left_slide" kp="300" forcerange="-45 45"/>
    <position name="act_right" joint="right_slide" kp="300" forcerange="-45 45"/>
  </actuator>
</mujoco>
"""
