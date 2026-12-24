from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path

import mujoco
import numpy as np
import trimesh
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class GripperGeometry:
    """Shared SI-meter coordinate constants for the Blue & White UMI F-3-inspired hinged gripper."""

    hinge_local: tuple[float, float, float] = (0.0, -0.012, 0.022)
    tcp_local: tuple[float, float, float] = (0.0, -0.012, -0.104)       # 126.0 mm arm from hinge
    slam_imu_local: tuple[float, float, float] = (0.0, 0.028, 0.016)    # inside dorsal tri-camera pod
    cam_local: tuple[float, float, float] = (0.0, 0.056, -0.026)        # ahead of top RGB lens glass
    cam_lookat_local: tuple[float, float, float] = (0.0, -0.012, -0.125)
    cam_fovy_deg: float = 82.0
    slam_left_cam_local: tuple[float, float, float] = (-0.030, 0.022, -0.024)
    slam_left_lookat_local: tuple[float, float, float] = (-0.052, 0.002, -0.130)
    slam_right_cam_local: tuple[float, float, float] = (0.030, 0.022, -0.024)
    slam_right_lookat_local: tuple[float, float, float] = (0.052, 0.002, -0.130)
    slam_fovy_deg: float = 92.0
    hinge_angle_min: float = 0.0                                         # closed (rad)
    hinge_angle_max: float = 1.13                                        # 65 deg/side = 130 deg total
    pad_inner_x_tip: float = 0.0020                                      # 4 mm closed gap at fingertips

    @property
    def arm_length_m(self) -> float:
        return float(np.linalg.norm(np.array(self.tcp_local) - np.array(self.hinge_local)))

    @property
    def lever_arm_m(self) -> float:
        """Distance from dorsal SLAM/IMU reference to fingertip TCP."""
        return float(np.linalg.norm(np.array(self.slam_imu_local) - np.array(self.tcp_local)))


GRIPPER_GEOM = GripperGeometry()

# Blue & White industrial color palette (inspired by Orbbec UMI F-3)
COL_PEARL_WHITE = (0.93, 0.95, 0.98, 1.0)
COL_COBALT_BLUE = (0.14, 0.44, 0.92, 1.0)
COL_COOL_SLATE = (0.22, 0.27, 0.34, 1.0)
COL_OPTICS_GLASS = (0.05, 0.09, 0.15, 1.0)
COL_DEEP_NAVY = (0.11, 0.19, 0.35, 1.0)
COL_DIMPLE_DARK = (0.06, 0.18, 0.44, 1.0)

PART_SPECS: dict[str, dict[str, object]] = {
    "part_sensor_pod": {
        "label": "Tri-Camera Dorsal Pod",
        "label_zh": "倒 Y 形三目视觉仓",
        "role": "Pearl-white faceted pod (top RGB + dual SLAM)",
        "rgba": COL_PEARL_WHITE,
        "frame": "base",
    },
    "part_camera_optics": {
        "label": "Camera Lens Bezels",
        "label_zh": "三目阶梯镜头环",
        "role": "Stepped anodized bezels for 1 RGB + 2 SLAM",
        "rgba": COL_COOL_SLATE,
        "frame": "base",
    },
    "part_hinge_hub": {
        "label": "Rear Pivot Hinge Hub",
        "label_zh": "后置圆柱铰链轴座",
        "role": "Chamfered Ø28 mm pivot barrel (up to 130°)",
        "rgba": COL_COOL_SLATE,
        "frame": "base",
    },
    "part_jaw_left": {
        "label": "Left Scissor Jaw Arm",
        "label_zh": "左剪刀式夹爪臂",
        "role": "Chamfered pearl-white tapered arm (thumb side)",
        "rgba": COL_PEARL_WHITE,
        "frame": "left_hinge",
    },
    "part_jaw_right": {
        "label": "Right Scissor Jaw Arm",
        "label_zh": "右剪刀式夹爪臂",
        "role": "Chamfered pearl-white tapered arm (index/mid)",
        "rgba": COL_PEARL_WHITE,
        "frame": "right_hinge",
    },
    "part_pad_left": {
        "label": "Left Tactile Grip Pad",
        "label_zh": "左蓝色弧面触觉指垫",
        "role": "Cobalt-blue curved perforated contact pad",
        "rgba": COL_COBALT_BLUE,
        "frame": "left_hinge",
    },
    "part_pad_right": {
        "label": "Right Tactile Grip Pad",
        "label_zh": "右蓝色弧面触觉指垫",
        "role": "Cobalt-blue curved perforated contact pad",
        "rgba": COL_COBALT_BLUE,
        "frame": "right_hinge",
    },
    "part_strap_left": {
        "label": "Left Thumb Strap Loop",
        "label_zh": "左拇指魔术贴指套",
        "role": "Under-arm bracket + compact navy thumb loop",
        "rgba": COL_DEEP_NAVY,
        "frame": "left_hinge",
    },
    "part_strap_right": {
        "label": "Right Finger Strap Loop",
        "label_zh": "右食中指魔术贴指套",
        "role": "Under-arm bracket + wide navy finger loop",
        "rgba": COL_DEEP_NAVY,
        "frame": "right_hinge",
    },
}

# Precomputed tactile dimple positions in each hinge-local frame (for crisp visual perforation)
def _pad_inner_x_profile(z_rel: float) -> float:
    """Unsigned inner |X| surface of the curved blue tactile pad along arm Z (-0.032..-0.128)."""
    # Smooth S-curve: tucked near root, gently bowed outward to cradle cylinders, flat at tip
    u = float(np.clip((-z_rel - 0.030) / 0.098, 0.0, 1.0))
    # Cradle bulge centered around u=0.52 (z_rel ≈ -0.081)
    bulge = 0.0110 * math.exp(-((u - 0.50) / 0.28) ** 2)
    root_flare = 0.0095 * math.exp(-((u - 0.0) / 0.19) ** 2)
    tip_base = 0.0020
    return tip_base + max(bulge, root_flare * 0.85)


def get_pad_dimple_points(side: int) -> list[tuple[float, float, float]]:
    """Return local (x, y, z) coordinates of recessed circular dimples on the blue tactile pad."""
    pts: list[tuple[float, float, float]] = []
    # Two horizontal rows along the curved pad body
    zs_main = np.linspace(-0.044, -0.108, 12)
    for z in zs_main:
        ix = _pad_inner_x_profile(float(z))
        for y in (-0.0018, 0.0046):
            pts.append((float(side) * (ix - 0.0002), float(y), float(z)))
    # Dense 3-row array at the flat gripping tip (matching Orbbec UMI F-3 tip)
    zs_tip = np.linspace(-0.112, -0.124, 4)
    for z in zs_tip:
        ix = _pad_inner_x_profile(float(z))
        for y in (-0.0028, 0.0014, 0.0056):
            pts.append((float(side) * (ix - 0.0002), float(y), float(z)))
    return pts


def _finalize_watertight(mesh: trimesh.Trimesh) -> trimesh.Trimesh:
    mesh.merge_vertices()
    mesh.update_faces(mesh.nondegenerate_faces())
    mesh.update_faces(mesh.unique_faces())
    mesh.remove_unreferenced_vertices()
    trimesh.repair.fix_winding(mesh)
    trimesh.repair.fix_inversion(mesh)
    if not mesh.is_volume:
        trimesh.repair.fill_holes(mesh)
    return mesh


def _loft_closed_rings(rings: list[np.ndarray], cap_start: bool = True, cap_end: bool = True) -> trimesh.Trimesh:
    """Loft a sequence of (N, 3) rings into a closed watertight Trimesh."""
    n_rings = len(rings)
    n_pts = rings[0].shape[0]
    verts = np.vstack(rings)
    faces: list[list[int]] = []

    for r in range(n_rings - 1):
        b0 = r * n_pts
        b1 = (r + 1) * n_pts
        for i in range(n_pts):
            j = (i + 1) % n_pts
            faces.append([b0 + i, b0 + j, b1 + j])
            faces.append([b0 + i, b1 + j, b1 + i])

    extra_verts = []
    if cap_start:
        c0 = rings[0].mean(axis=0)
        idx0 = len(verts) + len(extra_verts)
        extra_verts.append(c0)
        for i in range(n_pts):
            j = (i + 1) % n_pts
            faces.append([idx0, j, i])
    if cap_end:
        c1 = rings[-1].mean(axis=0)
        idx1 = len(verts) + len(extra_verts)
        extra_verts.append(c1)
        b_last = (n_rings - 1) * n_pts
        for i in range(n_pts):
            j = (i + 1) % n_pts
            faces.append([idx1, b_last + i, b_last + j])

    if extra_verts:
        verts = np.vstack([verts, np.asarray(extra_verts)])
    m = trimesh.Trimesh(vertices=verts, faces=np.asarray(faces, dtype=np.int64), process=True)
    return _finalize_watertight(m)


def _merge_parts(parts: list[trimesh.Trimesh]) -> trimesh.Trimesh:
    fixed = [_finalize_watertight(p.copy()) for p in parts]
    combined = trimesh.util.concatenate(fixed)
    combined.process(validate=True)
    return combined


def _superellipse_ring_xy(
    rx: float,
    ry: float,
    z: float,
    y_center: float = 0.0,
    n_pts: int = 48,
    power: float = 0.45,
) -> np.ndarray:
    """Rounded chamfered rectangle cross-section in XY at fixed Z."""
    angles = np.linspace(0.0, 2.0 * math.pi, n_pts, endpoint=False)
    pts = []
    for a in angles:
        ca, sa = math.cos(a), math.sin(a)
        x = math.copysign(abs(ca) ** power, ca) * rx
        y = y_center + math.copysign(abs(sa) ** power, sa) * ry
        pts.append([x, y, z])
    return np.asarray(pts, dtype=np.float64)


def _rounded_inv_y_profile(
    half_w_base: float,
    y_bottom: float,
    y_shoulder: float,
    y_top: float,
    half_w_top: float,
    chamfer: float = 0.004,
) -> np.ndarray:
    """2D (x, y) CCW silhouette of the iconic Orbbec UMI F-3 inverted-Y tri-camera pod."""
    # Bottom edge -> right corner -> sloped SLAM shoulder -> smooth concave neck -> rounded RGB apex -> mirror left
    raw = [
        (-half_w_base + chamfer, y_bottom),
        (half_w_base - chamfer, y_bottom),
        (half_w_base, y_bottom + chamfer * 1.1),
        (half_w_base + 0.001, y_bottom + (y_shoulder - y_bottom) * 0.55),
        (half_w_base - 0.004, y_shoulder),
        (half_w_top + 0.011, y_shoulder + 0.007),
        (half_w_top + 0.005, y_shoulder + 0.016),
        (half_w_top + 0.002, y_top - 0.012),
        (half_w_top - 0.0015, y_top - 0.004),
        (half_w_top * 0.55, y_top),
        (-half_w_top * 0.55, y_top),
        (-half_w_top + 0.0015, y_top - 0.004),
        (-half_w_top - 0.002, y_top - 0.012),
        (-half_w_top - 0.005, y_shoulder + 0.016),
        (-half_w_top - 0.011, y_shoulder + 0.007),
        (-half_w_base + 0.004, y_shoulder),
        (-half_w_base - 0.001, y_bottom + (y_shoulder - y_bottom) * 0.55),
        (-half_w_base, y_bottom + chamfer * 1.1),
    ]
    pts = np.asarray(raw, dtype=np.float64)
    # Resample smoothly with periodic quadratic B-spline-like Chaikin subdivision (2 rounds)
    for _ in range(2):
        new_pts = []
        n = len(pts)
        for i in range(n):
            p0 = pts[i]
            p1 = pts[(i + 1) % n]
            new_pts.append(0.75 * p0 + 0.25 * p1)
            new_pts.append(0.25 * p0 + 0.75 * p1)
        pts = np.asarray(new_pts, dtype=np.float64)
    return pts


def _make_faceted_pod_section(
    half_w_base: float,
    y_bot: float,
    y_shoulder: float,
    y_top: float,
    half_w_top: float,
    y_neck_out: float,
    neck_hw: float,
) -> np.ndarray:
    """Crisp faceted inverted-Y cross-section matching the Orbbec UMI F-3 housing."""
    c = 0.0030
    return np.asarray([
        (-half_w_base + c, y_bot),
        (half_w_base - c, y_bot),
        (half_w_base, y_bot + c),
        (half_w_base, y_shoulder - c * 1.4),
        (half_w_base - c * 1.8, y_shoulder),
        (neck_hw + 0.004, y_neck_out),
        (neck_hw, y_neck_out + 0.006),
        (half_w_top + 0.0025, y_top - 0.011),
        (half_w_top, y_top - 0.0035),
        (half_w_top - 0.0035, y_top),
        (-half_w_top + 0.0035, y_top),
        (-half_w_top, y_top - 0.0035),
        (-half_w_top - 0.0025, y_top - 0.011),
        (-neck_hw, y_neck_out + 0.006),
        (-neck_hw - 0.004, y_neck_out),
        (-half_w_base + c * 1.8, y_shoulder),
        (-half_w_base, y_shoulder - c * 1.4),
        (-half_w_base, y_bot + c),
    ], dtype=np.float64)


def _split_sharp_edges(mesh: trimesh.Trimesh) -> trimesh.Trimesh:
    """Return mesh with watertight vertices preserved (clean planar facets via sharp face normals)."""
    return _finalize_watertight(mesh)


def _build_sensor_pod() -> trimesh.Trimesh:
    """Crisp faceted pearl-white inverted-Y tri-camera dorsal pod + rear slope fairing."""
    # Front chamfer -> wide crisp SLAM shoulder deck -> steep stealth slope back to hinge hub
    slices = [
        # (z, hw_base, y_bot, y_shoulder, y_top, hw_top, y_neck_out, neck_hw)
        (-0.0175, 0.0445, 0.0070, 0.0322, 0.0685, 0.0145, 0.0390, 0.0175),
        (-0.0155, 0.0482, 0.0040, 0.0345, 0.0725, 0.0165, 0.0410, 0.0195),
        (-0.0135, 0.0488, 0.0032, 0.0352, 0.0732, 0.0168, 0.0414, 0.0198),
        (0.0040,  0.0490, 0.0028, 0.0354, 0.0725, 0.0170, 0.0414, 0.0200),
        (0.0190,  0.0470, 0.0028, 0.0345, 0.0600, 0.0168, 0.0395, 0.0195),
        (0.0370,  0.0415, 0.0032, 0.0315, 0.0445, 0.0162, 0.0345, 0.0188),
        (0.0495,  0.0325, 0.0065, 0.0265, 0.0312, 0.0142, 0.0285, 0.0168),
        (0.0545,  0.0255, 0.0102, 0.0225, 0.0250, 0.0115, 0.0235, 0.0140),
    ]
    rings = []
    for z, hwb, yb, ys, yt, hwt, yn, nhw in slices:
        xy = _make_faceted_pod_section(hwb, yb, ys, yt, hwt, yn, nhw)
        ring = np.column_stack([xy[:, 0], xy[:, 1], np.full(len(xy), z)])
        rings.append(ring)
    pod = _loft_closed_rings(rings, cap_start=True, cap_end=True)

    # Lower rear adapter collar seating firmly onto the top of part_hinge_hub (y = +0.001, z = +0.022)
    collar_rings = [
        _superellipse_ring_xy(0.024, 0.006, 0.004, y_center=-0.001, n_pts=32, power=0.55),
        _superellipse_ring_xy(0.031, 0.009, 0.010, y_center=0.000,  n_pts=32, power=0.45),
        _superellipse_ring_xy(0.034, 0.011, 0.028, y_center=0.001,  n_pts=32, power=0.45),
        _superellipse_ring_xy(0.027, 0.009, 0.044, y_center=0.003,  n_pts=32, power=0.55),
        _superellipse_ring_xy(0.018, 0.006, 0.049, y_center=0.006,  n_pts=32, power=0.60),
    ]
    collar = _loft_closed_rings(collar_rings, cap_start=True, cap_end=True)
    return _merge_parts([pod, collar])


def _make_annular_bezel(outer_r: float, inner_r: float, length: float, chamfer: float = 0.0012, n_seg: int = 36) -> trimesh.Trimesh:
    """Create a watertight stepped circular camera bezel barrel oriented along -Z."""
    angles = np.linspace(0.0, 2.0 * math.pi, n_seg, endpoint=False)
    # Cross-section profile in (radius, z) wound CCW so normals point outward
    profile = [
        (inner_r, 0.0),
        (outer_r, 0.0),
        (outer_r, -length + chamfer),
        (outer_r - chamfer, -length),
        (inner_r + chamfer * 0.5, -length),
        (inner_r, -length + chamfer * 0.6),
    ]
    verts = []
    for r, z in profile:
        for a in angles:
            verts.append([r * math.cos(a), r * math.sin(a), z])
    verts_arr = np.asarray(verts, dtype=np.float64)
    np_prof = len(profile)
    faces = []
    for p in range(np_prof):
        p_next = (p + 1) % np_prof
        b0 = p * n_seg
        b1 = p_next * n_seg
        for i in range(n_seg):
            j = (i + 1) % n_seg
            faces.append([b0 + i, b0 + j, b1 + j])
            faces.append([b0 + i, b1 + j, b1 + i])
    m = trimesh.Trimesh(vertices=verts_arr, faces=np.asarray(faces, dtype=np.int64), process=True)
    return _finalize_watertight(m)


def _build_camera_optics() -> trimesh.Trimesh:
    """Three stepped anodized circular lens bezels for the inverted-Y tri-camera pod."""
    # Top 2 MP Fisheye RGB camera bezel
    top_bezel = _make_annular_bezel(outer_r=0.0122, inner_r=0.0078, length=0.0085, chamfer=0.0014, n_seg=40)
    top_bezel.apply_translation([0.0, 0.056, -0.0145])

    # Left & Right 1.2 MP Mono SLAM camera bezels (angled slightly outward & slightly down)
    left_bezel = _make_annular_bezel(outer_r=0.0088, inner_r=0.0054, length=0.0068, chamfer=0.0010, n_seg=36)
    T_l = trimesh.transformations.euler_matrix(math.radians(6.0), math.radians(10.0), 0.0)
    T_l[:3, 3] = [-0.0285, 0.0225, -0.0140]
    left_bezel.apply_transform(T_l)

    right_bezel = _make_annular_bezel(outer_r=0.0088, inner_r=0.0054, length=0.0068, chamfer=0.0010, n_seg=36)
    T_r = trimesh.transformations.euler_matrix(math.radians(6.0), math.radians(-10.0), 0.0)
    T_r[:3, 3] = [0.0285, 0.0225, -0.0140]
    right_bezel.apply_transform(T_r)

    return _merge_parts([top_bezel, left_bezel, right_bezel])


def _build_hinge_hub() -> trimesh.Trimesh:
    """Rear chamfered cylindrical pivot barrel centered at GRIPPER_GEOM.hinge_local (axis along Y)."""
    hx, hy, hz = GRIPPER_GEOM.hinge_local
    # Loft along Y from bottom cap (-0.013) to top cap (+0.013) relative to hinge_local
    profile_yr = [
        (-0.0130, 0.0110),
        (-0.0110, 0.0142),
        (0.0110,  0.0142),
        (0.0130,  0.0110),
    ]
    n_seg = 40
    angles = np.linspace(0.0, 2.0 * math.pi, n_seg, endpoint=False)
    rings = []
    for dy, rad in profile_yr:
        ring = np.column_stack([
            hx + rad * np.cos(angles),
            np.full(n_seg, hy + dy),
            hz + rad * np.sin(angles),
        ])
        rings.append(ring)
    hub = _loft_closed_rings(rings, cap_start=True, cap_end=True)

    # Small stepped bottom cap collar for machined detail
    cap = trimesh.creation.cylinder(radius=0.0085, height=0.004, sections=32)
    cap.apply_transform(trimesh.transformations.rotation_matrix(math.pi / 2.0, [1.0, 0.0, 0.0]))
    cap.apply_translation([hx, hy - 0.0135, hz])
    return _merge_parts([hub, cap])


def _jaw_arm_slice_xy(side: int, x_inner: float, x_outer: float, y_bot: float, y_top: float, bevel: float = 0.0024) -> np.ndarray:
    """Chamfered horizontal blade cross-section in XY (CCW) for left (side=-1) or right (side=+1) jaw."""
    # Define in unsigned positive coordinates [xi, xo], then mirror if side == -1
    xi, xo = x_inner, x_outer
    ym = 0.5 * (y_bot + y_top)
    pts = [
        (xi, y_bot),
        (xo - bevel, y_bot),
        (xo, y_bot + bevel * 0.9),
        (xo, y_top - bevel * 0.9),
        (xo - bevel, y_top),
        (xi, y_top),
    ]
    if side < 0:
        # Mirror X and reverse to maintain outward CCW winding
        return np.asarray([(-x, y) for x, y in reversed(pts)], dtype=np.float64)
    return np.asarray(pts, dtype=np.float64)


def _build_jaw_arm(side: int) -> trimesh.Trimesh:
    """Build chamfered pearl-white scissor arm in hinge-pivot local frame (side=-1 left, +1 right)."""
    # Interleaved clevis heel around hinge hub so both arms pivot smoothly on one axis
    y_root_bot = 0.0002 if side < 0 else -0.0062
    y_root_top = 0.0062 if side < 0 else -0.0002

    # Crisp straight flat-topped chamfered beam matching the Orbbec UMI F-3 scissor arm
    # x_inner stays cleanly outside _pad_inner_x_profile(z) + 0.001 so white blade never pokes through blue pad
    stations = [
        # (z, x_inner, x_outer, y_bot, y_top, bevel)
        (0.010,  0.001,  0.0175, y_root_bot, y_root_top, 0.0018),
        (-0.006, 0.002,  0.0265, y_root_bot, y_root_top, 0.0020),
        (-0.020, 0.008,  0.0300, -0.0062,    0.0062,     0.0024),
        (-0.040, 0.0155, 0.0305, -0.0062,    0.0062,     0.0024),
        (-0.062, 0.0172, 0.0305, -0.0062,    0.0062,     0.0024),
        (-0.088, 0.0172, 0.0295, -0.0060,    0.0060,     0.0024),
        (-0.106, 0.0115, 0.0220, -0.0058,    0.0058,     0.0022),
        (-0.121, 0.0065, 0.0148, -0.0054,    0.0054,     0.0018),
        (-0.130, 0.0058, 0.0112, -0.0048,    0.0048,     0.0015),
    ]
    rings = []
    for z, xi, xo, yb, yt, bev in stations:
        xy = _jaw_arm_slice_xy(side, xi, xo, yb, yt, bevel=bev)
        rings.append(np.column_stack([xy[:, 0], xy[:, 1], np.full(len(xy), z)]))
    blade = _loft_closed_rings(rings, cap_start=True, cap_end=True)

    # Rounded rear hinge knuckle cylinder matching the interleaved clevis layer
    knuckle_h = (y_root_top - y_root_bot) - 0.0002
    knuckle = trimesh.creation.cylinder(radius=0.0175, height=knuckle_h, sections=36)
    knuckle.apply_transform(trimesh.transformations.rotation_matrix(math.pi / 2.0, [1.0, 0.0, 0.0]))
    knuckle.apply_translation([0.0, 0.5 * (y_root_bot + y_root_top), 0.0])

    # Clean diagonal chamfers / subtle structural rib on top outer face for realistic industrial look
    return _merge_parts([blade, knuckle])


def _build_tactile_pad(side: int) -> trimesh.Trimesh:
    """Cobalt-blue curved inner tactile pad with slightly raised lip (hinge-local frame)."""
    zs = np.linspace(-0.032, -0.1285, 22)
    rings = []
    for z in zs:
        u = float(np.clip((-z - 0.030) / 0.098, 0.0, 1.0))
        x_in = _pad_inner_x_profile(float(z))
        # Pad wall thickness ~4.2 mm tucked cleanly into the pearl-white arm's inner recess
        thick = 0.0045 - 0.0008 * u
        x_out = x_in + thick
        # Gently raised dorsal rim matching the Orbbec UMI F-3 blue pad profile
        y_bot = -0.0056
        y_top = 0.0094 if u < 0.85 else (0.0094 - 0.0022 * ((u - 0.85) / 0.15))
        bev = 0.0010
        pts = [
            (x_in, y_bot + 0.0006),
            (x_out - bev, y_bot),
            (x_out, y_bot + bev),
            (x_out, y_top - bev),
            (x_out - bev, y_top),
            (x_in + 0.0006, y_top),
            (x_in, y_top - 0.0008),
        ]
        if side < 0:
            xy = np.asarray([(-x, y) for x, y in reversed(pts)], dtype=np.float64)
        else:
            xy = np.asarray(pts, dtype=np.float64)
        rings.append(np.column_stack([xy[:, 0], xy[:, 1], np.full(len(xy), float(z))]))
    return _loft_closed_rings(rings, cap_start=True, cap_end=True)


def _build_hollow_velcro_loop(
    center_x: float,
    center_y: float,
    center_z: float,
    rx: float,
    ry: float,
    thickness: float,
    width_z: float,
    n_seg: int = 44,
) -> trimesh.Trimesh:
    """Watertight hollow elliptical Velcro finger-strap loop with axis along Z."""
    angles = np.linspace(0.0, 2.0 * math.pi, n_seg, endpoint=False)
    hz = width_z * 0.5
    ht = thickness * 0.5
    # 4-point cross-section swept around ellipse in XY (inner wall -> front -> outer wall -> back)
    profile = [
        (-ht, -hz),
        (ht,  -hz),
        (ht,   hz),
        (-ht,  hz),
    ]
    verts = []
    for dr, dz in profile:
        for a in angles:
            ca, sa = math.cos(a), math.sin(a)
            x = center_x + (rx + dr) * ca
            y = center_y + (ry + dr) * sa
            z = center_z + dz
            verts.append([x, y, z])
    verts_arr = np.asarray(verts, dtype=np.float64)
    np_prof = len(profile)
    faces = []
    for p in range(np_prof):
        p_next = (p + 1) % np_prof
        b0 = p * n_seg
        b1 = p_next * n_seg
        for i in range(n_seg):
            j = (i + 1) % n_seg
            faces.append([b0 + i, b0 + j, b1 + j])
            faces.append([b0 + i, b1 + j, b1 + i])
    m = trimesh.Trimesh(vertices=verts_arr, faces=np.asarray(faces, dtype=np.int64), process=True)
    return _finalize_watertight(m)


def _build_finger_strap(side: int) -> trimesh.Trimesh:
    """Under-arm slotted mounting lug + deep-navy Velcro finger-strap loop (thumb vs index/mid)."""
    # Positioned underneath the mid-blade around z = -0.072 (hinge-local)
    cx = float(side) * 0.021
    cz = -0.072

    # Slotted mounting bracket lug attached right under -Y of the pearl-white scissor arm
    lug = trimesh.creation.box(extents=[0.011, 0.0085, 0.024])
    lug.apply_translation([cx, -0.0092, cz])

    # Thumb loop (left, side=-1): compact single-thumb oval
    # Index/middle loop (right, side=+1): wider two-finger oval
    if side < 0:
        rx, ry, width_z = 0.0125, 0.0145, 0.020
    else:
        rx, ry, width_z = 0.0165, 0.0170, 0.024

    loop = _build_hollow_velcro_loop(
        center_x=cx,
        center_y=-0.0120 - ry,
        center_z=cz,
        rx=rx,
        ry=ry,
        thickness=0.0032,
        width_z=width_z,
        n_seg=44,
    )
    # Small overlap buckle pad on bottom of strap to evoke adjustable Velcro closure
    buckle = trimesh.creation.box(extents=[0.012, 0.0046, width_z + 0.001])
    buckle.apply_translation([cx, -0.0120 - 2.0 * ry, cz])

    return _merge_parts([lug, loop, buckle])


def load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for cand in (
        r"C:\Windows\Fonts\msyhbd.ttc",
        r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\arialbd.ttf",
        r"C:\Windows\Fonts\consola.ttf",
    ):
        if Path(cand).exists():
            try:
                return ImageFont.truetype(cand, size=size)
            except Exception:
                pass
    return ImageFont.load_default()


def camera_pos_xyaxes(eye: np.ndarray, target: np.ndarray, up: np.ndarray | None = None) -> str:
    if up is None:
        up = np.array([0.0, 1.0, 0.0], dtype=np.float64)
    fwd = target - eye
    fwd = fwd / max(float(np.linalg.norm(fwd)), 1e-9)
    right = np.cross(fwd, up)
    if float(np.linalg.norm(right)) < 1e-6:
        up = np.array([0.0, 0.0, 1.0], dtype=np.float64)
        right = np.cross(fwd, up)
    right = right / max(float(np.linalg.norm(right)), 1e-9)
    cam_up = np.cross(right, fwd)
    cam_up = cam_up / max(float(np.linalg.norm(cam_up)), 1e-9)
    return (
        f'pos="{eye[0]:.5f} {eye[1]:.5f} {eye[2]:.5f}" '
        f'xyaxes="{right[0]:.5f} {right[1]:.5f} {right[2]:.5f} '
        f'{cam_up[0]:.5f} {cam_up[1]:.5f} {cam_up[2]:.5f}"'
    )


def _xml_esc(p: str | Path) -> str:
    return str(Path(p).resolve()).replace("&", "&amp;").replace('"', "&quot;")


def generate_gripper_parts(
    out_dir: str | Path = ROOT / "assets" / "gripper_parts",
) -> dict[str, dict]:
    """Generate all 9 sculpted watertight Blue & White UMI F-3-inspired gripper parts."""
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)

    # Clean stale v1 .obj / .sculta files so directory contains only the active 9-part design
    for p in list(out.glob("*.obj")) + list(out.glob("*.sculta")):
        p.unlink()

    builders = {
        "part_sensor_pod": _build_sensor_pod,
        "part_camera_optics": _build_camera_optics,
        "part_hinge_hub": _build_hinge_hub,
        "part_jaw_left": lambda: _build_jaw_arm(-1),
        "part_jaw_right": lambda: _build_jaw_arm(+1),
        "part_pad_left": lambda: _build_tactile_pad(-1),
        "part_pad_right": lambda: _build_tactile_pad(+1),
        "part_strap_left": lambda: _build_finger_strap(-1),
        "part_strap_right": lambda: _build_finger_strap(+1),
    }

    meta: dict[str, dict] = {}
    for name, fn in builders.items():
        spec = PART_SPECS[name]
        mesh = fn()
        obj_p = out / f"{name}.obj"
        mesh.export(str(obj_p))
        # Reload to verify exported OBJ cleanly
        m_check = trimesh.load(str(obj_p), force="mesh", process=True)
        meta[name] = {
            "label": str(spec["label"]),
            "label_zh": str(spec["label_zh"]),
            "role": str(spec["role"]),
            "frame": str(spec["frame"]),
            "obj_path": str(obj_p),
            "rgba": list(spec["rgba"]),  # type: ignore[arg-type]
            "watertight": bool(m_check.is_watertight),
            "faces": int(len(m_check.faces)),
            "extents_mm": [round(float(x) * 1000.0, 1) for x in m_check.extents],
        }
        print(
            f"  [CAD] {name:20s} | wt={str(m_check.is_watertight):5s} | "
            f"faces={len(m_check.faces):4d} | ext={meta[name]['extents_mm']} mm",
            flush=True,
        )

    manifest = {
        "style": "Blue & White Orbbec UMI F-3-inspired hinged gripper",
        "part_count": len(meta),
        "arm_length_mm": round(GRIPPER_GEOM.arm_length_m * 1000.0, 1),
        "lever_arm_mm": round(GRIPPER_GEOM.lever_arm_m * 1000.0, 1),
        "max_open_deg": round(math.degrees(GRIPPER_GEOM.hinge_angle_max * 2.0), 1),
        "hinge_local_m": list(GRIPPER_GEOM.hinge_local),
        "tcp_local_m": list(GRIPPER_GEOM.tcp_local),
        "slam_imu_local_m": list(GRIPPER_GEOM.slam_imu_local),
        "cam_local_m": list(GRIPPER_GEOM.cam_local),
        "parts": meta,
    }
    (out / "gripper_manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    return meta


def _optics_decor_xml(prefix: str = "") -> str:
    """Recessed optical glass lenses, blue AR sheen, and central cobalt pill emblem."""
    return f"""
      <!-- Top Fisheye RGB optical stack -->
      <geom name="{prefix}lens_rgb_glass" type="cylinder" pos="0 0.056 -0.0195" euler="1.5708 0 0" size="0.0076 0.0018" material="glass_dark" contype="0" conaffinity="0"/>
      <geom name="{prefix}lens_rgb_pupil" type="sphere" pos="0 0.056 -0.0205" size="0.0048" material="glass_pupil" contype="0" conaffinity="0"/>
      <geom name="{prefix}lens_rgb_glint" type="sphere" pos="0.0018 0.0580 -0.0242" size="0.0014" rgba="0.72 0.90 1.0 0.95" contype="0" conaffinity="0"/>
      <!-- Left Mono SLAM optical stack -->
      <geom name="{prefix}lens_sl_glass" type="cylinder" pos="-0.0285 0.0225 -0.0185" euler="1.675 0.175 0" size="0.0053 0.0016" material="glass_dark" contype="0" conaffinity="0"/>
      <geom name="{prefix}lens_sl_pupil" type="sphere" pos="-0.0288 0.0222 -0.0194" size="0.0033" material="glass_pupil" contype="0" conaffinity="0"/>
      <!-- Right Mono SLAM optical stack -->
      <geom name="{prefix}lens_sr_glass" type="cylinder" pos="0.0285 0.0225 -0.0185" euler="1.675 -0.175 0" size="0.0053 0.0016" material="glass_dark" contype="0" conaffinity="0"/>
      <geom name="{prefix}lens_sr_pupil" type="sphere" pos="0.0288 0.0222 -0.0194" size="0.0033" material="glass_pupil" contype="0" conaffinity="0"/>
      <!-- Central dorsal cobalt-blue pill emblem -->
      <geom name="{prefix}pod_pill_bg" type="capsule" fromto="-0.0030 0.0235 -0.0178 0.0030 0.0235 -0.0178" size="0.0020" rgba="0.14 0.44 0.92 1" contype="0" conaffinity="0"/>
      <geom name="{prefix}pod_accent_strip" type="box" pos="0 0.0068 -0.0168" size="0.026 0.0012 0.0012" rgba="0.14 0.44 0.92 1" contype="0" conaffinity="0"/>"""


def _dimple_xml(side: int, prefix: str = "") -> str:
    lines = []
    for i, (dx, dy, dz) in enumerate(get_pad_dimple_points(side)):
        lines.append(
            f'        <geom name="{prefix}dmp_{"l" if side < 0 else "r"}_{i}" '
            f'type="sphere" pos="{dx:.5f} {dy:.5f} {dz:.5f}" size="0.00135" '
            f'rgba="{COL_DIMPLE_DARK[0]:.2f} {COL_DIMPLE_DARK[1]:.2f} {COL_DIMPLE_DARK[2]:.2f} 1" '
            f'contype="0" conaffinity="0"/>'
        )
    return "\n".join(lines)


def render_gripper_showcases(
    parts_dir: str | Path = ROOT / "assets" / "gripper_parts",
    out_media: str | Path = ROOT / "outputs" / "media",
) -> dict[str, str]:
    """Render crisp Blue & White 2x2 assembled view + exploded parts showcase in MuJoCo."""
    pdir = Path(parts_dir)
    mdir = Path(out_media)
    mdir.mkdir(parents=True, exist_ok=True)
    hx, hy, hz = GRIPPER_GEOM.hinge_local

    def _build_xml(exploded: bool) -> str:
        open_deg = 14.0 if not exploded else 20.0
        open_rad = math.radians(open_deg)

        assets_xml = "\n".join(
            f'    <mesh name="{name}" file="{_xml_esc(pdir / (name + ".obj"))}"/>'
            for name in PART_SPECS
        )

        # Offsets when exploded
        pod_pos = "0 0.048 0.012" if exploded else "0 0 0"
        opt_pos = "0 0.048 -0.022" if exploded else "0 0 0"
        hub_pos = "0 -0.022 0.024" if exploded else "0 0 0"
        jaw_l_off = "-0.028 0.004 -0.016" if exploded else "0 0 0"
        jaw_r_off = "0.028 0.004 -0.016" if exploded else "0 0 0"
        pad_l_off = "0.006 0.018 -0.032" if exploded else "0 0 0"
        pad_r_off = "-0.006 0.018 -0.032" if exploded else "0 0 0"
        str_l_off = "-0.022 -0.036 -0.012" if exploded else "0 0 0"
        str_r_off = "0.022 -0.036 -0.012" if exploded else "0 0 0"

        accent_l = "" if exploded else '<geom type="capsule" fromto="-0.0298 0.0005 -0.028 -0.0288 0.0005 -0.088" size="0.0014" material="cobalt" contype="0" conaffinity="0"/>'
        accent_r = "" if exploded else '<geom type="capsule" fromto="0.0298 0.0005 -0.028 0.0288 0.0005 -0.088" size="0.0014" material="cobalt" contype="0" conaffinity="0"/>'
        decor_xml = "" if exploded else _optics_decor_xml("sc_")
        dimples_l = "" if exploded else _dimple_xml(-1, "sc_")
        dimples_r = "" if exploded else _dimple_xml(+1, "sc_")

        extra_xml = ""
        if not exploded:
            tx, ty, tz = GRIPPER_GEOM.tcp_local
            sx, sy, sz = GRIPPER_GEOM.slam_imu_local
            extra_xml = f"""
      <geom name="tcp_dot" type="sphere" pos="{tx:.4f} {ty:.4f} {tz:.4f}" size="0.0052" rgba="0.95 0.22 0.22 1" contype="0" conaffinity="0"/>
      <geom name="slam_dot" type="sphere" pos="{sx:.4f} {sy:.4f} {sz:.4f}" size="0.0052" rgba="0.10 0.88 0.45 1" contype="0" conaffinity="0"/>
      <geom name="lever_arm" type="capsule" fromto="{tx:.4f} {ty:.4f} {tz:.4f} {sx:.4f} {sy:.4f} {sz:.4f}" size="0.0017" rgba="0.98 0.78 0.12 0.95" contype="0" conaffinity="0"/>"""

        center = np.array([0.0, 0.010, -0.036])
        cam_pos = np.array(GRIPPER_GEOM.cam_local)
        cam_tgt = np.array(GRIPPER_GEOM.cam_lookat_local)
        cams = {
            "hero": camera_pos_xyaxes(np.array([-0.19, 0.12, -0.22]), center, up=np.array([0.0, 1.0, 0.0])),
            "side": camera_pos_xyaxes(np.array([0.33, 0.015, -0.038]), center, up=np.array([0.0, 1.0, 0.0])),
            "top": camera_pos_xyaxes(np.array([0.0, 0.34, -0.036]), center, up=np.array([0.0, 0.0, 1.0])),
            "wrist": camera_pos_xyaxes(cam_pos, cam_tgt, up=np.array([0.0, 1.0, 0.0])),
            "exp": camera_pos_xyaxes(np.array([-0.24, 0.14, -0.25]), np.array([0.0, 0.005, -0.032]), up=np.array([0.0, 1.0, 0.0])),
        }
        cam_xml = "\n".join(
            f'    <camera name="{k}" {v} fovy="{GRIPPER_GEOM.cam_fovy_deg if k=="wrist" else 40}"/>'
            for k, v in cams.items()
        )

        # Render showcase using exact right/left hinge Euler angles
        # Positive left angle around +Y opens outward (-X); positive right around -Y opens outward (+X)
        return f"""<mujoco model="umi_f3_bluewhite_showcase">
  <compiler angle="radian"/>
  <visual>
    <global offwidth="960" offheight="640"/>
    <headlight ambient="0.32 0.35 0.40" diffuse="0.38 0.40 0.44" specular="0.22 0.24 0.28"/>
    <rgba haze="0.26 0.33 0.44 1"/>
  </visual>
  <asset>
    <texture name="sky" type="skybox" builtin="gradient" rgb1="0.42 0.51 0.65" rgb2="0.24 0.31 0.43" width="64" height="64"/>
    <texture name="grid" type="2d" builtin="checker" rgb1="0.38 0.46 0.58" rgb2="0.32 0.39 0.50" width="128" height="128"/>
    <material name="floor_mat" texture="grid" texrepeat="12 12" roughness="0.88"/>
    <material name="pearl" rgba="0.91 0.94 0.98 1" specular="0.32" shininess="0.42" roughness="0.32"/>
    <material name="cobalt" rgba="0.14 0.46 0.96 1" specular="0.18" shininess="0.28" roughness="0.58"/>
    <material name="slate" rgba="0.20 0.25 0.33 1" specular="0.45" shininess="0.60" roughness="0.35"/>
    <material name="navy" rgba="0.09 0.16 0.32 1" specular="0.08" shininess="0.15" roughness="0.85"/>
    <material name="glass_dark" rgba="0.04 0.08 0.14 1" specular="0.9" shininess="0.95" roughness="0.05"/>
    <material name="glass_pupil" rgba="0.08 0.24 0.48 1" specular="0.95" shininess="0.98" roughness="0.04"/>
{assets_xml}
  </asset>
  <worldbody>
    <light pos="-0.45 0.65 -0.60" dir="0.4 -0.6 0.5" diffuse="0.56 0.58 0.62" specular="0.26 0.28 0.32"/>
    <light pos="0.55 0.35 0.45" dir="-0.5 -0.3 -0.4" diffuse="0.28 0.31 0.36"/>
    <light pos="0.0 -0.40 -0.30" dir="0.0 0.6 0.4" diffuse="0.16 0.18 0.22"/>
    <geom type="plane" size="2 2 0.01" pos="0 -0.095 0" euler="-1.5708 0 0" material="floor_mat" contype="0" conaffinity="0"/>
    <body name="gripper" pos="0 0 0">
      <geom type="mesh" mesh="part_sensor_pod" pos="{pod_pos}" material="pearl" contype="0" conaffinity="0"/>
      <geom type="mesh" mesh="part_camera_optics" pos="{opt_pos}" material="slate" contype="0" conaffinity="0"/>
      <geom type="mesh" mesh="part_hinge_hub" pos="{hub_pos}" material="slate" contype="0" conaffinity="0"/>
{decor_xml}
{extra_xml}
      <body name="left_arm" pos="{hx:.5f} {hy:.5f} {hz:.5f}" euler="0 {open_rad:.5f} 0">
        <geom type="mesh" mesh="part_jaw_left" pos="{jaw_l_off}" material="pearl" contype="0" conaffinity="0"/>
        <geom type="mesh" mesh="part_pad_left" pos="{pad_l_off}" material="cobalt" contype="0" conaffinity="0"/>
        <geom type="mesh" mesh="part_strap_left" pos="{str_l_off}" material="navy" contype="0" conaffinity="0"/>
        {accent_l}
{dimples_l}
      </body>
      <body name="right_arm" pos="{hx:.5f} {hy:.5f} {hz:.5f}" euler="0 {-open_rad:.5f} 0">
        <geom type="mesh" mesh="part_jaw_right" pos="{jaw_r_off}" material="pearl" contype="0" conaffinity="0"/>
        <geom type="mesh" mesh="part_pad_right" pos="{pad_r_off}" material="cobalt" contype="0" conaffinity="0"/>
        <geom type="mesh" mesh="part_strap_right" pos="{str_r_off}" material="navy" contype="0" conaffinity="0"/>
        {accent_r}
{dimples_r}
      </body>
    </body>
{cam_xml}
  </worldbody>
</mujoco>
"""

    lever_mm = round(GRIPPER_GEOM.lever_arm_m * 1000.0, 1)

    # 1. Assembled 2x2 studio sheet (1200x840)
    m_asm = mujoco.MjModel.from_xml_string(_build_xml(exploded=False))
    d_asm = mujoco.MjData(m_asm)
    mujoco.mj_forward(m_asm, d_asm)
    r_asm = mujoco.Renderer(m_asm, height=380, width=580)
    sheet = Image.new("RGB", (1200, 840), (244, 247, 252))
    draw = ImageDraw.Draw(sheet)
    draw.rectangle([(0, 0), (1200, 56)], fill=(15, 23, 42))
    draw.text(
        (24, 15),
        f"UMI-F3 蓝白铰链手持夹爪 · 整机装配图 (黄线 = {lever_mm} mm 杠杆臂：视觉仓 SLAM → 指尖)",
        fill=(248, 250, 252),
        font=load_font(18),
    )
    tiles = [
        (16, 68, "hero", "3/4 主视角 (珍珠白外壳 + 钴蓝触觉指垫 + 深海蓝指套)"),
        (604, 68, "side", f"侧面轮廓 (后置圆柱铰链 + {lever_mm} mm 杠杆臂)"),
        (16, 456, "top", "俯视视图 (水平对称剪刀开合 · 最大 130°)"),
        (604, 456, "wrist", "顶部广角 RGB 腕部相机第一视角 (FOV 82°)"),
    ]
    try:
        for x, y, cname, title in tiles:
            r_asm.update_scene(d_asm, camera=cname)
            arr = r_asm.render().copy()
            sheet.paste(Image.fromarray(arr), (x, y))
            draw.rectangle([(x, y), (x + 580, y + 28)], fill=(15, 23, 42))
            draw.text((x + 10, y + 6), title, fill=(242, 246, 252), font=load_font(13))
            draw.rectangle([(x, y), (x + 579, y + 379)], outline=(203, 213, 225), width=1)
    finally:
        r_asm.close()
    asm_path = mdir / "gripper_assembled.png"
    sheet.save(str(asm_path))

    # 2. Exploded parts showcase (1200x680)
    m_exp = mujoco.MjModel.from_xml_string(_build_xml(exploded=True))
    d_exp = mujoco.MjData(m_exp)
    mujoco.mj_forward(m_exp, d_exp)
    r_exp = mujoco.Renderer(m_exp, height=560, width=820)
    try:
        r_exp.update_scene(d_exp, camera="exp")
        exp_arr = r_exp.render().copy()
    finally:
        r_exp.close()

    exp_img = Image.new("RGB", (1200, 680), (244, 247, 252))
    de = ImageDraw.Draw(exp_img)
    de.rectangle([(0, 0), (1200, 62)], fill=(15, 23, 42))
    de.text(
        (24, 17),
        "UMI-F3 蓝白铰链手持夹爪 · 零件爆炸图 (9 个封闭实体水密网格)",
        fill=(248, 250, 252),
        font=load_font(19),
    )
    exp_img.paste(Image.fromarray(exp_arr), (20, 88))
    de.rectangle([(20, 88), (840, 648)], outline=(203, 213, 225), width=2)

    de.rounded_rectangle([(862, 88), (1180, 648)], radius=10, fill=(255, 255, 255), outline=(203, 213, 225), width=2)
    de.text((884, 108), "蓝白配色零件清单 (单位 mm)", fill=(15, 23, 42), font=load_font(16))
    items = [
        ("倒 Y 形三目视觉仓 ×1", "珍珠白 · 顶部广角 + 双路 SLAM", (237, 242, 250)),
        ("阶梯镜头环 ×3", "冷钛灰 · 1 RGB + 2 SLAM 镜筒", (56, 69, 87)),
        ("后置圆柱铰链轴座 ×1", "冷钛灰 · Ø28 mm，支持 130° 开合", (56, 69, 87)),
        ("剪刀式夹爪臂 ×2", "珍珠白 · 倒角收窄双臂", (237, 242, 250)),
        ("弧面触觉指垫 ×2", "钴蓝 · 凹弧贴合 + 双排圆点纹", (36, 112, 235)),
        ("魔术贴指套 ×2", "深海蓝 · 左拇指 / 右食中指", (28, 48, 89)),
    ]
    yy = 152
    for title, desc, col in items:
        de.rounded_rectangle([(884, yy + 2), (904, yy + 22)], radius=4, fill=col, outline=(148, 163, 184), width=1)
        de.text((916, yy), title, fill=(15, 23, 42), font=load_font(14))
        de.text((916, yy + 22), desc, fill=(82, 96, 117), font=load_font(12))
        yy += 66

    de.rounded_rectangle([(884, 560), (1158, 626)], radius=8, fill=(219, 234, 254), outline=(147, 197, 253), width=1)
    de.text((898, 572), "为什么 2° 倾斜会插歪？", fill=(30, 64, 175), font=load_font(13))
    swing_mm = round(lever_mm * math.sin(math.radians(2.0)), 1)
    de.text((898, 594), f"2° × {lever_mm} mm ≈ {swing_mm} mm 甩尾", fill=(15, 23, 42), font=load_font(12))

    exp_path = mdir / "gripper_exploded.png"
    exp_img.save(str(exp_path))
    return {"assembled": str(asm_path), "exploded": str(exp_path)}


if __name__ == "__main__":
    generate_gripper_parts()
    res = render_gripper_showcases()
    print(f"Rendered showcases: {res}")
