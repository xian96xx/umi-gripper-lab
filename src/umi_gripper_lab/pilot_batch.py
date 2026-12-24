from __future__ import annotations

import json
import math
from pathlib import Path

import imageio.v3 as iio
import mujoco
import numpy as np
from PIL import Image, ImageDraw
from scipy.spatial.transform import Rotation as R

from .cad_gripper import GRIPPER_GEOM, ROOT, load_font
from .mjcf_builder import build_task_scene_xml
from .sim_collect import _eval_task_outcome, _rot_to_mj_quat, _smoothstep, _task_waypoints

# Shared pilot batch constants (synthetic supplier pilot)
UNIT_PRICE_YUAN = 8.0
DAILY_DEVICE_QUOTA = 200

TASK_META: dict[str, dict[str, str]] = {
    "cup_pick_place": {"name_zh": "抓水杯放托盘", "level_zh": "宽松", "clearance_zh": "宽裕 (>20 mm)"},
    "bottle_to_bin": {"name_zh": "水瓶入收纳盒", "level_zh": "中等", "clearance_zh": "适中 (~15 mm)"},
    "block_to_tray": {"name_zh": "物料块入分格", "level_zh": "中偏严", "clearance_zh": "含隔板 (~12 mm)"},
    "peg_in_hole": {"name_zh": "圆销插孔", "level_zh": "高精密", "clearance_zh": "极窄 (3 mm)"},
}

SUPPLIERS: dict[str, dict[str, str]] = {
    "SUP-A": {"name_zh": "华东 A 组", "region_zh": "华东试采点"},
    "SUP-B": {"name_zh": "华南 B 组", "region_zh": "华南试采点"},
}

DEVICES: dict[str, dict] = {
    "UMI-F3-01": {
        "device_id": "UMI-F3-01",
        "supplier_id": "SUP-A",
        "calib_reproj_px": 0.31,
        "tx_mm": 0.0,
        "rot_y_deg": 0.0,
        "sync_offset_ms": 4.2,
        "encoder_ok": True,
        "calib_status_zh": "入场标定正常",
    },
    "UMI-F3-02": {
        "device_id": "UMI-F3-02",
        "supplier_id": "SUP-B",
        "calib_reproj_px": 0.38,
        "tx_mm": 0.0,
        "rot_y_deg": 0.0,
        "sync_offset_ms": 6.1,
        "encoder_ok": True,
        "calib_status_zh": "入场标定正常",
    },
    "UMI-F3-03": {
        "device_id": "UMI-F3-03",
        "supplier_id": "SUP-A",
        "calib_reproj_px": 13.80,
        "tx_mm": 5.0,
        "rot_y_deg": -2.0,
        "sync_offset_ms": 5.0,
        "encoder_ok": True,
        "calib_status_zh": "视觉仓磕歪 (+5mm / -2°)",
    },
    "UMI-F3-04": {
        "device_id": "UMI-F3-04",
        "supplier_id": "SUP-B",
        "calib_reproj_px": 0.35,
        "tx_mm": 0.0,
        "rot_y_deg": 0.0,
        "sync_offset_ms": 68.0,
        "encoder_ok": False,
        "calib_status_zh": "标定正常，固件时钟漂移 & 磁编卡滞",
    },
}

OPERATORS: dict[str, dict[str, str]] = {
    "OP-A1": {"name_zh": "陈工", "supplier_id": "SUP-A", "level_zh": "熟手"},
    "OP-A2": {"name_zh": "林工", "supplier_id": "SUP-A", "level_zh": "熟手"},
    "OP-B1": {"name_zh": "周工", "supplier_id": "SUP-B", "level_zh": "熟手"},
    "OP-B2": {"name_zh": "李工", "supplier_id": "SUP-B", "level_zh": "新手"},
}

# 30 full-pipeline pilot batch entries:
# 15 healthy | 5 device calibration drift (UMI-F3-03) | 4 operator faults (OP-B2) | 6 pipeline/firmware faults (UMI-F3-04)
BATCH_SPEC: list[tuple[str, str, str, str, str]] = [
    # --- Healthy UMI-F3-01 (SUP-A) ---
    ("S-01", "cup_pick_place", "UMI-F3-01", "OP-A1", "normal"),
    ("S-02", "bottle_to_bin",  "UMI-F3-01", "OP-A1", "normal"),
    ("S-03", "block_to_tray",  "UMI-F3-01", "OP-A1", "normal"),
    ("S-04", "peg_in_hole",    "UMI-F3-01", "OP-A1", "normal"),
    ("S-05", "cup_pick_place", "UMI-F3-01", "OP-A2", "normal"),
    ("S-06", "bottle_to_bin",  "UMI-F3-01", "OP-A2", "normal"),
    ("S-07", "block_to_tray",  "UMI-F3-01", "OP-A2", "normal"),
    ("S-08", "peg_in_hole",    "UMI-F3-01", "OP-A2", "normal"),
    # --- Healthy UMI-F3-02 (SUP-B) ---
    ("S-09", "cup_pick_place", "UMI-F3-02", "OP-B1", "normal"),
    ("S-10", "bottle_to_bin",  "UMI-F3-02", "OP-B1", "normal"),
    ("S-11", "block_to_tray",  "UMI-F3-02", "OP-B1", "normal"),
    ("S-12", "peg_in_hole",    "UMI-F3-02", "OP-B1", "normal"),
    ("S-13", "cup_pick_place", "UMI-F3-02", "OP-B2", "normal"),
    ("S-14", "bottle_to_bin",  "UMI-F3-02", "OP-B2", "normal"),
    ("S-15", "block_to_tray",  "UMI-F3-02", "OP-B1", "normal"),
    # --- Device Calibration Drift: UMI-F3-03 (+5mm / -2 deg) across BOTH veterans ---
    ("S-16", "cup_pick_place", "UMI-F3-03", "OP-A1", "device_drift"),
    ("S-17", "bottle_to_bin",  "UMI-F3-03", "OP-A2", "device_drift"),
    ("S-18", "block_to_tray",  "UMI-F3-03", "OP-A1", "device_drift"),
    ("S-19", "peg_in_hole",    "UMI-F3-03", "OP-A1", "device_drift"),
    ("S-20", "peg_in_hole",    "UMI-F3-03", "OP-A2", "device_drift"),
    # --- Operator Faults: OP-B2 novice on HEALTHY UMI-F3-02 ---
    ("S-21", "cup_pick_place", "UMI-F3-02", "OP-B2", "early_release"),
    ("S-22", "bottle_to_bin",  "UMI-F3-02", "OP-B2", "early_release"),
    ("S-23", "block_to_tray",  "UMI-F3-02", "OP-B2", "motion_jerk"),
    ("S-24", "peg_in_hole",    "UMI-F3-02", "OP-B2", "cam_occluded"),
    # --- Pipeline / Firmware Faults: UMI-F3-04 (sync drift + stuck hinge encoder) ---
    ("S-25", "bottle_to_bin",  "UMI-F3-04", "OP-B1", "sync_drift"),
    ("S-26", "block_to_tray",  "UMI-F3-04", "OP-B1", "sync_drift"),
    ("S-27", "peg_in_hole",    "UMI-F3-04", "OP-B1", "sync_drift"),
    ("S-28", "cup_pick_place", "UMI-F3-04", "OP-B1", "stuck_encoder"),
    ("S-29", "bottle_to_bin",  "UMI-F3-04", "OP-B1", "stuck_encoder"),
    ("S-30", "block_to_tray",  "UMI-F3-04", "OP-B1", "stuck_encoder"),
]


def _pose_to_mat(pos: np.ndarray, rot: R) -> np.ndarray:
    T = np.eye(4, dtype=np.float64)
    T[:3, :3] = rot.as_matrix()
    T[:3, 3] = pos
    return T


def _mj_quat_to_rot(q_wxyz: np.ndarray) -> R:
    return R.from_quat([q_wxyz[1], q_wxyz[2], q_wxyz[3], q_wxyz[0]])


def _mat_to_mj_quat(mat: np.ndarray) -> np.ndarray:
    q = R.from_matrix(mat[:3, :3]).as_quat()
    return np.array([q[3], q[0], q[1], q[2]], dtype=np.float64)


def _dark_occlusion_ratio(rgb: np.ndarray) -> float:
    gray = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    return float(np.mean(gray < 38.0))


def _waypoints_for_fault(task_name: str, fault_mode: str) -> list[tuple[np.ndarray, float, float]]:
    wps = [(p.copy(), float(a), float(d)) for p, a, d in _task_waypoints(task_name)]
    if fault_mode == "early_release":
        open_rad = wps[0][1]
        if len(wps) >= 6:
            p_mid = wps[4][0].copy()
            p_mid[0] = 0.03
            p_mid[2] = 0.155
            wps[4] = (p_mid, open_rad, 0.55)
            wps[5] = (wps[5][0].copy(), open_rad, 0.45)
    elif fault_mode == "motion_jerk":
        if len(wps) >= 5:
            wps[3] = (wps[3][0].copy(), wps[3][1], 0.20)
            wps[4] = (wps[4][0].copy(), wps[4][1], 0.24)
    return wps


def _run_collect_and_replay(
    task_name: str,
    fault_mode: str,
    dev: dict,
    record_video: bool,
    collect_mp4: Path | None,
    replay_mp4: Path | None,
) -> dict:
    occlude = fault_mode == "cam_occluded"
    wps = _waypoints_for_fault(task_name, fault_mode)
    tcp_offset = np.array(GRIPPER_GEOM.tcp_local, dtype=np.float64)
    init_grip = wps[0][0] - tcp_offset

    # 1. Handheld collection phase
    xml_c = build_task_scene_xml(task_name, robot_mode=False, init_pos=tuple(init_grip.tolist()), occlude_cam=occlude)
    m_c = mujoco.MjModel.from_xml_string(xml_c)
    d_c = mujoco.MjData(m_c)
    mocap_c = m_c.body_mocapid[mujoco.mj_name2id(m_c, mujoco.mjtObj.mjOBJ_BODY, "mocap_gripper")]
    grip_bid = mujoco.mj_name2id(m_c, mujoco.mjtObj.mjOBJ_BODY, "gripper_base")
    site_slam = mujoco.mj_name2id(m_c, mujoco.mjtObj.mjOBJ_SITE, "slam_site")

    d_c.mocap_pos[mocap_c] = init_grip
    d_c.mocap_quat[mocap_c] = np.array([1.0, 0.0, 0.0, 0.0])
    d_c.ctrl[:] = wps[0][1]
    for _ in range(80):
        mujoco.mj_step(m_c, d_c)

    dt = float(m_c.opt.timestep)
    rec_every = max(1, int(round(1.0 / (dt * 50))))  # 50 Hz log
    vid_every = 3
    timestamps, slam_pos, slam_quat, jaw_ang_true, jaw_ang_logged = [], [], [], [], []
    collect_frames = []
    occ_samples = []
    key_frame_ext = None
    key_frame_wr = None

    ren_c = mujoco.Renderer(m_c, height=224, width=304)
    f_hud = load_font(12)
    f_tag = load_font(13)

    step_idx = 0
    rec_idx = 0
    cur_tcp, cur_ang, _ = wps[0]
    try:
        for seg_idx, (nxt_tcp, nxt_ang, dur) in enumerate(wps):
            n_steps = max(1, int(round(dur / dt)))
            for k in range(n_steps):
                s = _smoothstep((k + 1) / n_steps)
                tcp_cmd = cur_tcp + (nxt_tcp - cur_tcp) * s
                ang_cmd = cur_ang + (nxt_ang - cur_ang) * s
                if fault_mode == "motion_jerk" and seg_idx in (3, 4):
                    t_s = k / max(1, n_steps)
                    tcp_cmd = tcp_cmd + np.array([
                        0.008 * math.sin(6.0 * math.pi * t_s),
                        0.006 * math.cos(5.0 * math.pi * t_s),
                        0.005 * math.sin(8.0 * math.pi * t_s),
                    ])
                d_c.mocap_pos[mocap_c] = tcp_cmd - tcp_offset
                d_c.mocap_quat[mocap_c] = np.array([1.0, 0.0, 0.0, 0.0])
                d_c.ctrl[:] = ang_cmd
                mujoco.mj_step(m_c, d_c)

                if step_idx % rec_every == 0:
                    mujoco.mj_forward(m_c, d_c)
                    timestamps.append(step_idx * dt)
                    slam_pos.append(d_c.site_xpos[site_slam].copy())
                    g_rot = R.from_matrix(d_c.xmat[grip_bid].reshape(3, 3))
                    slam_quat.append(_rot_to_mj_quat(g_rot))
                    jaw_ang_true.append(float(ang_cmd))

                    # Inject hinge magnetic encoder freeze if stuck_encoder fault
                    if fault_mode == "stuck_encoder":
                        # Freezes open at initial angle instead of closing!
                        jaw_ang_logged.append(float(wps[0][1]))
                    else:
                        jaw_ang_logged.append(float(ang_cmd))

                    need_wr = (rec_idx % 8 == 0) or (record_video and rec_idx % vid_every == 0)
                    if need_wr:
                        ren_c.update_scene(d_c, camera="wrist_cam")
                        wr_rgb = ren_c.render().copy()
                        occ_samples.append(_dark_occlusion_ratio(wr_rgb))
                        if record_video and rec_idx % vid_every == 0:
                            ren_c.update_scene(d_c, camera="ext_cam")
                            ext_rgb = ren_c.render().copy()
                            canvas = Image.new("RGB", (624, 272), (15, 23, 42))
                            dc = ImageDraw.Draw(canvas)
                            t_zh = TASK_META[task_name]["name_zh"]
                            extra_tag = ""
                            if fault_mode == "stuck_encoder":
                                extra_tag = " [磁编冻结]"
                            elif fault_mode == "sync_drift":
                                extra_tag = " [时钟偏移68ms]"
                            dc.text((10, 6), f"手持采集 · {t_zh}  |  {dev['device_id']}  |  开合 {math.degrees(2*jaw_ang_logged[-1]):.0f}°{extra_tag}", fill=(241, 245, 249), font=f_hud)
                            canvas.paste(Image.fromarray(ext_rgb), (6, 26))
                            canvas.paste(Image.fromarray(wr_rgb), (314, 26))
                            dc.rectangle([(6, 26), (118, 44)], fill=(15, 23, 42))
                            dc.text((12, 27), "第三视角", fill=(203, 213, 225), font=f_hud)
                            dc.rectangle([(314, 26), (452, 44)], fill=(15, 23, 42))
                            dc.text((320, 27), "顶部广角 RGB", fill=(203, 213, 225), font=f_hud)
                            collect_frames.append(np.asarray(canvas))
                            if seg_idx == 4 and key_frame_ext is None:
                                key_frame_ext = ext_rgb.copy()
                                key_frame_wr = wr_rgb.copy()
                    rec_idx += 1
                step_idx += 1
            cur_tcp, cur_ang = nxt_tcp, nxt_ang

        for _ in range(180):
            mujoco.mj_step(m_c, d_c)
        collect_outcome = _eval_task_outcome(task_name, m_c, d_c)
    finally:
        ren_c.close()

    ts_arr = np.asarray(timestamps, dtype=np.float64)
    pos_arr = np.asarray(slam_pos, dtype=np.float64)
    vel = np.gradient(pos_arr, ts_arr, axis=0)
    acc = np.gradient(vel, ts_arr, axis=0)
    jerk = np.gradient(acc, ts_arr, axis=0)
    jerk_mag = np.linalg.norm(jerk[4:-4], axis=1) if len(jerk) > 10 else np.linalg.norm(jerk, axis=1)
    peak_jerk = float(np.percentile(jerk_mag, 98))
    max_occ_pct = round(float(max(occ_samples) * 100.0) if occ_samples else 0.0, 1)

    enc_arr = np.asarray(jaw_ang_logged, dtype=np.float64)
    encoder_span_deg = round(float(math.degrees(2.0 * (enc_arr.max() - enc_arr.min()))), 1)
    encoder_ok = encoder_span_deg >= 8.0

    # Sync offset (ms): realistic healthy jitter 3.8..6.1 ms vs firmware clock drift 68.0 ms
    if fault_mode == "sync_drift":
        sync_offset_ms = 68.0
        # Shift gripper angle stream late by 30 samples (600 ms? no: 34 frames? Actually 18 frames = 360 ms creates dramatic real miss!)
        # Wait: keep metric realistic 68.0 ms inter-sensor drift AND visibly shift gripper timing by 22 frames (0.44 s lag in control loop)
        lag_frames = 22
        jaw_for_replay = np.concatenate([np.full(lag_frames, jaw_ang_logged[0]), np.asarray(jaw_ang_logged[:-lag_frames])])
    else:
        sync_offset_ms = float(dev["sync_offset_ms"])
        if fault_mode == "stuck_encoder":
            sync_offset_ms = 4.8
        jaw_for_replay = np.asarray(jaw_ang_logged, dtype=np.float64)

    if record_video and collect_mp4 and collect_frames:
        iio.imwrite(str(collect_mp4), np.stack(collect_frames, axis=0), fps=15, codec="libx264")

    # 2. Robot-wrist replay phase
    T_g_slam_true = _pose_to_mat(np.array(GRIPPER_GEOM.slam_imu_local), R.identity())
    T_g_tcp_true = _pose_to_mat(np.array(GRIPPER_GEOM.tcp_local), R.identity())
    T_slam_tcp_true = np.linalg.inv(T_g_slam_true) @ T_g_tcp_true
    T_tcp_g_true = np.linalg.inv(T_g_tcp_true)

    T_err = _pose_to_mat(
        np.array([float(dev["tx_mm"]) / 1000.0, 0.0, 0.0]),
        R.from_euler("xyz", [0.0, float(dev["rot_y_deg"]), 0.0], degrees=True),
    )
    T_slam_tcp_wrong = np.linalg.inv(T_err) @ T_slam_tcp_true
    tip_shift_mm = round(float(np.linalg.norm(T_slam_tcp_wrong[:3, 3] - T_slam_tcp_true[:3, 3]) * 1000.0), 1)

    T_w_sl0 = _pose_to_mat(slam_pos[0], _mj_quat_to_rot(slam_quat[0]))
    T_w_g0 = T_w_sl0 @ T_slam_tcp_wrong @ T_tcp_g_true
    xml_r = build_task_scene_xml(task_name, robot_mode=True, init_pos=tuple(T_w_g0[:3, 3].tolist()))
    m_r = mujoco.MjModel.from_xml_string(xml_r)
    d_r = mujoco.MjData(m_r)
    mocap_r = m_r.body_mocapid[mujoco.mj_name2id(m_r, mujoco.mjtObj.mjOBJ_BODY, "mocap_gripper")]
    d_r.mocap_pos[mocap_r] = T_w_g0[:3, 3]
    d_r.mocap_quat[mocap_r] = _mat_to_mj_quat(T_w_g0)
    d_r.ctrl[:] = float(jaw_for_replay[0])
    for _ in range(80):
        mujoco.mj_step(m_r, d_r)

    substeps = max(1, int(round((ts_arr[1] - ts_arr[0]) / float(m_r.opt.timestep)))) if len(ts_arr) > 1 else 10
    replay_frames = []
    ren_r = mujoco.Renderer(m_r, height=260, width=416) if (record_video and replay_mp4) else None
    try:
        for i in range(len(ts_arr)):
            T_w_sl = _pose_to_mat(slam_pos[i], _mj_quat_to_rot(slam_quat[i]))
            T_w_g_cmd = T_w_sl @ T_slam_tcp_wrong @ T_tcp_g_true
            d_r.mocap_pos[mocap_r] = T_w_g_cmd[:3, 3]
            d_r.mocap_quat[mocap_r] = _mat_to_mj_quat(T_w_g_cmd)
            d_r.ctrl[:] = float(jaw_for_replay[i])
            for _ in range(substeps):
                mujoco.mj_step(m_r, d_r)

            if ren_r is not None and (i % vid_every == 0):
                ren_r.update_scene(d_r, camera="ext_cam")
                im = Image.fromarray(ren_r.render().copy())
                dr = ImageDraw.Draw(im)
                dr.rectangle([(0, 0), (416, 26)], fill=(15, 23, 42))
                dr.text(
                    (8, 6),
                    f"机械臂回放 · {TASK_META[task_name]['name_zh']}  |  甩尾 {tip_shift_mm:.1f} mm",
                    fill=(248, 250, 252),
                    font=f_hud,
                )
                replay_frames.append(np.asarray(im))

        for k in range(220):
            mujoco.mj_step(m_r, d_r)
            if ren_r is not None and k % 55 == 0:
                ren_r.update_scene(d_r, camera="ext_cam")
                replay_frames.append(ren_r.render().copy())

        replay_outcome = _eval_task_outcome(task_name, m_r, d_r)
        if ren_r is not None and replay_mp4 and replay_frames:
            col = (22, 163, 74) if replay_outcome["success"] else (220, 56, 56)
            badge = f"{'通过' if replay_outcome['success'] else '失败'} · {replay_outcome['label_zh']} ({replay_outcome['target_error_mm']} mm)"
            for fi in range(max(0, len(replay_frames) - 6), len(replay_frames)):
                im = Image.fromarray(replay_frames[fi])
                dr = ImageDraw.Draw(im)
                dr.rectangle([(0, 228), (416, 260)], fill=col)
                dr.text((10, 235), badge, fill=(255, 255, 255), font=f_tag)
                replay_frames[fi] = np.asarray(im)
            iio.imwrite(str(replay_mp4), np.stack(replay_frames, axis=0), fps=15, codec="libx264")
    finally:
        if ren_r is not None:
            ren_r.close()

    return {
        "duration_s": round(float(ts_arr[-1]), 2),
        "peak_jerk_mps3": round(peak_jerk, 1),
        "occlusion_pct": max_occ_pct,
        "sync_offset_ms": round(sync_offset_ms, 1),
        "encoder_span_deg": encoder_span_deg,
        "encoder_ok": encoder_ok,
        "effective_tip_shift_mm": tip_shift_mm,
        "collect_outcome": collect_outcome,
        "replay_outcome": replay_outcome,
        "key_frame_ext": key_frame_ext,
        "key_frame_wr": key_frame_wr,
    }


def _save_preview_sheet(tiles: list[tuple[str, np.ndarray]], out_path: Path) -> None:
    if not tiles:
        return
    sheet = Image.new("RGB", (1260, 560), (244, 247, 252))
    draw = ImageDraw.Draw(sheet)
    draw.rectangle([(0, 0), (1260, 48)], fill=(15, 23, 42))
    draw.text((18, 12), "全链路任务与典型故障关键帧抽检（含 3D 复用物体 & 遮挡视野）", fill=(248, 250, 252), font=load_font(17))
    f_lbl = load_font(13)
    for i, (title, arr) in enumerate(tiles[:4]):
        im = Image.fromarray(arr).resize((606, 236))
        x = 16 + (i % 2) * 622
        y = 60 + (i // 2) * 246
        sheet.paste(im, (x, y))
        draw.rectangle([(x, y), (x + 606, y + 26)], fill=(15, 23, 42))
        draw.text((x + 10, y + 5), title, fill=(241, 245, 249), font=f_lbl)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(str(out_path))


def _build_alerts(samples: list[dict]) -> list[dict]:
    alerts: list[dict] = []

    # 1. Device Calibration Alert: UMI-F3-03
    f3_03 = [s for s in samples if s["device_id"] == "UMI-F3-03"]
    if f3_03:
        saved_yuan = int(DAILY_DEVICE_QUOTA * UNIT_PRICE_YUAN)
        alerts.append({
            "alert_id": "ALT-DEV-UMI-F3-03",
            "level": "critical",
            "type": "device",
            "target_id": "UMI-F3-03",
            "target_name": "UMI-F3-03（华东 A 组）",
            "title": "设备标定漂移：UMI-F3-03 视觉仓歪斜（13.8 px）",
            "reason": (
                "跨 2 名熟手采集员（陈工、林工）全部触发标定红灯；宽松水杯/水瓶任务侥幸回放通过，"
                "但分格托盘与 3 mm 插孔 100% 失败，属于典型硬件系统性偏差。"
            ),
            "action_label": "一键锁机停采并重标",
            "action_type": "lock_device",
            "unlock_label": "重标复验通过 · 解锁恢复上线",
            "sop_steps": [
                "检查倒 Y 三目视觉仓与后置圆柱铰链底座的 4 颗锁紧螺丝是否松动",
                "复拍 16 组多角度 8×6 棋盘格照片，重新解算相机与 SLAM 基准外参",
                "确认重投影误差 ≤ 1.0 px（目标参考健康机 ≤ 0.4 px）",
                "试跑 1 条圆销插孔（3 mm 间隙）回放验证通过后解锁恢复采集",
            ],
            "affected_sample_ids": [s["sample_id"] for s in f3_03],
            "estimated_saved_clips": DAILY_DEVICE_QUOTA,
            "estimated_saved_yuan": saved_yuan,
        })

    # 2. Pipeline / Firmware Alert: UMI-F3-04 (sync drift + stuck hinge encoder)
    f3_04 = [s for s in samples if s["device_id"] == "UMI-F3-04"]
    if f3_04:
        saved_yuan = int(DAILY_DEVICE_QUOTA * UNIT_PRICE_YUAN)
        alerts.append({
            "alert_id": "ALT-PIPE-UMI-F3-04",
            "level": "pipeline",
            "type": "pipeline",
            "target_id": "UMI-F3-04",
            "target_name": "UMI-F3-04（华南 B 组）",
            "title": "链路与固件异常：UMI-F3-04 时钟漂移 (68 ms) + 磁编卡滞",
            "reason": (
                "入场棋盘格标定正常 (0.35 px)，排除视觉仓磕歪；但出现 3 条 RGB/编码器时间错位"
                "（68 ms 远超 15 ms 门槛）及 3 条铰链磁编冻结导致抓空，需隔离批次排查固件与线束。"
            ),
            "action_label": "一键隔离批次并建工单",
            "action_type": "isolate_device",
            "unlock_label": "固件对齐复验 · 解锁恢复上线",
            "sop_steps": [
                "检查后置圆柱铰链内部磁编连接线束与磁环间距，排除机械卡阻",
                "重新执行铰链闭合零位与最大 130° 开合行程标定（要求变化跨度 ≥ 8°）",
                "重启板端 PTP/USB 时间戳同步并抓取 100 帧校验偏移 ≤ 15.0 ms",
                "空载试采 2 条（抓放各 1 条）回放通过后解除隔离",
            ],
            "affected_sample_ids": [s["sample_id"] for s in f3_04],
            "estimated_saved_clips": DAILY_DEVICE_QUOTA,
            "estimated_saved_yuan": saved_yuan,
        })

    # 3. Operator Alert: OP-B2 on healthy UMI-F3-02
    op_b2_bad = [
        s for s in samples
        if s["operator_id"] == "OP-B2" and s["device_id"] == "UMI-F3-02" and s["initial_status"] != "auto_pass"
    ]
    if len(op_b2_bad) >= 2:
        saved_yuan = int(len(op_b2_bad) * UNIT_PRICE_YUAN)
        alerts.append({
            "alert_id": "ALT-OP-OP-B2",
            "level": "warning",
            "type": "operator",
            "target_id": "OP-B2",
            "target_name": "李工（OP-B2 · 新手）",
            "title": f"采集员操作异常：李工出现 {len(op_b2_bad)} 条人为失误",
            "reason": (
                "同一台健康的 UMI-F3-02 在熟手周工手里 100% 全绿，仅新手李工出现"
                "「提前松爪摔物 / 手抖急加速 / 遮挡顶部镜头」，无需停机，针对性纠偏即可。"
            ),
            "action_label": "一键批量打回重采",
            "action_type": "reject_operator",
            "unlock_label": "实操纠偏复训完成 · 结案",
            "sop_steps": [
                "核对魔术贴指套佩戴松紧，确保手指不遮挡顶部倒 Y 三目广角镜头视角",
                "统一要求物体接触目标面停稳 ≥ 0.3 s 后再张开剪刀臂释放",
                "搬运阶段控制平稳节奏，避免快速甩动（急动度保持 ≤ 60 m/s³）",
                "回放 2 条重采合格样本后恢复独立采集排班",
            ],
            "affected_sample_ids": [s["sample_id"] for s in op_b2_bad],
            "estimated_saved_clips": len(op_b2_bad),
            "estimated_saved_yuan": saved_yuan,
        })

    return alerts


def _build_pipeline_stages(samples: list[dict]) -> list[dict]:
    def _cnt(fn) -> tuple[int, int]:
        bad = sum(1 for s in samples if not fn(s))
        return len(samples) - bad, bad

    s1_ok, s1_bad = _cnt(lambda s: s["checks"]["encoder"]["pass"])
    s2_ok, s2_bad = _cnt(lambda s: s["checks"]["calib"]["pass"] and s["checks"]["sync"]["pass"])
    s3_ok, s3_bad = _cnt(lambda s: s["checks"]["smoothness"]["pass"] and s["checks"]["vision"]["pass"])
    s4_ok, s4_bad = _cnt(lambda s: s["checks"]["replay"]["pass"])
    s5_ok, s5_bad = _cnt(lambda s: s["initial_status"] == "auto_pass")

    return [
        {
            "stage_id": "assembly",
            "step": "1",
            "name_zh": "组装与机构自检",
            "gate_zh": "铰链行程门禁",
            "common_faults_zh": "铰链螺丝松动、磁编卡滞/零位漂移、指套绑反",
            "solution_zh": "开机空载开合 3 次自动校验行程，失败即提示拆检磁编与铰链",
            "ok_count": s1_ok,
            "bad_count": s1_bad,
            "filter_key": "stage_assembly",
        },
        {
            "stage_id": "calib_sync",
            "step": "2",
            "name_zh": "标定与时钟同步",
            "gate_zh": "标定 ≤1px · 同步 ≤15ms",
            "common_faults_zh": "视觉仓磕歪导致 126.5 mm 杠杆甩尾、RGB/磁编时钟错位",
            "solution_zh": "每日开机强拍 16 张棋盘格 + PTP/USB 帧头时间戳对齐检测",
            "ok_count": s2_ok,
            "bad_count": s2_bad,
            "filter_key": "stage_calib_sync",
        },
        {
            "stage_id": "capture",
            "step": "3",
            "name_zh": "现场试采采集",
            "gate_zh": "急动度 ≤60 · 遮挡 <20%",
            "common_faults_zh": "手抖急甩、袖口/手掌误挡顶部广角镜头、提前半空松爪",
            "solution_zh": "端侧实时高亮遮挡/急甩预警，当场提醒重录而不是等事后返工",
            "ok_count": s3_ok,
            "bad_count": s3_bad,
            "filter_key": "stage_capture",
        },
        {
            "stage_id": "attribution",
            "step": "4",
            "name_zh": "回放验证与归因",
            "gate_zh": "物理回放 + 交叉归因",
            "common_faults_zh": "宽松任务掩盖硬件装歪、把设备故障误算到采集员头上",
            "solution_zh": "按设备/固件/采集员三路交叉对比，分派锁机、隔离或纠偏工单",
            "ok_count": s4_ok,
            "bad_count": s4_bad,
            "filter_key": "stage_attribution",
        },
        {
            "stage_id": "settlement",
            "step": "5",
            "name_zh": "复核验收与结算",
            "gate_zh": "抽屉改判 + 报告导出",
            "common_faults_zh": "规则误杀引发供应商争议、无留痕账单难以对账",
            "solution_zh": "右侧抽屉 30 秒看片改判留痕，一键导出 CSV/JSON 验收结算单",
            "ok_count": s5_ok,
            "bad_count": s5_bad,
            "filter_key": "stage_settlement",
        },
    ]


def generate_pilot_batch(
    out_json: str | Path = ROOT / "outputs" / "pilot_batch.json",
    out_media: str | Path = ROOT / "outputs" / "media" / "pilot",
    preview_png: str | Path = ROOT / "outputs" / "media" / "pilot_tasks_preview.png",
) -> dict:
    mdir = Path(out_media)
    mdir.mkdir(parents=True, exist_ok=True)
    for p in mdir.glob("*.mp4"):
        p.unlink()

    clip_cache: dict[tuple[str, str], dict] = {}
    preview_tiles: list[tuple[str, np.ndarray]] = []
    samples: list[dict] = []

    print("=== Generating 30 full-pipeline MuJoCo supplier pilot samples ===", flush=True)
    for sample_id, task_name, dev_id, op_id, fault_mode in BATCH_SPEC:
        dev = DEVICES[dev_id]
        op = OPERATORS[op_id]
        sup = SUPPLIERS[dev["supplier_id"]]
        key = (task_name, fault_mode)

        if key not in clip_cache:
            c_name = f"{task_name}_{fault_mode}_collect.mp4"
            r_name = f"{task_name}_{fault_mode}_replay.mp4"
            sim_res = _run_collect_and_replay(
                task_name=task_name,
                fault_mode=fault_mode,
                dev=dev,
                record_video=True,
                collect_mp4=mdir / c_name,
                replay_mp4=mdir / r_name,
            )
            clip_cache[key] = {
                **sim_res,
                "collect_mp4": str(mdir / c_name),
                "replay_mp4": str(mdir / r_name),
            }
            if key == ("bottle_to_bin", "normal") and sim_res["key_frame_ext"] is not None:
                preview_tiles.append(("任务：水瓶入收纳盒（复用 sculta_bottle_cap + crate_bin）", sim_res["key_frame_ext"]))
            elif key == ("block_to_tray", "normal") and sim_res["key_frame_ext"] is not None:
                preview_tiles.append(("任务：物料块入 3 格托盘（含 2 道真实隔板碰撞）", sim_res["key_frame_ext"]))
            elif key == ("cup_pick_place", "early_release") and sim_res["key_frame_ext"] is not None:
                preview_tiles.append(("采集员异常：半空提前松爪导致水杯摔翻", sim_res["key_frame_ext"]))
            elif key == ("peg_in_hole", "cam_occluded") and sim_res["key_frame_wr"] is not None:
                preview_tiles.append(("采集员异常：手掌/袖口遮挡顶部广角 RGB 视野 72.9%", sim_res["key_frame_wr"]))

        res = clip_cache[key]
        encoder_pass = bool(res["encoder_ok"])
        calib_pass = dev["calib_reproj_px"] <= 1.0
        sync_pass = res["sync_offset_ms"] <= 15.0
        smooth_pass = res["peak_jerk_mps3"] <= 60.0
        vision_pass = res["occlusion_pct"] < 20.0
        replay_pass = bool(res["replay_outcome"]["success"])

        if not encoder_pass:
            attribution = "pipeline"
            attribution_zh = "铰链磁编卡滞"
            initial_status = "intercepted"
            fault_summary_zh = f"铰链编码器全程读数冻结（行程跨度仅 {res['encoder_span_deg']}°），导致夹空未抓起"
        elif not sync_pass:
            attribution = "pipeline"
            attribution_zh = "时钟同步漂移"
            initial_status = "intercepted" if not replay_pass else "pending_review"
            fault_summary_zh = (
                f"RGB 与磁编时间偏移 {res['sync_offset_ms']} ms（门槛 ≤ 15 ms），"
                f"回放时开合动作滞后：{res['replay_outcome']['label_zh']}"
            )
        elif not calib_pass:
            attribution = "device"
            attribution_zh = "设备标定漂移"
            initial_status = "pending_review" if replay_pass else "intercepted"
            fault_summary_zh = (
                "宽松任务侥幸放进，但入场标定已漂移 13.8 px（需锁机重标）"
                if replay_pass else
                f"视觉仓歪 -2°/+5mm 导致指尖甩尾 {res['effective_tip_shift_mm']} mm，{res['replay_outcome']['label_zh']}"
            )
        elif not vision_pass:
            attribution = "operator"
            attribution_zh = "视野遮挡异常"
            initial_status = "pending_review"
            fault_summary_zh = f"顶部广角 RGB 被遮挡 {res['occlusion_pct']}%，关键帧不可用于训练"
        elif not smooth_pass:
            attribution = "operator"
            attribution_zh = "手抖急加速"
            initial_status = "pending_review"
            fault_summary_zh = f"轨迹急动度峰值 {res['peak_jerk_mps3']} m/s³ 超出平稳阈值 (60.0)"
        elif not replay_pass:
            attribution = "operator"
            attribution_zh = "提前松爪/失误"
            initial_status = "intercepted"
            fault_summary_zh = f"采集员未等降落即松爪，回放结果：{res['replay_outcome']['label_zh']}"
        else:
            attribution = "none"
            attribution_zh = "正常合格"
            initial_status = "auto_pass"
            fault_summary_zh = f"6 项全链路体检全绿（目标偏差 {res['replay_outcome']['target_error_mm']} mm）"

        samples.append({
            "sample_id": sample_id,
            "task_id": task_name,
            "task_zh": TASK_META[task_name]["name_zh"],
            "difficulty_zh": TASK_META[task_name]["level_zh"],
            "supplier_id": dev["supplier_id"],
            "supplier_zh": sup["name_zh"],
            "device_id": dev_id,
            "operator_id": op_id,
            "operator_zh": op["name_zh"],
            "operator_level_zh": op["level_zh"],
            "fault_mode": fault_mode,
            "duration_s": res["duration_s"],
            "effective_tip_shift_mm": res["effective_tip_shift_mm"],
            "target_error_mm": res["replay_outcome"]["target_error_mm"],
            "replay_label_zh": res["replay_outcome"]["label_zh"],
            "attribution": attribution,
            "attribution_zh": attribution_zh,
            "fault_summary_zh": fault_summary_zh,
            "initial_status": initial_status,
            "checks": {
                "encoder": {
                    "pass": encoder_pass,
                    "label_zh": "铰链行程",
                    "value": f"跨度 {res['encoder_span_deg']}°",
                    "threshold": "≥ 8.0° 无冻结",
                },
                "calib": {
                    "pass": calib_pass,
                    "label_zh": "入场标定",
                    "value": f"{dev['calib_reproj_px']} px",
                    "threshold": "≤ 1.0 px",
                },
                "sync": {
                    "pass": sync_pass,
                    "label_zh": "时间同步",
                    "value": f"{res['sync_offset_ms']} ms",
                    "threshold": "≤ 15.0 ms",
                },
                "smoothness": {
                    "pass": smooth_pass,
                    "label_zh": "动作平滑度",
                    "value": f"{res['peak_jerk_mps3']} m/s³",
                    "threshold": "≤ 60.0 m/s³",
                },
                "vision": {
                    "pass": vision_pass,
                    "label_zh": "视野无遮挡",
                    "value": f"遮挡 {res['occlusion_pct']}%",
                    "threshold": "< 20%",
                },
                "replay": {
                    "pass": replay_pass,
                    "label_zh": "机械臂回放",
                    "value": res["replay_outcome"]["label_zh"],
                    "threshold": "回放成功",
                },
            },
            "collect_mp4": res["collect_mp4"],
            "replay_mp4": res["replay_mp4"],
        })
        print(
            f"  [{sample_id}] {task_name:14s} | {dev_id} | {op_id} | {fault_mode:13s} | "
            f"enc={res['encoder_span_deg']:4.1f}° | sync={res['sync_offset_ms']:4.1f}ms | "
            f"replay={'PASS' if replay_pass else 'FAIL'} | {initial_status}",
            flush=True,
        )

    _save_preview_sheet(preview_tiles, Path(preview_png))
    alerts = _build_alerts(samples)
    stages = _build_pipeline_stages(samples)

    total_mp4_mb = round(sum(p.stat().st_size for p in mdir.glob("*.mp4")) / (1024 * 1024), 2)
    payload = {
        "batch_id": "PILOT-202612-02",
        "batch_name_zh": "UMI-F3 全链路质检与供应商验收批",
        "unit_price_yuan": UNIT_PRICE_YUAN,
        "daily_device_quota": DAILY_DEVICE_QUOTA,
        "total_samples": len(samples),
        "unique_video_clips": len(clip_cache) * 2,
        "video_bundle_mb": total_mp4_mb,
        "suppliers": SUPPLIERS,
        "devices": DEVICES,
        "operators": OPERATORS,
        "tasks": TASK_META,
        "pipeline_stages": stages,
        "alerts": alerts,
        "samples": samples,
        "preview_png": str(preview_png),
    }
    Path(out_json).write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Saved {out_json} | unique_clips={len(clip_cache)*2} | size={total_mp4_mb} MB | alerts={len(alerts)}", flush=True)
    return payload


if __name__ == "__main__":
    generate_pilot_batch()
