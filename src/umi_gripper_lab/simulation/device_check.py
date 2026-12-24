"""Morning check-in of one device: chessboard reprojection plus fingertip touch-off.

The two checks watch different links of the chain:

* chessboard : camera <-> SLAM (both live inside the pod)
* touch-off  : SLAM   <-> fingertip TCP (pod <-> jaws)
"""
from __future__ import annotations

import cv2
import mujoco
import numpy as np
from scipy.spatial.transform import Rotation as R

from ..calibration import _project_mj_world_to_cv_px
from ..mjcf_builder import build_calibration_scene_xml, generate_chessboard_png
from ..paths import ROOT
from .episode import SLAM_JITTER_DEG, SLAM_JITTER_M, T_G_SLAM, T_G_TCP, T_SLAM_TCP, DeviceState, pod_displacement, se3

BOARD_VIEWS = [
    (0.00, 0.10, 0.25, 6.0, 0.0, 0.0), (0.03, 0.09, 0.26, 8.0, -8.0, 6.0), (-0.03, 0.09, 0.26, 8.0, 8.0, -6.0),
    (0.00, 0.11, 0.27, 3.0, 0.0, 12.0), (0.04, 0.08, 0.27, 10.0, -7.0, -10.0), (-0.04, 0.08, 0.27, 10.0, 7.0, 10.0),
    (0.00, 0.07, 0.27, 12.0, 0.0, 0.0), (0.00, 0.12, 0.28, 4.0, 0.0, -20.0),
]
K = np.array([[276.09, 0.0, 319.5], [0.0, 276.09, 239.5], [0.0, 0.0, 1.0]])
PATTERN = (7, 5)


def _board_corners() -> np.ndarray:
    return np.array([[-0.080 + (c + 1) * 0.02, 0.060 - (r + 1) * 0.02, 0.0014] for r in range(PATTERN[1]) for c in range(PATTERN[0])])


def _jitter(rng: np.random.Generator) -> np.ndarray:
    return se3(rng.normal(0, SLAM_JITTER_M, 3), R.from_euler("xyz", rng.normal(0, SLAM_JITTER_DEG, 3), degrees=True))


def chessboard_reproj_px(dev: DeviceState, seed: int = 0, use_nominal: bool = True) -> float:
    """Render the board through the device's real camera pose, detect corners with OpenCV and
    compare them with where the *stored* camera<->SLAM extrinsic says they should be."""
    rng = np.random.default_rng(seed)
    png = ROOT / "outputs" / "calibration" / "chessboard.png"
    if not png.exists():
        generate_chessboard_png(png)
    m = mujoco.MjModel.from_xml_string(build_calibration_scene_xml(png))
    d = mujoco.MjData(m)
    cam = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_CAMERA, "wrist_cam")
    grip = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, "gripper_base")
    mocap = m.body_mocapid[mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, "mocap_gripper")]
    q = m.cam_quat[cam]
    T_g_cam = se3(m.cam_pos[cam].copy(), R.from_quat([q[1], q[2], q[3], q[0]]))
    D = pod_displacement(dev)
    T_loose = se3([dev.cam_tx_mm / 1000.0, 0, 0], R.from_euler("y", dev.cam_tilt_deg, degrees=True))
    T_actual = T_G_SLAM @ D @ np.linalg.inv(T_G_SLAM) @ T_g_cam @ T_loose
    aq = R.from_matrix(T_actual[:3, :3]).as_quat()
    m.cam_pos[cam], m.cam_quat[cam] = T_actual[:3, 3], [aq[3], aq[0], aq[1], aq[2]]
    ren = mujoco.Renderer(m, height=480, width=640)
    crit = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 0.001)
    errs = []
    try:
        for x, y, z, rx, ry, rz in BOARD_VIEWS:
            r = R.from_euler("xyz", [rx, ry, rz], degrees=True).as_quat()
            d.mocap_pos[mocap], d.mocap_quat[mocap] = [x, y, z], [r[3], r[0], r[1], r[2]]
            d.ctrl[:] = 0.72
            for _ in range(120):
                mujoco.mj_step(m, d)
            mujoco.mj_forward(m, d)
            ren.update_scene(d, camera="wrist_cam")
            gray = cv2.cvtColor(ren.render(), cv2.COLOR_RGB2GRAY)
            ok, corners = cv2.findChessboardCorners(gray, PATTERN, flags=cv2.CALIB_CB_ADAPTIVE_THRESH + cv2.CALIB_CB_NORMALIZE_IMAGE)
            if not ok:
                continue
            uv = cv2.cornerSubPix(gray, corners, (7, 7), (-1, -1), crit).reshape(-1, 2)
            T_w_g = se3(d.xpos[grip].copy(), R.from_matrix(d.xmat[grip].reshape(3, 3)))
            T_w_slam_meas = T_w_g @ T_G_SLAM @ D @ _jitter(rng)
            T_w_cam_pred = T_w_slam_meas @ np.linalg.inv(T_G_SLAM) @ T_g_cam
            pred = _project_mj_world_to_cv_px(_board_corners(), T_w_cam_pred, K)
            e = np.linalg.norm(pred - uv, axis=1).mean()
            errs.append(min(e, np.linalg.norm(pred - uv[::-1], axis=1).mean()))
    finally:
        ren.close()
    if len(errs) < 4:
        raise RuntimeError(f"Only {len(errs)} board views detected")
    return float(np.mean(errs))


def tcp_touch_mm(dev: DeviceState, seed: int = 0, n: int = 8, touch_noise_mm: float = 0.2) -> float:
    """Put the fingertip on a fixed reference point from n directions; mean distance between
    the point and the fingertip position computed from the SLAM pose and stored lever arm."""
    rng = np.random.default_rng(seed + 1000)
    ref = np.array([0.05, 0.02, 0.03])
    D = pod_displacement(dev)
    errs = []
    for i in range(n):
        rot = R.from_euler("xyz", [22.0 * np.cos(2 * np.pi * i / n), 22.0 * np.sin(2 * np.pi * i / n), 45.0 * i], degrees=True)
        tip = ref + rng.normal(0, touch_noise_mm / 1000.0 / np.sqrt(3), 3)
        T_w_g = se3(tip, rot) @ np.linalg.inv(se3(T_G_TCP[:3, 3]))
        T_w_slam_meas = T_w_g @ T_G_SLAM @ D @ _jitter(rng)
        errs.append(np.linalg.norm((T_w_slam_meas @ T_SLAM_TCP)[:3, 3] - ref) * 1000.0)
    return float(np.mean(errs))
