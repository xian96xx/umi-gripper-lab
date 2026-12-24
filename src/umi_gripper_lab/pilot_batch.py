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

# Shared pilot batch constants (zero confidential Ropedia data; purely synthetic supplier pilot)
UNIT_PRICE_YUAN = 8.0          # ¥8 per collected clip (public industry ballpark for estimation)
DAILY_DEVICE_QUOTA = 200       # Clips avoided when locking a miscalibrated device early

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
        "calib_status_zh": "入场标定正常",
    },
    "UMI-F3-02": {
        "device_id": "UMI-F3-02",
        "supplier_id": "SUP-B",
        "calib_reproj_px": 0.38,
        "tx_mm": 0.0,
        "rot_y_deg": 0.0,
        "calib_status_zh": "入场标定正常",
    },
    "UMI-F3-03": {
        "device_id": "UMI-F3-03",
        "supplier_id": "SUP-A",
        "calib_reproj_px": 13.80,
        "tx_mm": 5.0,
        "rot_y_deg": -2.0,
        "calib_status_zh": "视觉仓磕歪 (+5mm / -2°)",
    },
}

OPERATORS: dict[str, dict[str, str]] = {
    "OP-A1": {"name_zh": "陈工", "supplier_id": "SUP-A", "level_zh": "熟手"},
    "OP-A2": {"name_zh": "林工", "supplier_id": "SUP-A", "level_zh": "熟手"},
    "OP-B1": {"name_zh": "周工", "supplier_id": "SUP-B", "level_zh": "熟手"},
    "OP-B2": {"name_zh": "李工", "supplier_id": "SUP-B", "level_zh": "新手"},
}

# 24 realistic pilot batch entries (15 healthy, 5 device-fault on UMI-F3-03, 4 operator-fault on OP-B2)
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
    # --- Healthy UMI-F3-02 (SUP-B, OP-B1 veteran + 2 clean OP-B2 clips) ---
    ("S-09", "cup_pick_place", "UMI-F3-02", "OP-B1", "normal"),
    ("S-10", "bottle_to_bin",  "UMI-F3-02", "OP-B1", "normal"),
    ("S-11", "block_to_tray",  "UMI-F3-02", "OP-B1", "normal"),
    ("S-12", "peg_in_hole",    "UMI-F3-02", "OP-B1", "normal"),
    ("S-13", "cup_pick_place", "UMI-F3-02", "OP-B2", "normal"),
    ("S-14", "bottle_to_bin",  "UMI-F3-02", "OP-B2", "normal"),
    ("S-15", "block_to_tray",  "UMI-F3-02", "OP-B1", "normal"),
    # --- Device Systematic Fault: UMI-F3-03 knocked (+5mm / -2 deg) across BOTH veterans ---
    ("S-16", "cup_pick_place", "UMI-F3-03", "OP-A1", "device_drift"),
    ("S-17", "bottle_to_bin",  "UMI-F3-03", "OP-A2", "device_drift"),
    ("S-18", "block_to_tray",  "UMI-F3-03", "OP-A1", "device_drift"),
    ("S-19", "peg_in_hole",    "UMI-F3-03", "OP-A1", "device_drift"),
    ("S-20", "peg_in_hole",    "UMI-F3-03", "OP-A2", "device_drift"),
    # --- Operator Occasional Faults: OP-B2 novice on HEALTHY UMI-F3-02 ---
    ("S-21", "cup_pick_place", "UMI-F3-02", "OP-B2", "early_release"),
    ("S-22", "bottle_to_bin",  "UMI-F3-02", "OP-B2", "early_release"),
    ("S-23", "block_to_tray",  "UMI-F3-02", "OP-B2", "motion_jerk"),
    ("S-24", "peg_in_hole",    "UMI-F3-02", "OP-B2", "cam_occluded"),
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
    """Measure fraction of wrist-cam pixels covered by dark gloved palm/sleeve (<36 luminance)."""
    gray = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    return float(np.mean(gray < 38.0))


def _waypoints_for_fault(task_name: str, fault_mode: str) -> list[tuple[np.ndarray, float, float]]:
    wps = [ (p.copy(), float(a), float(d)) for p, a, d in _task_waypoints(task_name) ]
    if fault_mode == "early_release":
        # Open jaws prematurely while carrying object in mid-air before lowering onto tray/bin
        open_rad = wps[0][1]
        if len(wps) >= 6:
            p_mid = wps[4][0].copy()
            p_mid[0] = 0.03
            p_mid[2] = 0.155
            wps[4] = (p_mid, open_rad, 0.55)
            wps[5] = (wps[5][0].copy(), open_rad, 0.45)
    elif fault_mode == "motion_jerk":
        # Fast shaky rush during transport phase (creates high trajectory jerk)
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
    """Run real MuJoCo handheld collect + robot replay, compute 4 QA gates, and optionally save compact MP4s."""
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
    rec_every = max(1, int(round(1.0 / (dt * 50))))  # 50 Hz trajectory log
    vid_every = 3                                     # ~16.7 fps compact video
    timestamps, slam_pos, slam_quat, jaw_ang = [], [], [], []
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
                # Add high-frequency hand shake for motion_jerk fault during transport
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
                    jaw_ang.append(float(ang_cmd))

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
                            dc.text((10, 6), f"手持采集 · {t_zh}  |  {dev['device_id']}  |  开合 {math.degrees(2*ang_cmd):.0f}°", fill=(241, 245, 249), font=f_hud)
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

    # Compute smoothness metric (peak jerk from recorded SLAM trajectory)
    ts_arr = np.asarray(timestamps, dtype=np.float64)
    pos_arr = np.asarray(slam_pos, dtype=np.float64)
    vel = np.gradient(pos_arr, ts_arr, axis=0)
    acc = np.gradient(vel, ts_arr, axis=0)
    jerk = np.gradient(acc, ts_arr, axis=0)
    # Trim first/last few samples to avoid endpoint finite-diff spikes
    jerk_mag = np.linalg.norm(jerk[4:-4], axis=1) if len(jerk) > 10 else np.linalg.norm(jerk, axis=1)
    peak_jerk = float(np.percentile(jerk_mag, 98))
    max_occ_pct = round(float(max(occ_samples) * 100.0) if occ_samples else 0.0, 1)

    if record_video and collect_mp4 and collect_frames:
        iio.imwrite(str(collect_mp4), np.stack(collect_frames, axis=0), fps=15, codec="libx264")

    # 2. Robot-wrist replay phase with device's calibration offset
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
    d_r.ctrl[:] = jaw_ang[0]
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
            d_r.ctrl[:] = jaw_ang[i]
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
    draw.text((18, 12), "新增任务与采集员异常关键帧抽检（复用 simready-audit 干净 3D 物体）", fill=(248, 250, 252), font=load_font(17))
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
    """Cross-check device vs operator failure rates to emit actionable root-cause alerts."""
    alerts: list[dict] = []

    # 1. Device-level check: calib drift OR >=2 distinct operators failing on the same device
    by_dev: dict[str, list[dict]] = {}
    for s in samples:
        by_dev.setdefault(s["device_id"], []).append(s)

    for dev_id, items in sorted(by_dev.items()):
        dev = DEVICES[dev_id]
        bad = [s for s in items if s["initial_status"] != "auto_pass"]
        bad_ops = sorted({s["operator_id"] for s in bad})
        calib_bad = dev["calib_reproj_px"] > 1.0
        if calib_bad or (len(bad_ops) >= 2 and len(bad) / len(items) >= 0.5):
            sample_ids = [s["sample_id"] for s in items]
            saved_yuan = int(DAILY_DEVICE_QUOTA * UNIT_PRICE_YUAN)
            alerts.append({
                "alert_id": f"ALT-DEV-{dev_id}",
                "level": "critical",
                "type": "device",
                "target_id": dev_id,
                "target_name": f"{dev_id}（{SUPPLIERS[dev['supplier_id']]['name_zh']}）",
                "title": f"设备系统性故障：{dev_id} 视觉仓标定漂移（{dev['calib_reproj_px']} px）",
                "reason": (
                    f"跨 {len(bad_ops)} 名熟手采集员（{', '.join(OPERATORS[o]['name_zh'] for o in bad_ops)}）"
                    f"全部触发标定红灯，且精密插孔任务 100% 卡死；连带简单任务也存在系统性偏移。"
                ),
                "action_label": "一键锁机停采并重标",
                "action_type": "lock_device",
                "affected_sample_ids": sample_ids,
                "estimated_saved_clips": DAILY_DEVICE_QUOTA,
                "estimated_saved_yuan": saved_yuan,
            })

    # 2. Operator-level check: >=2 operator-caused failures on HEALTHY calibrated devices
    by_op: dict[str, list[dict]] = {}
    for s in samples:
        if s["checks"]["calib"]["pass"]:
            by_op.setdefault(s["operator_id"], []).append(s)

    for op_id, items in sorted(by_op.items()):
        op_faults = [
            s for s in items
            if (not s["checks"]["smoothness"]["pass"])
            or (not s["checks"]["vision"]["pass"])
            or (not s["checks"]["replay"]["pass"])
        ]
        if len(op_faults) >= 2:
            op = OPERATORS[op_id]
            sample_ids = [s["sample_id"] for s in op_faults]
            saved_yuan = int(len(op_faults) * UNIT_PRICE_YUAN)
            alerts.append({
                "alert_id": f"ALT-OP-{op_id}",
                "level": "warning",
                "type": "operator",
                "target_id": op_id,
                "target_name": f"{op['name_zh']}（{op_id} · {op['level_zh']}）",
                "title": f"采集员操作异常：{op['name_zh']} 出现 {len(op_faults)} 条人为失误",
                "reason": (
                    f"同一台健康设备在熟手同事手里全部通过，仅 {op['name_zh']} 出现"
                    "「提前松爪摔物 / 手抖急加速 / 遮挡顶部镜头」问题，属于偶发操作规范问题，无需停机。"
                ),
                "action_label": "一键批量打回重采",
                "action_type": "reject_operator",
                "affected_sample_ids": sample_ids,
                "estimated_saved_clips": len(op_faults),
                "estimated_saved_yuan": saved_yuan,
            })

    return alerts


def generate_pilot_batch(
    out_json: str | Path = ROOT / "outputs" / "pilot_batch.json",
    out_media: str | Path = ROOT / "outputs" / "media" / "pilot",
    preview_png: str | Path = ROOT / "outputs" / "media" / "pilot_tasks_preview.png",
) -> dict:
    mdir = Path(out_media)
    mdir.mkdir(parents=True, exist_ok=True)
    # Remove stale pilot mp4s before regenerating
    for p in mdir.glob("*.mp4"):
        p.unlink()

    # Cache unique (task, fault_mode) video clips so all 24 samples have real physics video while staying lightweight
    clip_cache: dict[tuple[str, str], dict] = {}
    preview_tiles: list[tuple[str, np.ndarray]] = []
    samples: list[dict] = []

    print("=== Generating 24 real MuJoCo supplier pilot samples ===", flush=True)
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
                preview_tiles.append(("新增任务 1：水瓶入收纳盒（复用 sculta_bottle_cap + crate_bin）", sim_res["key_frame_ext"]))
            elif key == ("block_to_tray", "normal") and sim_res["key_frame_ext"] is not None:
                preview_tiles.append(("新增任务 2：物料块入分格（复用 sculta_box + divided_tray）", sim_res["key_frame_ext"]))
            elif key == ("cup_pick_place", "early_release") and sim_res["key_frame_ext"] is not None:
                preview_tiles.append(("操作异常：提前松爪导致水杯半空摔翻", sim_res["key_frame_ext"]))
            elif key == ("peg_in_hole", "cam_occluded") and sim_res["key_frame_wr"] is not None:
                preview_tiles.append(("操作异常：手掌/袖口遮挡顶部广角 RGB 视野", sim_res["key_frame_wr"]))

        res = clip_cache[key]
        calib_pass = dev["calib_reproj_px"] <= 1.0
        smooth_pass = res["peak_jerk_mps3"] <= 60.0
        vision_pass = res["occlusion_pct"] < 20.0
        replay_pass = bool(res["replay_outcome"]["success"])

        # Determine attribution & initial status
        if not calib_pass:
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
            fault_summary_zh = f"顶部广角 RGB 被遮挡 {res['occlusion_pct']}%，关键帧无法用于训练"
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
            fault_summary_zh = f"4 项自动体检全绿（目标偏差 {res['replay_outcome']['target_error_mm']} mm）"

        sample = {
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
                "calib": {
                    "pass": calib_pass,
                    "label_zh": "入场标定",
                    "value": f"{dev['calib_reproj_px']} px",
                    "threshold": "≤ 1.0 px",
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
        }
        samples.append(sample)
        print(
            f"  [{sample_id}] {task_name:14s} | {dev_id} | {op_id} | {fault_mode:13s} | "
            f"jerk={res['peak_jerk_mps3']:5.1f} | occ={res['occlusion_pct']:4.1f}% | "
            f"replay={'PASS' if replay_pass else 'FAIL'} | {initial_status}",
            flush=True,
        )

    _save_preview_sheet(preview_tiles, Path(preview_png))
    alerts = _build_alerts(samples)

    total_mp4_mb = round(sum(p.stat().st_size for p in mdir.glob("*.mp4")) / (1024 * 1024), 2)
    payload = {
        "batch_id": "PILOT-202612-01",
        "batch_name_zh": "UMI-F3 蓝白夹爪供应商试采验收批",
        "unit_price_yuan": UNIT_PRICE_YUAN,
        "daily_device_quota": DAILY_DEVICE_QUOTA,
        "total_samples": len(samples),
        "unique_video_clips": len(clip_cache) * 2,
        "video_bundle_mb": total_mp4_mb,
        "suppliers": SUPPLIERS,
        "devices": DEVICES,
        "operators": OPERATORS,
        "tasks": TASK_META,
        "alerts": alerts,
        "samples": samples,
        "preview_png": str(preview_png),
    }
    Path(out_json).write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Saved {out_json} | unique_clips={len(clip_cache)*2} | size={total_mp4_mb} MB | alerts={len(alerts)}", flush=True)
    return payload


if __name__ == "__main__":
    generate_pilot_batch()
