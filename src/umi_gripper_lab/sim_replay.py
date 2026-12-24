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
from .sim_collect import _eval_task_outcome

# 6 standard calibration-error conditions replayed with real H.264 MP4 export
ERROR_CONDITIONS: list[dict] = [
    {"id": "calibrated", "label_zh": "标定准确", "short_zh": "0 mm / 0°", "tx_mm": 0.0, "rot_y_deg": 0.0},
    {"id": "trans_5mm", "label_zh": "偏 5 mm", "short_zh": "+5 mm / 0°", "tx_mm": 5.0, "rot_y_deg": 0.0},
    {"id": "trans_10mm", "label_zh": "偏 10 mm", "short_zh": "+10 mm / 0°", "tx_mm": 10.0, "rot_y_deg": 0.0},
    {"id": "rot_2deg", "label_zh": "歪 2°", "short_zh": "0 mm / -2°", "tx_mm": 0.0, "rot_y_deg": -2.0},
    {"id": "rot_5deg", "label_zh": "歪 5°", "short_zh": "0 mm / -5°", "tx_mm": 0.0, "rot_y_deg": -5.0},
    {"id": "combo_5mm_2deg", "label_zh": "偏 5 mm + 歪 2°", "short_zh": "+5 mm / -2°", "tx_mm": 5.0, "rot_y_deg": -2.0},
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


def run_single_replay(
    task_name: str,
    demo_npz: str | Path,
    cond: dict,
    out_mp4: str | Path | None = None,
    video_fps: int = 25,
) -> dict:
    """Replay a recorded handheld demo on the robot-mounted gripper with SE(3) error at the tracker mount."""
    demo = np.load(str(demo_npz))
    ts = demo["timestamps"]
    tr_pos = demo["tracker_pos"]
    tr_quat = demo["tracker_quat"]
    grip_w = demo["gripper_width"]

    # True rigid transform from tracker mount to TCP & gripper base
    T_g_tr_true = _pose_to_mat(np.array(GRIPPER_GEOM.tracker_local), R.identity())
    T_g_tcp_true = _pose_to_mat(np.array(GRIPPER_GEOM.tcp_local), R.identity())
    T_tr_tcp_true = np.linalg.inv(T_g_tr_true) @ T_g_tcp_true
    T_tcp_g_true = np.linalg.inv(T_g_tcp_true)

    # Assembly error lives AT the blue tracker mount -> naturally amplified by 168 mm lever arm!
    tx_m = float(cond["tx_mm"]) / 1000.0
    rot_deg = float(cond["rot_y_deg"])
    T_err = _pose_to_mat(
        np.array([tx_m, 0.0, 0.0], dtype=np.float64),
        R.from_euler("xyz", [0.0, rot_deg, 0.0], degrees=True),
    )
    T_tr_tcp_wrong = np.linalg.inv(T_err) @ T_tr_tcp_true
    eff_tcp_shift_mm = float(np.linalg.norm(T_tr_tcp_wrong[:3, 3] - T_tr_tcp_true[:3, 3]) * 1000.0)

    # Compute first command to initialize gripper cleanly
    T_w_tr0 = _pose_to_mat(tr_pos[0], _mj_quat_to_rot(tr_quat[0]))
    T_w_g0 = T_w_tr0 @ T_tr_tcp_wrong @ T_tcp_g_true

    xml = build_task_scene_xml(task_name, robot_mode=True, init_pos=tuple(T_w_g0[:3, 3].tolist()))
    model = mujoco.MjModel.from_xml_string(xml)
    data = mujoco.MjData(model)
    mocap_id = model.body_mocapid[mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "mocap_gripper")]

    data.mocap_pos[mocap_id] = T_w_g0[:3, 3]
    data.mocap_quat[mocap_id] = _mat_to_mj_quat(T_w_g0)
    data.ctrl[:] = 0.5 * float(grip_w[0])
    for _ in range(80):
        mujoco.mj_step(model, data)

    dt = float(model.opt.timestep)
    substeps = max(1, int(round((ts[1] - ts[0]) / dt))) if len(ts) > 1 else 10
    vid_every = max(1, int(round((1.0 / (ts[1] - ts[0])) / video_fps))) if len(ts) > 1 else 2

    renderer = mujoco.Renderer(model, height=400, width=640) if out_mp4 else None
    frames = []
    f_hud = load_font(14)
    f_badge = load_font(16)

    try:
        for i in range(len(ts)):
            T_w_tr = _pose_to_mat(tr_pos[i], _mj_quat_to_rot(tr_quat[i]))
            T_w_g_cmd = T_w_tr @ T_tr_tcp_wrong @ T_tcp_g_true
            half_w = 0.5 * float(grip_w[i])

            data.mocap_pos[mocap_id] = T_w_g_cmd[:3, 3]
            data.mocap_quat[mocap_id] = _mat_to_mj_quat(T_w_g_cmd)
            data.ctrl[0] = half_w
            data.ctrl[1] = half_w
            for _ in range(substeps):
                mujoco.mj_step(model, data)

            if renderer is not None and (i % vid_every == 0):
                renderer.update_scene(data, camera="ext_cam")
                rgb = renderer.render().copy()
                im = Image.fromarray(rgb)
                dr = ImageDraw.Draw(im)
                dr.rectangle([(0, 0), (640, 38)], fill=(17, 24, 39))
                t_label = "Cup Pick & Place" if task_name == "cup_pick_place" else "Peg-in-Hole (3mm gap)"
                dr.text(
                    (12, 9),
                    f"Robot Replay · {t_label}  |  err: {cond['short_zh']}  (tip shift {eff_tcp_shift_mm:.1f} mm)",
                    fill=(248, 250, 252),
                    font=f_hud,
                )
                frames.append(np.asarray(im))

        # Settle tail
        for k in range(300):
            mujoco.mj_step(model, data)
            if renderer is not None and (k % 40 == 0):
                renderer.update_scene(data, camera="ext_cam")
                frames.append(renderer.render().copy())

        outcome = _eval_task_outcome(task_name, model, data)
        if out_mp4 and frames:
            # Stamp crisp outcome banner on the final hold frames
            banner_col = (22, 163, 74) if outcome["success"] else (220, 56, 56)
            status_txt = f"{'PASS' if outcome['success'] else 'FAIL'} · {outcome['label_zh']} (offset {outcome['target_error_mm']} mm)"
            for fi in range(max(0, len(frames) - 10), len(frames)):
                im = Image.fromarray(frames[fi])
                dr = ImageDraw.Draw(im)
                dr.rectangle([(0, 356), (640, 400)], fill=banner_col)
                dr.text((16, 367), status_txt, fill=(255, 255, 255), font=f_badge)
                frames[fi] = np.asarray(im)
            iio.imwrite(str(out_mp4), np.stack(frames, axis=0), fps=video_fps, codec="libx264")
    finally:
        if renderer is not None:
            renderer.close()

    return {
        "task": task_name,
        "cond_id": cond["id"],
        "label_zh": cond["label_zh"],
        "short_zh": cond["short_zh"],
        "tx_mm": cond["tx_mm"],
        "rot_y_deg": cond["rot_y_deg"],
        "effective_tip_shift_mm": round(eff_tcp_shift_mm, 1),
        "video_mp4": str(out_mp4) if out_mp4 else None,
        **outcome,
    }


def draw_tolerance_ruler(sweep: dict, out_path: Path) -> None:
    """Render a zero-jargon red/green tolerance ruler chart for both tasks."""
    w, h = 1280, 540
    img = Image.new("RGB", (w, h), (248, 250, 252))
    draw = ImageDraw.Draw(img)

    draw.rectangle([(0, 0), (w, 72)], fill=(17, 24, 39))
    draw.text((28, 15), "Calibration Tolerance Ruler (Green = Task Succeeded, Red = Failed)", fill=(248, 250, 252), font=load_font(22))
    draw.text((28, 45), "Because tracker sits 168 mm from fingertips, even a small mount tilt swings the tip several millimeters", fill=(176, 190, 212), font=load_font(13))

    green = (22, 163, 74)
    red = (220, 68, 68)
    ink = (17, 24, 39)
    muted = (82, 96, 117)

    def _row_panel(y0: int, title: str, vals: list[float], unit: str, cup_ok: list[bool], peg_ok: list[bool]) -> None:
        draw.rounded_rectangle([(28, y0), (1252, y0 + 196)], radius=12, fill=(255, 255, 255), outline=(214, 221, 232), width=2)
        draw.text((50, y0 + 16), title, fill=ink, font=load_font(16))
        cell_w = int(930 / len(vals))
        gap = 8
        for r_idx, (t_lbl, oks) in enumerate([("Cup Pick & Place", cup_ok), ("Peg-in-Hole (3mm)", peg_ok)]):
            ry = y0 + 58 + r_idx * 58
            draw.text((50, ry + 12), t_lbl, fill=muted, font=load_font(14))
            for i, (v, ok) in enumerate(zip(vals, oks)):
                bx0 = 260 + i * cell_w
                bx1 = bx0 + cell_w - gap
                draw.rounded_rectangle([(bx0, ry), (bx1, ry + 42)], radius=7, fill=green if ok else red)
                txt = f"{v:g}{unit}"
                tb = draw.textbbox((0, 0), txt, font=load_font(13))
                draw.text(((bx0 + bx1) / 2 - (tb[2] - tb[0]) / 2, ry + 6), txt, fill=(255, 255, 255), font=load_font(13))
                st = "PASS" if ok else "FAIL"
                sb = draw.textbbox((0, 0), st, font=load_font(10))
                draw.text(((bx0 + bx1) / 2 - (sb[2] - sb[0]) / 2, ry + 24), st, fill=(240, 253, 244) if ok else (254, 242, 242), font=load_font(10))

    _row_panel(
        96,
        "1. Translation Offset at Tracker Mount (0° tilt)",
        sweep["trans_mm"], " mm",
        sweep["cup_trans_ok"],
        sweep["peg_trans_ok"],
    )
    _row_panel(
        314,
        "2. Rotation Tilt at Tracker Mount (0 mm offset, amplified by 168 mm lever arm)",
        sweep["rot_deg"], "°",
        sweep["cup_rot_ok"],
        sweep["peg_rot_ok"],
    )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(str(out_path))


def run_all_replays(
    demos_dir: str | Path = ROOT / "outputs" / "demos",
    media_dir: str | Path = ROOT / "outputs" / "media",
    out_json: str | Path = ROOT / "outputs" / "replay_results.json",
) -> dict:
    ddir = Path(demos_dir)
    mdir = Path(media_dir)
    mdir.mkdir(parents=True, exist_ok=True)

    replays: dict[str, list[dict]] = {}
    for task in ("cup_pick_place", "peg_in_hole"):
        npz_p = ddir / f"{task}_demo.npz"
        task_res = []
        print(f"=== Replaying 6 calibration-error conditions on {task} ===", flush=True)
        for cond in ERROR_CONDITIONS:
            mp4_p = mdir / f"replay_{task}_{cond['id']}.mp4"
            r = run_single_replay(task, npz_p, cond, out_mp4=mp4_p)
            task_res.append(r)
            print(
                f"  [{cond['id']:15s}] tip_shift={r['effective_tip_shift_mm']:4.1f}mm | "
                f"{'PASS' if r['success'] else 'FAIL'} | {r['label_zh']:10s} | err={r['target_error_mm']}mm",
                flush=True,
            )
        replays[task] = task_res

    # Headless tolerance boundary sweep
    print("=== Running headless tolerance boundary sweep ===", flush=True)
    trans_vals = [0.0, 2.0, 4.0, 6.0, 8.0, 10.0, 12.0]
    rot_vals = [0.0, 0.5, 1.0, 1.5, 2.0, 3.0, 4.0, 5.0]
    sweep = {
        "trans_mm": trans_vals,
        "rot_deg": rot_vals,
        "cup_trans_ok": [],
        "peg_trans_ok": [],
        "cup_rot_ok": [],
        "peg_rot_ok": [],
    }
    for v in trans_vals:
        c = {"id": f"t_{v}", "label_zh": "", "short_zh": "", "tx_mm": v, "rot_y_deg": 0.0}
        sweep["cup_trans_ok"].append(run_single_replay("cup_pick_place", ddir / "cup_pick_place_demo.npz", c)["success"])
        sweep["peg_trans_ok"].append(run_single_replay("peg_in_hole", ddir / "peg_in_hole_demo.npz", c)["success"])
    for a in rot_vals:
        c = {"id": f"r_{a}", "label_zh": "", "short_zh": "", "tx_mm": 0.0, "rot_y_deg": a}
        sweep["cup_rot_ok"].append(run_single_replay("cup_pick_place", ddir / "cup_pick_place_demo.npz", c)["success"])
        sweep["peg_rot_ok"].append(run_single_replay("peg_in_hole", ddir / "peg_in_hole_demo.npz", c)["success"])

    ruler_path = mdir / "tolerance_ruler.png"
    draw_tolerance_ruler(sweep, ruler_path)

    payload = {
        "lever_arm_mm": round(GRIPPER_GEOM.lever_arm_m * 1000.0, 1),
        "conditions": ERROR_CONDITIONS,
        "replays": replays,
        "sweep": sweep,
        "tolerance_ruler_png": str(ruler_path),
    }
    Path(out_json).write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Saved {out_json} and {ruler_path}", flush=True)
    return payload


if __name__ == "__main__":
    run_all_replays()
