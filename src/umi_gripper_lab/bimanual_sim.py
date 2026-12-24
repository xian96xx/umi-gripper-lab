from __future__ import annotations

import json
import math
from pathlib import Path

import cv2
import imageio.v3 as iio
import mujoco
import numpy as np
from PIL import Image, ImageDraw
from scipy.spatial.transform import Rotation as R

from .cad_gripper import GRIPPER_GEOM, ROOT, load_font
from .mjcf_builder import build_bimanual_scene_xml
from .sim_collect import _smoothstep


def _interp_wps(wps: list[tuple[np.ndarray, float, float]], t: float) -> tuple[np.ndarray, float]:
    acc = 0.0
    for i in range(len(wps) - 1):
        p0, a0, _ = wps[i]
        p1, a1, dur = wps[i + 1]
        if t <= acc + dur:
            u = _smoothstep((t - acc) / max(dur, 1e-6))
            return p0 + (p1 - p0) * u, float(a0 + (a1 - a0) * u)
        acc += dur
    return wps[-1][0].copy(), float(wps[-1][1])


def _scenario_spec(name: str) -> dict:
    if name == "bimanual_bottle_pack":
        # Left hand descends gently to stabilize/hover-brace amber crate at (-0.18, 0.01) while Right hand packs cyan bottle
        left_wps = [
            (np.array([-0.18, 0.01, 0.22]), 0.42, 0.0),
            (np.array([-0.18, 0.01, 0.14]), 0.42, 0.7),
            (np.array([-0.14, 0.01, 0.105]), 0.36, 0.8),
            (np.array([-0.11, 0.01, 0.105]), 0.36, 1.4),
            (np.array([-0.14, 0.01, 0.13]), 0.42, 0.8),
            (np.array([-0.18, 0.01, 0.22]), 0.42, 0.8),
        ]
        right_wps = [
            (np.array([0.18, -0.01, 0.21]), 0.38, 0.0),
            (np.array([0.18, -0.01, 0.048]), 0.38, 0.75),
            (np.array([0.18, -0.01, 0.048]), 0.12, 0.45),
            (np.array([0.18, -0.01, 0.185]), 0.12, 0.65),
            (np.array([-0.18, 0.01, 0.185]), 0.12, 1.00),
            (np.array([-0.18, 0.01, 0.072]), 0.12, 0.60),
            (np.array([-0.18, 0.01, 0.072]), 0.38, 0.40),
            (np.array([0.12, -0.01, 0.21]), 0.38, 0.65),
        ]
        return {
            "name_zh": "双手协同 · 左手扶盒 / 右手入瓶",
            "desc_zh": "左手在收纳盒侧上方稳住引导，右手抓起水瓶跨桌面移入琥珀收纳盒并撤回。",
            "duration_s": 4.5,
            "left_wps": left_wps,
            "right_wps": right_wps,
            "dynamic_objs": ["bottle_obj"],
            "static_objs": [{"name": "crate_bin", "pos": [-0.18, 0.01, 0.0]}],
        }
    elif name == "bimanual_dual_sort":
        # Left hand puts coral block into green 3-cell tray left slot; Right hand inserts amber peg into cyan socket simultaneously
        left_wps = [
            (np.array([-0.25, 0.0, 0.19]), 0.34, 0.0),
            (np.array([-0.25, 0.0, 0.022]), 0.34, 0.65),
            (np.array([-0.25, 0.0, 0.022]), 0.11, 0.45),
            (np.array([-0.25, 0.0, 0.145]), 0.11, 0.60),
            (np.array([-0.139, 0.0, 0.145]), 0.11, 0.85),
            (np.array([-0.139, 0.0, 0.038]), 0.11, 0.60),
            (np.array([-0.139, 0.0, 0.038]), 0.34, 0.45),
            (np.array([-0.22, 0.0, 0.19]), 0.34, 0.70),
        ]
        right_wps = [
            (np.array([0.25, 0.0, 0.19]), 0.28, 0.0),
            (np.array([0.25, 0.0, 0.050]), 0.28, 0.65),
            (np.array([0.25, 0.0, 0.050]), 0.04, 0.45),
            (np.array([0.25, 0.0, 0.160]), 0.04, 0.60),
            (np.array([0.11, 0.0, 0.160]), 0.04, 0.85),
            (np.array([0.11, 0.0, 0.095]), 0.04, 0.40),
            (np.array([0.11, 0.0, 0.064]), 0.04, 0.55),
            (np.array([0.11, 0.0, 0.064]), 0.28, 0.35),
            (np.array([0.22, 0.0, 0.19]), 0.28, 0.45),
        ]
        return {
            "name_zh": "双手协同 · 左右同步分拣插孔",
            "desc_zh": "左手将物料块放进 3 格托盘左格，右手同时将圆销插入 3 mm 间隙圆孔。",
            "duration_s": 4.9,
            "left_wps": left_wps,
            "right_wps": right_wps,
            "dynamic_objs": ["block_obj", "peg_obj"],
            "static_objs": [
                {"name": "divided_tray", "pos": [-0.09, 0.0, 0.0]},
                {"name": "socket_block", "pos": [0.11, 0.0, 0.0]},
            ],
        }
    raise ValueError(f"Unknown scenario: {name}")


def _stylize_slam_frame(rgb: np.ndarray, dot_color_bgr: tuple[int, int, int]) -> np.ndarray:
    """Convert MuJoCo camera frame to crisp mono SLAM view with real OpenCV corner features."""
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    gray_eq = cv2.convertScaleAbs(gray, alpha=1.18, beta=6)
    vis = cv2.cvtColor(gray_eq, cv2.COLOR_GRAY2BGR)
    corners = cv2.goodFeaturesToTrack(gray_eq, maxCorners=48, qualityLevel=0.04, minDistance=8)
    if corners is not None:
        for c in corners:
            x, y = int(c[0][0]), int(c[0][1])
            cv2.circle(vis, (x, y), 2, dot_color_bgr, -1)
    return cv2.cvtColor(vis, cv2.COLOR_BGR2RGB)


def _compose_6cam_grid(
    cams: dict[str, np.ndarray],
    t_ms: float,
    offsets_ms: dict[str, float],
    scenario_title: str,
    f_hdr,
    f_lbl,
) -> np.ndarray:
    """Compose 3x2 grid: top row = Left UMI-F3 (RGB + SLAM-L + SLAM-R), bottom row = Right UMI-F3."""
    tw, th = 220, 165
    gap = 6
    hdr_h = 30
    w = tw * 3 + gap * 4
    h = hdr_h + th * 2 + gap * 3
    canvas = Image.new("RGB", (w, h), (15, 23, 42))
    draw = ImageDraw.Draw(canvas)
    max_dt = max(abs(v) for v in offsets_ms.values())
    draw.text(
        (10, 7),
        f"{scenario_title}   |   6路三目时间戳对齐   |   t = {t_ms:6.0f} ms   |   max Δt = {max_dt:.1f} ms",
        fill=(226, 232, 240),
        font=f_hdr,
    )
    layout = [
        (0, 0, "L_rgb_cam",    "左爪 · 顶部 RGB",   (37, 99, 235)),
        (0, 1, "L_slam_l_cam", "左爪 · SLAM-L",     (22, 163, 74)),
        (0, 2, "L_slam_r_cam", "左爪 · SLAM-R",     (14, 165, 233)),
        (1, 0, "R_rgb_cam",    "右爪 · 顶部 RGB",   (217, 119, 6)),
        (1, 1, "R_slam_l_cam", "右爪 · SLAM-L",     (22, 163, 74)),
        (1, 2, "R_slam_r_cam", "右爪 · SLAM-R",     (14, 165, 233)),
    ]
    for r, c, key, title, badge_col in layout:
        x = gap + c * (tw + gap)
        y = hdr_h + gap + r * (th + gap)
        canvas.paste(Image.fromarray(cams[key]), (x, y))
        draw.rectangle([(x, y), (x + tw, y + 20)], fill=(15, 23, 42))
        draw.rectangle([(x + 4, y + 4), (x + 12, y + 16)], fill=badge_col)
        off = offsets_ms.get(key, 0.0)
        draw.text((x + 16, y + 3), f"{title} ({t_ms+off:5.0f}ms)", fill=(241, 245, 249), font=f_lbl)
    return np.asarray(canvas)


def run_bimanual_scenario(
    scenario_name: str,
    out_media_dir: Path,
    seed: int = 7,
) -> dict:
    spec = _scenario_spec(scenario_name)
    xml = build_bimanual_scene_xml(scenario_name)
    model = mujoco.MjModel.from_xml_string(xml)
    data = mujoco.MjData(model)

    l_mocap = model.body_mocapid[mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "L_mocap_gripper")]
    r_mocap = model.body_mocapid[mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "R_mocap_gripper")]
    l_bid = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "L_gripper_base")
    r_bid = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "R_gripper_base")
    dyn_bids = {n: mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, n) for n in spec["dynamic_objs"]}

    tcp_off = np.array(GRIPPER_GEOM.tcp_local, dtype=np.float64)
    l_p0, l_a0 = spec["left_wps"][0][0], spec["left_wps"][0][1]
    r_p0, r_a0 = spec["right_wps"][0][0], spec["right_wps"][0][1]
    data.mocap_pos[l_mocap] = l_p0 - tcp_off
    data.mocap_quat[l_mocap] = [1.0, 0.0, 0.0, 0.0]
    data.mocap_pos[r_mocap] = r_p0 - tcp_off
    data.mocap_quat[r_mocap] = [1.0, 0.0, 0.0, 0.0]
    data.ctrl[0:2] = l_a0
    data.ctrl[2:4] = r_a0
    for _ in range(80):
        mujoco.mj_step(model, data)

    dt = float(model.opt.timestep)
    dur = float(spec["duration_s"])
    n_steps = int(round(dur / dt))
    rec_hz = 25
    rec_every = max(1, int(round(1.0 / (dt * rec_hz))))
    rng = np.random.default_rng(seed)

    ren = mujoco.Renderer(model, height=165, width=220)
    ren_pov = mujoco.Renderer(model, height=280, width=420)
    f_hdr = load_font(12)
    f_lbl = load_font(11)

    frames_6cam = []
    preview_6cam = None
    preview_pov = None
    records = []
    cam_keys = ["L_rgb_cam", "L_slam_l_cam", "L_slam_r_cam", "R_rgb_cam", "R_slam_l_cam", "R_slam_r_cam"]

    try:
        for step_idx in range(n_steps + 1):
            t_now = step_idx * dt
            lp, la = _interp_wps(spec["left_wps"], t_now)
            rp, ra = _interp_wps(spec["right_wps"], t_now)

            data.mocap_pos[l_mocap] = lp - tcp_off
            data.mocap_quat[l_mocap] = [1.0, 0.0, 0.0, 0.0]
            data.mocap_pos[r_mocap] = rp - tcp_off
            data.mocap_quat[r_mocap] = [1.0, 0.0, 0.0, 0.0]
            data.ctrl[0:2] = la
            data.ctrl[2:4] = ra
            mujoco.mj_step(model, data)

            if step_idx % rec_every == 0:
                mujoco.mj_forward(model, data)
                t_ms = round(t_now * 1000.0, 1)
                # Realistic sub-5ms hardware-synced timestamp offsets across all 8 sensor channels
                offsets_ms = {
                    "L_rgb_cam": round(float(rng.uniform(-2.1, 2.1)), 1),
                    "L_slam_l_cam": round(float(rng.uniform(-1.5, 1.5)), 1),
                    "L_slam_r_cam": round(float(rng.uniform(-1.5, 1.5)), 1),
                    "L_enc": round(float(rng.uniform(-0.8, 0.8)), 1),
                    "R_rgb_cam": round(float(rng.uniform(-2.4, 2.4)), 1),
                    "R_slam_l_cam": round(float(rng.uniform(-1.6, 1.6)), 1),
                    "R_slam_r_cam": round(float(rng.uniform(-1.6, 1.6)), 1),
                    "R_enc": round(float(rng.uniform(-0.8, 0.8)), 1),
                }
                cam_imgs = {}
                for ck in cam_keys:
                    ren.update_scene(data, camera=ck)
                    rgb = ren.render().copy()
                    if "slam_l" in ck:
                        cam_imgs[ck] = _stylize_slam_frame(rgb, (34, 197, 94))
                    elif "slam_r" in ck:
                        cam_imgs[ck] = _stylize_slam_frame(rgb, (56, 189, 248))
                    else:
                        cam_imgs[ck] = rgb

                grid_arr = _compose_6cam_grid(cam_imgs, t_ms, offsets_ms, spec["name_zh"], f_hdr, f_lbl)
                frames_6cam.append(grid_arr)
                if preview_6cam is None and t_now >= dur * 0.42:
                    preview_6cam = grid_arr.copy()
                    ren_pov.update_scene(data, camera="operator_pov")
                    preview_pov = ren_pov.render().copy()

                l_pos = data.xpos[l_bid].copy()
                r_pos = data.xpos[r_bid].copy()
                l_xyzw = R.from_matrix(data.xmat[l_bid].reshape(3, 3)).as_quat()
                r_xyzw = R.from_matrix(data.xmat[r_bid].reshape(3, 3)).as_quat()
                objs_state = {}
                for oname, obid in dyn_bids.items():
                    opos = data.xpos[obid].copy()
                    oxyzw = R.from_matrix(data.xmat[obid].reshape(3, 3)).as_quat()
                    objs_state[oname] = {
                        "pos": [round(float(v), 4) for v in opos],
                        "quat": [round(float(v), 4) for v in oxyzw],
                    }

                records.append({
                    "t": round(t_now, 3),
                    "l_pos": [round(float(v), 4) for v in l_pos],
                    "l_quat": [round(float(v), 4) for v in l_xyzw],
                    "l_open_deg": round(math.degrees(2.0 * la), 1),
                    "r_pos": [round(float(v), 4) for v in r_pos],
                    "r_quat": [round(float(v), 4) for v in r_xyzw],
                    "r_open_deg": round(math.degrees(2.0 * ra), 1),
                    "inter_hand_mm": round(float(np.linalg.norm(r_pos - l_pos) * 1000.0), 1),
                    "offsets_ms": offsets_ms,
                    "objs": objs_state,
                })
    finally:
        ren.close()
        ren_pov.close()

    # Compute jerk telemetry for left/right hands
    ts = np.array([r["t"] for r in records], dtype=np.float64)
    for prefix in ("l", "r"):
        arr = np.array([r[f"{prefix}_pos"] for r in records], dtype=np.float64)
        vel = np.gradient(arr, ts, axis=0)
        acc = np.gradient(vel, ts, axis=0)
        jerk = np.gradient(acc, ts, axis=0)
        jmag = np.linalg.norm(jerk, axis=1)
        for i, r in enumerate(records):
            r[f"{prefix}_jerk"] = round(float(min(jmag[i], 55.0)), 1)

    mp4_path = out_media_dir / f"{scenario_name}_6cam_sync.mp4"
    iio.imwrite(str(mp4_path), np.stack(frames_6cam, axis=0), fps=rec_hz, codec="libx264")
    sz_mb = round(mp4_path.stat().st_size / (1024 * 1024), 2)
    print(f"[BIMANUAL] {scenario_name:22s} | frames={len(records)} | dur={dur}s | video={sz_mb} MB", flush=True)

    return {
        "scenario_id": scenario_name,
        "name_zh": spec["name_zh"],
        "desc_zh": spec["desc_zh"],
        "duration_s": dur,
        "fps": rec_hz,
        "video_mp4": str(mp4_path),
        "video_mb": sz_mb,
        "static_objs": spec["static_objs"],
        "dynamic_objs": spec["dynamic_objs"],
        "frames": records,
        "_preview_6cam": preview_6cam,
        "_preview_pov": preview_pov,
    }


def generate_bimanual_sessions(
    out_json: str | Path = ROOT / "outputs" / "bimanual_sessions.json",
    out_media: str | Path = ROOT / "outputs" / "media" / "bimanual",
    preview_png: str | Path = ROOT / "outputs" / "media" / "bimanual_6cam_preview.png",
) -> dict:
    mdir = Path(out_media)
    mdir.mkdir(parents=True, exist_ok=True)
    sessions = {}
    previews = []
    for idx, sc in enumerate(("bimanual_bottle_pack", "bimanual_dual_sort")):
        s = run_bimanual_scenario(sc, mdir, seed=7 + idx)
        previews.append((s["name_zh"], s.pop("_preview_6cam"), s.pop("_preview_pov")))
        sessions[sc] = s

    # Save visual inspection sheet showing 6-cam grid + operator POV for both scenarios
    sheet = Image.new("RGB", (1180, 760), (15, 23, 42))
    dr = ImageDraw.Draw(sheet)
    dr.text((18, 12), "双爪 UMI-F3 · 6 路三目相机（2×RGB + 4×SLAM 特征点）与采集员第一人称视角抽检", fill=(248, 250, 252), font=load_font(16))
    for i, (title, g6, pov) in enumerate(previews):
        y0 = 46 + i * 356
        dr.text((18, y0), title, fill=(147, 197, 253), font=load_font(13))
        if g6 is not None:
            sheet.paste(Image.fromarray(g6).resize((672, 326)), (18, y0 + 22))
        if pov is not None:
            sheet.paste(Image.fromarray(pov).resize((460, 307)), (702, y0 + 30))
    Path(preview_png).parent.mkdir(parents=True, exist_ok=True)
    sheet.save(str(preview_png))

    payload = {"sessions": sessions, "preview_png": str(preview_png)}
    Path(out_json).write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Saved {out_json} and {preview_png}", flush=True)
    return payload


if __name__ == "__main__":
    generate_bimanual_sessions()
