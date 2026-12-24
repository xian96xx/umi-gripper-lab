from __future__ import annotations

import json
import math
from pathlib import Path

import mujoco
import numpy as np
from PIL import Image, ImageDraw
from scipy.spatial.transform import Rotation as R

from .cad_gripper import GRIPPER_GEOM
from .media import load_font, write_mp4
from .mjcf_builder import (
    BIN_XY,
    BLOCK_START_XY,
    BOTTLE_START_XY,
    CUP_START_XY,
    CUP_TRAY_XY,
    DTRAY_SLOT_XY,
    PEG_START_XY,
    SOCKET_HEIGHT,
    SOCKET_XY,
    build_task_scene_xml,
)
from .paths import ROOT, to_repo_path


def _rot_to_mj_quat(rot: R) -> np.ndarray:
    q = rot.as_quat()  # xyzw
    return np.array([q[3], q[0], q[1], q[2]], dtype=np.float64)


def _smoothstep(u: float) -> float:
    u = float(np.clip(u, 0.0, 1.0))
    return u * u * (3.0 - 2.0 * u)


def _task_waypoints(task_name: str) -> list[tuple[np.ndarray, float, float]]:
    """Return list of (tcp_world_pos, hinge_angle_rad_per_side, duration_s) waypoints."""
    if task_name == "cup_pick_place":
        sx, sy = CUP_START_XY
        tx, ty = CUP_TRAY_XY
        grasp_z = 0.044
        open_rad = 0.42     # ~48 deg total opening (~92 mm tip span, clears 64 mm cup easily)
        close_rad = 0.21    # firm squeeze onto 64 mm OD hollow cup (~12 deg/side)
        return [
            (np.array([sx, sy, 0.165]), open_rad, 0.40),
            (np.array([sx, sy, grasp_z]), open_rad, 0.70),
            (np.array([sx, sy, grasp_z]), close_rad, 0.45),
            (np.array([sx, sy, 0.160]), close_rad, 0.65),
            (np.array([tx, ty, 0.160]), close_rad, 0.85),
            (np.array([tx, ty, 0.056]), close_rad, 0.65),
            (np.array([tx, ty, 0.056]), open_rad, 0.40),
            (np.array([tx, ty, 0.165]), open_rad, 0.55),
        ]
    elif task_name == "peg_in_hole":
        sx, sy = PEG_START_XY
        hx, hy = SOCKET_XY
        grasp_z = 0.050
        open_rad = 0.28     # ~32 deg total opening clears 20 mm peg cleanly
        close_rad = 0.040   # firm squeeze onto 20 mm OD peg
        return [
            (np.array([sx, sy, 0.155]), open_rad, 0.35),
            (np.array([sx, sy, grasp_z]), open_rad, 0.65),
            (np.array([sx, sy, grasp_z]), close_rad, 0.50),
            (np.array([sx, sy, 0.155]), close_rad, 0.65),
            (np.array([hx, hy, 0.155]), close_rad, 0.90),
            (np.array([hx, hy, 0.095]), close_rad, 0.60),
            (np.array([hx, hy, 0.064]), close_rad, 0.75),
            (np.array([hx, hy, 0.064]), open_rad, 0.45),
            (np.array([hx, hy, 0.155]), open_rad, 0.55),
        ]
    elif task_name == "bottle_to_bin":
        sx, sy = BOTTLE_START_XY
        bx, by = BIN_XY
        grasp_z = 0.048
        open_rad = 0.36
        close_rad = 0.12    # squeezes firmly onto ~38 mm OD bottle collision cylinder
        return [
            (np.array([sx, sy, 0.175]), open_rad, 0.35),
            (np.array([sx, sy, grasp_z]), open_rad, 0.65),
            (np.array([sx, sy, grasp_z]), close_rad, 0.45),
            (np.array([sx, sy, 0.175]), close_rad, 0.65),
            (np.array([bx, by, 0.175]), close_rad, 0.80),
            (np.array([bx, by, 0.072]), close_rad, 0.60),
            (np.array([bx, by, 0.072]), open_rad, 0.40),
            (np.array([bx, by, 0.175]), open_rad, 0.45),
        ]
    elif task_name == "block_to_tray":
        sx, sy = BLOCK_START_XY
        tx, ty = DTRAY_SLOT_XY
        grasp_z = 0.022
        open_rad = 0.34
        close_rad = 0.11    # squeezes firmly onto 35 mm cube
        return [
            (np.array([sx, sy, 0.155]), open_rad, 0.35),
            (np.array([sx, sy, grasp_z]), open_rad, 0.60),
            (np.array([sx, sy, grasp_z]), close_rad, 0.45),
            (np.array([sx, sy, 0.140]), close_rad, 0.55),
            (np.array([tx, ty, 0.140]), close_rad, 0.75),
            (np.array([tx, ty, 0.038]), close_rad, 0.55),
            (np.array([tx, ty, 0.038]), open_rad, 0.40),
            (np.array([tx, ty, 0.155]), open_rad, 0.45),
        ]
    raise ValueError(f"Unknown task: {task_name}")


def _eval_task_outcome(task_name: str, model: mujoco.MjModel, data: mujoco.MjData) -> dict:
    if task_name == "cup_pick_place":
        bid = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "cup_obj")
        pos = data.xpos[bid].copy()
        mat = data.xmat[bid].reshape(3, 3)
        tilt_deg = float(np.degrees(np.arccos(np.clip(mat[2, 2], -1.0, 1.0))))
        tx, ty = CUP_TRAY_XY
        dist_xy_mm = float(np.hypot(pos[0] - tx, pos[1] - ty) * 1000.0)
        in_tray = (abs(pos[0] - tx) < 0.052) and (abs(pos[1] - ty) < 0.052)
        upright = tilt_deg < 22.0
        on_tray_z = pos[2] < 0.04
        sx, sy = CUP_START_XY
        moved_mm = float(np.hypot(pos[0] - sx, pos[1] - sy) * 1000.0)
        success = bool(in_tray and upright and on_tray_z)
        if success:
            label = "精准放进托盘"
        elif tilt_deg >= 35.0:
            label = "抓偏撞翻水杯"
        elif moved_mm < 40.0:
            label = "夹空未抓起"
        else:
            label = "放偏掉出托盘"
        return {
            "success": success,
            "in_target_xy": bool(in_tray),
            "label_zh": label,
            "target_error_mm": round(dist_xy_mm, 1),
            "obj_tilt_deg": round(tilt_deg, 1),
            "obj_final_pos": [round(float(v), 4) for v in pos],
        }
    elif task_name == "bottle_to_bin":
        bid = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "bottle_obj")
        pos = data.xpos[bid].copy()
        mat = data.xmat[bid].reshape(3, 3)
        tilt_deg = float(np.degrees(np.arccos(np.clip(mat[2, 2], -1.0, 1.0))))
        bx, by = BIN_XY
        dist_xy_mm = float(np.hypot(pos[0] - bx, pos[1] - by) * 1000.0)
        in_bin = (abs(pos[0] - bx) < 0.062) and (abs(pos[1] - by) < 0.044)
        upright = tilt_deg < 28.0
        sx, sy = BOTTLE_START_XY
        moved_mm = float(np.hypot(pos[0] - sx, pos[1] - sy) * 1000.0)
        success = bool(in_bin and upright and pos[2] < 0.04)
        if success:
            label = "稳稳放进收纳盒"
        elif tilt_deg >= 35.0:
            label = "瓶身摔倒歪斜"
        elif moved_mm < 40.0:
            label = "夹空未抓起"
        else:
            label = "偏出收纳盒边缘"
        return {
            "success": success,
            "in_target_xy": bool(in_bin),
            "label_zh": label,
            "target_error_mm": round(dist_xy_mm, 1),
            "obj_tilt_deg": round(tilt_deg, 1),
            "obj_final_pos": [round(float(v), 4) for v in pos],
        }
    elif task_name == "block_to_tray":
        bid = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "block_obj")
        pos = data.xpos[bid].copy()
        mat = data.xmat[bid].reshape(3, 3)
        tilt_deg = float(np.degrees(np.arccos(np.clip(mat[2, 2], -1.0, 1.0))))
        tx, ty = DTRAY_SLOT_XY
        dist_xy_mm = float(np.hypot(pos[0] - tx, pos[1] - ty) * 1000.0)
        # Left compartment inside 3-cell divided tray spans x in [0.028, 0.074] -> center 0.051
        in_slot = (0.026 < pos[0] < 0.076) and (abs(pos[1] - ty) < 0.044)
        upright = tilt_deg < 22.0
        sx, sy = BLOCK_START_XY
        moved_mm = float(np.hypot(pos[0] - sx, pos[1] - sy) * 1000.0)
        success = bool(in_slot and upright and pos[2] < 0.03)
        if success:
            label = "精准落入左格"
        elif pos[0] >= 0.076 and abs(pos[1] - ty) < 0.055:
            label = "撞到隔板掉错格"
        elif moved_mm < 40.0:
            label = "夹空未抓起"
        else:
            label = "偏出分格托盘"
        return {
            "success": success,
            "in_target_xy": bool(in_slot),
            "label_zh": label,
            "target_error_mm": round(dist_xy_mm, 1),
            "obj_tilt_deg": round(tilt_deg, 1),
            "obj_final_pos": [round(float(v), 4) for v in pos],
        }
    else:
        bid = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "peg_obj")
        pos = data.xpos[bid].copy()
        mat = data.xmat[bid].reshape(3, 3)
        tilt_deg = float(np.degrees(np.arccos(np.clip(mat[2, 2], -1.0, 1.0))))
        hx, hy = SOCKET_XY
        dist_xy_mm = float(np.hypot(pos[0] - hx, pos[1] - hy) * 1000.0)
        insertion_depth_mm = max(0.0, (SOCKET_HEIGHT - float(pos[2])) * 1000.0)
        inside_hole = (dist_xy_mm < 8.0) and (tilt_deg < 12.0) and (pos[2] < 0.022)
        sx, sy = PEG_START_XY
        moved_mm = float(np.hypot(pos[0] - sx, pos[1] - sy) * 1000.0)
        if inside_hole:
            label = "顺滑插入圆孔"
        elif tilt_deg >= 35.0 and moved_mm < 110.0:
            label = "抓偏碰倒圆销"
        elif moved_mm < 40.0:
            label = "夹空未抓起"
        else:
            label = "卡在孔边缘插不进去"
        return {
            "success": bool(inside_hole),
            "in_target_xy": bool(dist_xy_mm < 25.0),
            "label_zh": label,
            "target_error_mm": round(dist_xy_mm, 1),
            "obj_tilt_deg": round(tilt_deg, 1),
            "insertion_depth_mm": round(insertion_depth_mm, 1),
            "obj_final_pos": [round(float(v), 4) for v in pos],
        }


def collect_handheld_demo(
    task_name: str,
    out_demos_dir: str | Path = ROOT / "outputs" / "demos",
    out_media_dir: str | Path = ROOT / "outputs" / "media",
    record_hz: int = 50,
    video_fps: int = 25,
) -> dict:
    """Run handheld UMI F-3 hinged-gripper collection, save .npz trajectory, and export sync MP4."""
    ddir = Path(out_demos_dir)
    mdir = Path(out_media_dir)
    ddir.mkdir(parents=True, exist_ok=True)
    mdir.mkdir(parents=True, exist_ok=True)

    wps = _task_waypoints(task_name)
    tcp_offset = np.array(GRIPPER_GEOM.tcp_local, dtype=np.float64)
    init_tcp = wps[0][0]
    init_grip = init_tcp - tcp_offset

    xml = build_task_scene_xml(task_name, robot_mode=False, init_pos=tuple(init_grip.tolist()))
    model = mujoco.MjModel.from_xml_string(xml)
    data = mujoco.MjData(model)

    mocap_id = model.body_mocapid[mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "mocap_gripper")]
    grip_bid = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "gripper_base")
    site_slam = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_SITE, "slam_site")
    site_tcp = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_SITE, "tcp_site")

    data.mocap_pos[mocap_id] = init_grip
    data.mocap_quat[mocap_id] = np.array([1.0, 0.0, 0.0, 0.0])
    data.ctrl[:] = wps[0][1]
    for _ in range(100):
        mujoco.mj_step(model, data)

    dt = float(model.opt.timestep)
    rec_every = max(1, int(round(1.0 / (dt * record_hz))))
    vid_every = max(1, int(round(record_hz / video_fps)))

    timestamps = []
    slam_pos = []
    slam_quat = []
    tcp_pos_true = []
    tcp_quat_true = []
    jaw_angle_rad = []
    frames = []

    renderer = mujoco.Renderer(model, height=360, width=480)
    f_hud = load_font(13)
    f_title = load_font(15)

    step_idx = 0
    rec_idx = 0
    cur_tcp, cur_ang, _ = wps[0]
    try:
        for nxt_tcp, nxt_ang, dur in wps:
            n_steps = max(1, int(round(dur / dt)))
            for k in range(n_steps):
                s = _smoothstep((k + 1) / n_steps)
                tcp_cmd = cur_tcp + (nxt_tcp - cur_tcp) * s
                ang_cmd = cur_ang + (nxt_ang - cur_ang) * s
                grip_cmd = tcp_cmd - tcp_offset

                data.mocap_pos[mocap_id] = grip_cmd
                data.mocap_quat[mocap_id] = np.array([1.0, 0.0, 0.0, 0.0])
                data.ctrl[0] = ang_cmd
                data.ctrl[1] = ang_cmd
                mujoco.mj_step(model, data)

                if step_idx % rec_every == 0:
                    mujoco.mj_forward(model, data)
                    t_now = step_idx * dt
                    g_rot = R.from_matrix(data.xmat[grip_bid].reshape(3, 3))
                    sl_p = data.site_xpos[site_slam].copy()
                    tcp_p = data.site_xpos[site_tcp].copy()

                    timestamps.append(t_now)
                    slam_pos.append(sl_p)
                    slam_quat.append(_rot_to_mj_quat(g_rot))
                    tcp_pos_true.append(tcp_p)
                    tcp_quat_true.append(_rot_to_mj_quat(g_rot))
                    jaw_angle_rad.append(float(ang_cmd))

                    if rec_idx % vid_every == 0:
                        renderer.update_scene(data, camera="ext_cam")
                        ext_rgb = renderer.render().copy()
                        renderer.update_scene(data, camera="wrist_cam")
                        wr_rgb = renderer.render().copy()

                        canvas = Image.new("RGB", (980, 444), (15, 23, 42))
                        dc = ImageDraw.Draw(canvas)
                        title = "抓水杯放托盘" if task_name == "cup_pick_place" else "圆销插孔 (3mm 间隙)"
                        dc.text((16, 10), f"第 3 步 · 手持蓝白 UMI-F3 采集  |  {title}", fill=(248, 250, 252), font=f_title)
                        canvas.paste(Image.fromarray(ext_rgb), (8, 40))
                        canvas.paste(Image.fromarray(wr_rgb), (492, 40))
                        dc.rectangle([(8, 40), (488, 66)], fill=(15, 23, 42))
                        dc.text((16, 45), "第三视角 (蓝白铰链夹爪 + 魔术贴指套)", fill=(220, 228, 240), font=f_hud)
                        dc.rectangle([(492, 40), (972, 66)], fill=(15, 23, 42))
                        dc.text((500, 45), "顶部广角 RGB 第一视角 (FOV 82°)", fill=(220, 228, 240), font=f_hud)
                        total_deg = math.degrees(2.0 * ang_cmd)
                        hud = (
                            f"t = {t_now:4.2f} s   |   夹爪开合角 = {total_deg:4.1f}°   |   "
                            f"SLAM XYZ = ({sl_p[0]*1000:+5.0f}, {sl_p[1]*1000:+5.0f}, {sl_p[2]*1000:4.0f}) mm"
                        )
                        dc.text((18, 412), hud, fill=(147, 197, 253), font=f_hud)
                        frames.append(np.asarray(canvas))
                    rec_idx += 1
                step_idx += 1
            cur_tcp = nxt_tcp
            cur_ang = nxt_ang

        for _ in range(250):
            mujoco.mj_step(model, data)
    finally:
        renderer.close()

    outcome = _eval_task_outcome(task_name, model, data)
    npz_path = ddir / f"{task_name}_demo.npz"
    np.savez_compressed(
        npz_path,
        timestamps=np.asarray(timestamps, dtype=np.float64),
        slam_pos=np.asarray(slam_pos, dtype=np.float64),
        slam_quat=np.asarray(slam_quat, dtype=np.float64),
        tcp_pos_true=np.asarray(tcp_pos_true, dtype=np.float64),
        tcp_quat_true=np.asarray(tcp_quat_true, dtype=np.float64),
        jaw_angle_rad=np.asarray(jaw_angle_rad, dtype=np.float64),
        jaw_angle_deg=np.degrees(2.0 * np.asarray(jaw_angle_rad, dtype=np.float64)),
    )

    mp4_path = mdir / f"{task_name}_collect_sync.mp4"
    write_mp4(mp4_path, frames, fps=video_fps)

    summary = {
        "task": task_name,
        "n_samples": len(timestamps),
        "duration_s": round(float(timestamps[-1]), 2),
        "video_frames": len(frames),
        "demo_npz": to_repo_path(npz_path),
        "sync_mp4": to_repo_path(mp4_path),
        "outcome": outcome,
    }
    (ddir / f"{task_name}_summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")
    print(
        f"[COLLECT] {task_name:15s} | samples={len(timestamps)} | {summary['duration_s']}s | "
        f"success={outcome['success']} ({outcome['label_zh']}) | err={outcome['target_error_mm']} mm",
        flush=True,
    )
    return summary


if __name__ == "__main__":
    for t in ("cup_pick_place", "peg_in_hole"):
        collect_handheld_demo(t)
