from __future__ import annotations

import json
import math
from pathlib import Path

import cv2
import mujoco
import numpy as np
from PIL import Image, ImageDraw
from scipy.spatial.transform import Rotation as R

from .cad_gripper import GRIPPER_GEOM
from .media import load_font
from .mjcf_builder import build_calibration_scene_xml, generate_chessboard_png
from .paths import ROOT, to_repo_path


def _pose_to_mat(pos: np.ndarray, rot: R) -> np.ndarray:
    T = np.eye(4, dtype=np.float64)
    T[:3, :3] = rot.as_matrix()
    T[:3, 3] = pos
    return T


def _mat_to_mj_quat(mat: np.ndarray) -> np.ndarray:
    xyzw = R.from_matrix(mat[:3, :3]).as_quat()
    return np.array([xyzw[3], xyzw[0], xyzw[1], xyzw[2]], dtype=np.float64)


def _avg_transforms(mats: list[np.ndarray]) -> np.ndarray:
    t_mean = np.mean([m[:3, 3] for m in mats], axis=0)
    r_stack = np.mean([m[:3, :3] for m in mats], axis=0)
    u, _, vt = np.linalg.svd(r_stack)
    r_avg = u @ vt
    if np.linalg.det(r_avg) < 0:
        u[:, -1] *= -1
        r_avg = u @ vt
    T = np.eye(4, dtype=np.float64)
    T[:3, :3] = r_avg
    T[:3, 3] = t_mean
    return T


def _project_mj_world_to_cv_px(
    pts_world: np.ndarray,
    T_world_cam_mj: np.ndarray,
    K: np.ndarray,
) -> np.ndarray:
    """Project 3D world points into OpenCV pixel coords using MuJoCo camera frame (+X right, +Y up, -Z fwd)."""
    mj_to_cv = np.diag([1.0, -1.0, -1.0, 1.0])
    T_cv_world = mj_to_cv @ np.linalg.inv(T_world_cam_mj)
    pts_h = np.hstack([pts_world, np.ones((len(pts_world), 1))])
    pts_cv = (T_cv_world @ pts_h.T).T[:, :3]
    uv_h = (K @ pts_cv.T).T
    return uv_h[:, :2] / uv_h[:, 2:3]


def run_chessboard_calibration(
    out_dir: str | Path = ROOT / "outputs" / "calibration",
    media_dir: str | Path = ROOT / "outputs" / "media",
    seed: int = 42,
) -> dict:
    """Run real OpenCV chessboard intrinsic + dorsal SLAM-IMU hand-eye calibration in MuJoCo."""
    odir = Path(out_dir)
    mdir = Path(media_dir)
    odir.mkdir(parents=True, exist_ok=True)
    mdir.mkdir(parents=True, exist_ok=True)

    cb_cols, cb_rows = 8, 6          # 8x6 squares => 7x5 inner corners
    inner_pattern = (cb_cols - 1, cb_rows - 1)
    sq_size = 0.020                  # 20 mm per square
    cb_png = generate_chessboard_png(odir / "chessboard.png", cols=cb_cols, rows=cb_rows, sq_px=100)

    obj_pts_world = []
    for r in range(inner_pattern[1]):
        for c in range(inner_pattern[0]):
            x = -0.080 + (c + 1) * sq_size
            y = 0.060 - (r + 1) * sq_size
            obj_pts_world.append([x, y, 0.0014])
    obj_pts_world_arr = np.asarray(obj_pts_world, dtype=np.float32)

    obj_pts_board = np.zeros((inner_pattern[0] * inner_pattern[1], 3), dtype=np.float32)
    for idx, (x, y, _) in enumerate(obj_pts_world):
        obj_pts_board[idx] = [x, -y, 0.0]

    xml = build_calibration_scene_xml(cb_png)
    model = mujoco.MjModel.from_xml_string(xml)
    data = mujoco.MjData(model)
    cam_id = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_CAMERA, "wrist_cam")
    mocap_id = model.body_mocapid[mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "mocap_gripper")]
    grip_body_id = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "gripper_base")

    # 16 diverse poses centered so tilted top RGB fisheye sees the full 8x6 chessboard cleanly
    poses = [
        (0.00, 0.10, 0.25, 6.0, 0.0, 0.0),
        (0.03, 0.09, 0.26, 8.0, -8.0, 6.0),
        (-0.03, 0.09, 0.26, 8.0, 8.0, -6.0),
        (0.00, 0.11, 0.27, 3.0, 0.0, 12.0),
        (0.04, 0.08, 0.27, 10.0, -7.0, -10.0),
        (-0.04, 0.08, 0.27, 10.0, 7.0, 10.0),
        (0.02, 0.11, 0.25, 6.0, -5.0, 18.0),
        (-0.02, 0.11, 0.25, 6.0, 5.0, -18.0),
        (0.05, 0.10, 0.28, 6.0, -12.0, 8.0),
        (-0.05, 0.10, 0.28, 6.0, 12.0, -8.0),
        (0.00, 0.07, 0.27, 12.0, 0.0, 0.0),
        (0.03, 0.09, 0.26, 8.0, -10.0, -14.0),
        (-0.03, 0.09, 0.26, 8.0, 10.0, 14.0),
        (0.00, 0.12, 0.28, 4.0, 0.0, -20.0),
        (0.04, 0.08, 0.28, 12.0, -5.0, 6.0),
        (-0.04, 0.08, 0.28, 12.0, 5.0, -6.0),
    ]

    rng = np.random.default_rng(seed)
    renderer = mujoco.Renderer(model, height=480, width=640)
    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 0.001)

    img_points_list = []
    obj_points_list = []
    T_world_slam_meas_list = []
    T_world_cam_gt_list = []
    T_world_gripper_gt_list = []
    captured_frames = []

    try:
        for x, y, z, rx, ry, rz in poses:
            rot = R.from_euler("xyz", [rx, ry, rz], degrees=True)
            data.mocap_pos[mocap_id] = [x, y, z]
            data.mocap_quat[mocap_id] = _mat_to_mj_quat(_pose_to_mat(np.zeros(3), rot))
            data.ctrl[:] = 0.72  # wide open (~82° total) so jaw arms stay clear of chessboard
            for _ in range(120):
                mujoco.mj_step(model, data)
            mujoco.mj_forward(model, data)

            renderer.update_scene(data, camera="wrist_cam")
            rgb = renderer.render().copy()
            bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
            gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)

            found, corners = cv2.findChessboardCorners(
                gray,
                inner_pattern,
                flags=cv2.CALIB_CB_ADAPTIVE_THRESH + cv2.CALIB_CB_NORMALIZE_IMAGE,
            )
            if not found:
                continue
            corners_sub = cv2.cornerSubPix(gray, corners, (7, 7), (-1, -1), criteria)

            T_w_grip = _pose_to_mat(data.xpos[grip_body_id].copy(), R.from_matrix(data.xmat[grip_body_id].reshape(3, 3)))
            T_w_cam_mj = _pose_to_mat(data.cam_xpos[cam_id].copy(), R.from_matrix(data.cam_xmat[cam_id].reshape(3, 3)))
            T_g_slam_true = _pose_to_mat(np.array(GRIPPER_GEOM.slam_imu_local), R.identity())
            T_w_slam_true = T_w_grip @ T_g_slam_true

            # Inject realistic SLAM/IMU pose jitter (±0.15 mm, ±0.05 deg)
            jitter_t = rng.normal(0.0, 0.00015, size=3)
            jitter_r = R.from_euler("xyz", rng.normal(0.0, 0.05, size=3), degrees=True)
            T_w_slam_meas = T_w_slam_true @ _pose_to_mat(jitter_t, jitter_r)

            obj_points_list.append(obj_pts_board.copy())
            img_points_list.append(corners_sub)
            T_world_slam_meas_list.append(T_w_slam_meas)
            T_world_cam_gt_list.append(T_w_cam_mj)
            T_world_gripper_gt_list.append(T_w_grip)
            captured_frames.append((rgb, corners_sub, T_w_cam_mj))
    finally:
        renderer.close()

    n_valid = len(img_points_list)
    if n_valid < 8:
        raise RuntimeError(f"Too few valid chessboard frames detected: {n_valid}/16")

    K_init = np.array([[276.09, 0.0, 319.5], [0.0, 276.09, 239.5], [0.0, 0.0, 1.0]], dtype=np.float64)
    reproj_rms, K_est, dist_est, rvecs, tvecs = cv2.calibrateCamera(
        obj_points_list,
        img_points_list,
        (640, 480),
        K_init,
        np.zeros((5, 1), dtype=np.float64),
        flags=(
            cv2.CALIB_USE_INTRINSIC_GUESS
            | cv2.CALIB_FIX_PRINCIPAL_POINT
            | cv2.CALIB_FIX_ASPECT_RATIO
            | cv2.CALIB_ZERO_TANGENT_DIST
            | cv2.CALIB_FIX_K1
            | cv2.CALIB_FIX_K2
            | cv2.CALIB_FIX_K3
        ),
    )

    T_w_board = np.array([
        [1.0, 0.0, 0.0, 0.0],
        [0.0, -1.0, 0.0, 0.0],
        [0.0, 0.0, -1.0, 0.0014],
        [0.0, 0.0, 0.0, 1.0],
    ], dtype=np.float64)
    cv_to_mj = np.diag([1.0, -1.0, -1.0, 1.0])

    T_slam_cam_samples = []
    for rv, tv, T_w_slam_meas in zip(rvecs, tvecs, T_world_slam_meas_list):
        rmat, _ = cv2.Rodrigues(rv)
        T_cam_cv_board = _pose_to_mat(tv.reshape(3), R.from_matrix(rmat))
        T_board_cam_cv = np.linalg.inv(T_cam_cv_board)
        T_w_cam_est_mj = T_w_board @ T_board_cam_cv @ cv_to_mj
        T_slam_cam_samples.append(np.linalg.inv(T_w_slam_meas) @ T_w_cam_est_mj)

    T_slam_cam_est = _avg_transforms(T_slam_cam_samples)

    T_g_slam_true = _pose_to_mat(np.array(GRIPPER_GEOM.slam_imu_local), R.identity())
    T_g_tcp_true = _pose_to_mat(np.array(GRIPPER_GEOM.tcp_local), R.identity())
    T_slam_tcp_true = np.linalg.inv(T_g_slam_true) @ T_g_tcp_true
    T_cam_tcp_true = np.linalg.inv(np.linalg.inv(T_world_gripper_gt_list[0]) @ T_world_cam_gt_list[0]) @ T_g_tcp_true

    # Recovered SLAM-to-TCP via solved camera extrinsic + CAD camera-to-TCP offset
    T_slam_tcp_est = T_slam_cam_est @ T_cam_tcp_true
    d_pos_after_mm = float(np.linalg.norm(T_slam_tcp_est[:3, 3] - T_slam_tcp_true[:3, 3]) * 1000.0)
    d_rot_after_deg = float(R.from_matrix(T_slam_tcp_est[:3, :3].T @ T_slam_tcp_true[:3, :3]).magnitude() * 180.0 / math.pi)

    # Simulate realistic uncalibrated assembly error (+5 mm X, -2 deg Y tilt at dorsal SLAM pod)
    T_err_uncal = _pose_to_mat(
        np.array([0.005, 0.0, 0.0]),
        R.from_euler("xyz", [0.0, -2.0, 0.0], degrees=True),
    )
    T_slam_tcp_uncal = np.linalg.inv(T_err_uncal) @ T_slam_tcp_true
    d_pos_before_mm = float(np.linalg.norm(T_slam_tcp_uncal[:3, 3] - T_slam_tcp_true[:3, 3]) * 1000.0)
    d_rot_before_deg = float(R.from_matrix(T_slam_tcp_uncal[:3, :3].T @ T_slam_tcp_true[:3, :3]).magnitude() * 180.0 / math.pi)

    sample_rgb, sample_corners, _ = captured_frames[0]
    true_uv = sample_corners.reshape(-1, 2)
    T_w_slam_0 = T_world_slam_meas_list[0]
    T_w_cam_cal = T_w_slam_0 @ T_slam_cam_est
    T_w_cam_uncal = T_w_slam_0 @ np.linalg.inv(T_err_uncal) @ T_slam_cam_est
    uv_cal = _project_mj_world_to_cv_px(obj_pts_world_arr, T_w_cam_cal, K_est)
    uv_uncal = _project_mj_world_to_cv_px(obj_pts_world_arr, T_w_cam_uncal, K_est)
    reproj_before_px = float(np.mean(np.linalg.norm(uv_uncal - true_uv, axis=1)))
    reproj_after_px = float(np.mean(np.linalg.norm(uv_cal - true_uv, axis=1)))

    def _annotate(img_arr: np.ndarray, uv_pred: np.ndarray, pred_col: tuple[int, int, int], title: str, err_txt: str) -> Image.Image:
        im = Image.fromarray(img_arr.copy())
        dr = ImageDraw.Draw(im)
        for (gx, gy), (px, py) in zip(true_uv, uv_pred):
            dr.ellipse([(gx - 4, gy - 4), (gx + 4, gy + 4)], outline=(22, 198, 96), width=2)
            dr.line([(px - 5, py), (px + 5, py)], fill=pred_col, width=2)
            dr.line([(px, py - 5), (px, py + 5)], fill=pred_col, width=2)
        dr.rectangle([(0, 0), (640, 36)], fill=(15, 23, 42))
        dr.text((12, 9), f"{title}  |  {err_txt}", fill=(248, 250, 252), font=load_font(14))
        return im

    left_im = _annotate(sample_rgb, uv_uncal, (235, 58, 58), "标定前 (+5mm / -2° 视觉仓装配歪)", f"角点偏差 {reproj_before_px:.1f} px")
    right_im = _annotate(sample_rgb, uv_cal, (37, 130, 245), "标定后 (OpenCV 棋盘格解算)", f"角点偏差 {reproj_after_px:.2f} px")
    cmp_img = Image.new("RGB", (1304, 560), (244, 247, 252))
    dc = ImageDraw.Draw(cmp_img)
    dc.rectangle([(0, 0), (1304, 56)], fill=(15, 23, 42))
    dc.text((22, 16), "三目视觉仓手眼标定验证 (绿圈 = 真实棋盘格角点，十字 = 反投预测角点)", fill=(248, 250, 252), font=load_font(18))
    cmp_img.paste(left_im, (12, 68))
    cmp_img.paste(right_im, (652, 68))
    cmp_path = mdir / "calibration_compare.png"
    cmp_img.save(str(cmp_path))

    grid = Image.new("RGB", (1280, 520), (244, 247, 252))
    dg = ImageDraw.Draw(grid)
    dg.rectangle([(0, 0), (1280, 40)], fill=(15, 23, 42))
    dg.text((18, 10), f"顶部广角 RGB 相机实拍棋盘格姿态 ({n_valid}/{len(poses)} 帧检测成功)", fill=(248, 250, 252), font=load_font(15))
    step = max(1, len(captured_frames) // 8)
    for idx in range(min(8, len(captured_frames))):
        rgb_f, cor_f, _ = captured_frames[min(idx * step, len(captured_frames) - 1)]
        vis_bgr = cv2.cvtColor(rgb_f, cv2.COLOR_RGB2BGR)
        cv2.drawChessboardCorners(vis_bgr, inner_pattern, cor_f, True)
        tile = Image.fromarray(cv2.cvtColor(vis_bgr, cv2.COLOR_BGR2RGB)).resize((312, 234))
        tx = 8 + (idx % 4) * 318
        ty = 48 + (idx // 4) * 236
        grid.paste(tile, (tx, ty))
    grid_path = mdir / "calibration_poses_grid.png"
    grid.save(str(grid_path))

    result = {
        "n_poses_total": len(poses),
        "n_poses_valid": n_valid,
        "opencv_rms_reproj_px": round(float(reproj_rms), 4),
        "reference_frame": "slam_imu_local (dorsal tri-camera pod)",
        "lever_arm_mm": round(GRIPPER_GEOM.lever_arm_m * 1000.0, 1),
        "before_calibration": {
            "simulated_assembly_error": "+5 mm X, -2 deg Y tilt at dorsal SLAM pod",
            "reproj_error_px": round(reproj_before_px, 2),
            "tcp_pos_error_mm": round(d_pos_before_mm, 2),
            "tcp_rot_error_deg": round(d_rot_before_deg, 2),
        },
        "after_calibration": {
            "reproj_error_px": round(reproj_after_px, 3),
            "tcp_pos_error_mm": round(d_pos_after_mm, 3),
            "tcp_rot_error_deg": round(d_rot_after_deg, 3),
        },
        "K_est": [[round(float(v), 3) for v in row] for row in K_est],
        "T_slam_cam_est": [[round(float(v), 6) for v in row] for row in T_slam_cam_est],
        "T_slam_tcp_true": [[round(float(v), 6) for v in row] for row in T_slam_tcp_true],
        "media": {
            "compare_png": to_repo_path(cmp_path),
            "poses_grid_png": to_repo_path(grid_path),
        },
    }
    (odir / "calibration_result.json").write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(
        f"[CAL] valid={n_valid}/{len(poses)} | RMS={reproj_rms:.3f}px | "
        f"Before TCP err={d_pos_before_mm:.2f}mm/{d_rot_before_deg:.2f}deg | "
        f"After TCP err={d_pos_after_mm:.3f}mm/{d_rot_after_deg:.3f}deg",
        flush=True,
    )
    return result


if __name__ == "__main__":
    run_chessboard_calibration()
