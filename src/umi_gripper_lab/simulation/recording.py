"""One complete two-hand recording, written in the file formats the Data Viewer imports.

The right hand picks up a bottle, drops it, picks it up again and packs it into a crate that the left hand
holds. MuJoCo runs the scene once. Every sensor then samples that run with its own clock, rate and noise,
and a few known faults are put into the files, so that what the page finds can be compared with what was
injected. The injected values go to ``<recording>.truth.json`` next to the folder, so they are never imported with it.

All of it is Synthetic. The scene is drawn from plain boxes and cylinders.
"""
from __future__ import annotations

import json
import math
import re
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path

import av
import mujoco
import numpy as np
from scipy.spatial.transform import Rotation as R

from ..cad_gripper import GRIPPER_GEOM
from ..mjcf_builder import BOTTLE_R, build_bimanual_scene_xml
from ..provenance import SYNTHETIC
from ..sim_collect import _smoothstep
from .episode import _Contacts, gap_mm_from_half_angle
from .task_fsm import Obs, TaskFSM

RECORDING_ID = "REC-DEMO-01"
TASK_ID = "HOM-007"
SEED = 20261225
FPS, W, H = 30, 480, 360
IMU_HZ, POSE_HZ, GRIPPER_HZ, CAMPOSE_HZ = 200, 60, 100, 30
CAMERAS = {"ego": "operator_pov", "exo": "studio_cam", "left_wrist": "L_rgb_cam", "right_wrist": "R_rgb_cam"}
EGO_FOVY = 66.0
CRATE = np.array([-0.18, 0.01])

# What is wrong with this recording, on purpose. Offsets: how much later than the pose clock a stream stamps the same moment.
OFFSETS_MS = {"right_wrist": 120.0, "imu": -45.0}
EXO_DROPPED_S = (6.00, 6.45)             # frames that never reached the file
IMU_RIGHT_LOST_S = (7.60, 7.90)          # packets that never reached the file
TRACK_NOISE_M, TRACK_NOISE_DEG = 0.0002, 0.05
ACC_NOISE, GYRO_NOISE, JAW_NOISE_DEG = 0.04, 0.008, 0.08


@dataclass
class Move:
    """Go to a fingertip pose. ``until`` replaces the duration for a hand that waits for the other one."""

    tcp: np.ndarray
    rpy: tuple[float, float, float]
    jaw: float
    dur: float
    phase: str = ""
    until: Callable[[], bool] | None = None


class _Hand:
    def __init__(self, tcp, rpy, jaw: float, program: Iterator[Move]) -> None:
        self.p, self.e, self.jaw = np.array(tcp, float), np.array(rpy, float), float(jaw)
        self.from_ = (self.p.copy(), self.e.copy(), self.jaw)
        self.program, self.move, self.t, self.done = program, None, 0.0, False
        self.phases: list[list] = []

    def step(self, now: float, dt: float) -> None:
        if self.move is None or (self.move.until() if self.move.until else self.t >= self.move.dur - 1e-9):
            self.from_ = (self.p.copy(), self.e.copy(), self.jaw)
            self.move, self.t = next(self.program, None), 0.0
            if self.move is None:
                self.done = True
                return
            if self.move.phase and (not self.phases or self.phases[-1][1] != self.move.phase):
                self.phases.append([now, self.move.phase])
        self.t += dt
        s = _smoothstep(min(1.0, self.t / self.move.dur))
        p0, e0, j0 = self.from_
        self.p, self.e, self.jaw = p0 + (self.move.tcp - p0) * s, e0 + (np.array(self.move.rpy) - e0) * s, j0 + (self.move.jaw - j0) * s


def _right(bottle: Callable[[], np.ndarray], state: dict) -> Iterator[Move]:
    op, cl, grasp, high = 0.38, 0.12, 0.048, 0.185
    v = lambda x, y, z: np.array([x, y, z])  # noqa: E731
    b = bottle()
    yield Move(v(b[0], b[1], 0.13), (0, 4, 10), op, 0.9, "approach")
    yield Move(v(b[0], b[1], grasp), (0, 0, 10), op, 0.6, "approach")
    yield Move(v(b[0], b[1], grasp), (0, 0, 10), cl, 0.45, "grasp")
    yield Move(v(b[0], b[1], grasp + 0.030), (0, 0, 10), cl, 0.45, "lift")
    yield Move(v(b[0], b[1], grasp + 0.030), (0, 0, 10), op, 0.20, "lift")          # loses it
    yield Move(v(b[0], b[1], 0.150), (0, 6, 4), op, 0.55, "retreat")
    yield Move(v(b[0], b[1], 0.150), (0, 6, 4), op, 0.35, "retreat")
    b = bottle()
    yield Move(v(b[0], b[1], 0.13), (0, 3, -6), op, 0.45, "approach")
    yield Move(v(b[0], b[1], grasp), (0, 0, -6), op, 0.65, "approach")
    yield Move(v(b[0], b[1], grasp), (0, 0, -6), cl, 0.50, "grasp")
    yield Move(v(b[0], b[1], high), (0, -5, 0), cl, 0.75, "lift")
    yield Move(v(CRATE[0], CRATE[1], high), (0, -9, 14), cl, 1.30, "move")
    yield Move(v(CRATE[0], CRATE[1], 0.074), (0, 0, 14), cl, 0.85, "place")
    yield Move(v(CRATE[0], CRATE[1], 0.074), (0, 0, 14), op, 0.40, "release")
    yield Move(v(CRATE[0], CRATE[1], high), (0, 0, 8), op, 0.60, "retreat")
    state["packed"] = True
    yield Move(v(0.12, -0.02, 0.20), (0, 5, 0), op, 1.05, "retreat")


def _left(state: dict) -> Iterator[Move]:
    """Pinches the far wall of the crate, leaning outwards so that the other hand has room."""
    wall, lean = np.array([CRATE[0] - 0.068, CRATE[1], 0.064]), (0.0, 38.0, 0.0)
    above = wall + np.array([-0.03, 0.0, 0.10])
    yield Move(above, lean, 0.34, 1.1, "approach")
    yield Move(wall, lean, 0.34, 0.8, "approach")
    yield Move(wall, lean, 0.05, 0.45, "grasp")
    yield Move(wall, lean, 0.05, 0.6, "hold", until=lambda: bool(state.get("packed")))
    yield Move(wall, lean, 0.34, 0.35, "release")
    yield Move(np.array([-0.27, 0.0, 0.20]), (0.0, 12.0, 0.0), 0.34, 0.8, "retreat")


def scene_xml() -> str:
    """The project's two-hand scene, drawn with its own collision shapes, plus one IMU per gripper."""
    xml = build_bimanual_scene_xml("bimanual_bottle_pack")
    out = []
    for line in xml.splitlines():
        if 'name="bin_vis"' in line or 'name="bottle_vis"' in line or 'mesh name="obj_' in line:
            continue
        out.append(line.replace("0.86 0.56 0.24 0", "0.86 0.56 0.24 1").replace("0.16 0.68 0.72 0", "0.16 0.68 0.72 1"))
    sensors = "".join(f'<accelerometer name="{s}acc" site="{s}slam_site"/><gyro name="{s}gyro" site="{s}slam_site"/>' for s in ("L_", "R_"))
    return "\n".join(out).replace("</mujoco>", f"<sensor>{sensors}</sensor>\n</mujoco>")


def _tremor(rng: np.random.Generator) -> Callable[[float], tuple[np.ndarray, np.ndarray]]:
    """Slow drift of a hand that is never quite still: about 1 mm and 0.6 degrees."""
    f = np.array([0.31, 0.83, 1.70])
    a = np.array([1.0, 0.5, 0.22])[:, None]
    ph, qh = rng.uniform(0, 2 * math.pi, (3, 3)), rng.uniform(0, 2 * math.pi, (3, 3))
    return lambda t: ((a * np.sin(2 * math.pi * f[:, None] * t + ph)).sum(0) * 0.0010, (a * np.sin(2 * math.pi * f[:, None] * t + qh)).sum(0) * 0.6)


def simulate(seed: int = SEED) -> dict:
    """Run the scene once at 500 Hz. Returns states for rendering and the true signals."""
    rng = np.random.default_rng(seed)
    m = mujoco.MjModel.from_xml_string(scene_xml())
    m.cam_fovy[mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_CAMERA, CAMERAS["ego"])] = EGO_FOVY
    d = mujoco.MjData(m)
    name = lambda kind, n: mujoco.mj_name2id(m, kind, n)  # noqa: E731
    body, site = mujoco.mjtObj.mjOBJ_BODY, mujoco.mjtObj.mjOBJ_SITE
    mocap = [m.body_mocapid[name(body, f"{s}_mocap_gripper")] for s in "LR"]
    tcp = [name(site, f"{s}_tcp_site") for s in "LR"]
    hinge = [[m.jnt_qposadr[name(mujoco.mjtObj.mjOBJ_JOINT, f"{s}_{k}_hinge")] for k in ("left", "right")] for s in "LR"]
    sens = [[m.sensor_adr[name(mujoco.mjtObj.mjOBJ_SENSOR, f"{s}_{k}")] for k in ("acc", "gyro")] for s in "LR"]
    bottle = name(body, "bottle_obj")
    off, dt, state = np.array(GRIPPER_GEOM.tcp_local), float(m.opt.timestep), {}
    hands = [_Hand((-0.27, 0.0, 0.20), (0, 12, 0), 0.34, _left(state)), _Hand((0.15, -0.03, 0.21), (0, 6, 0), 0.38, _right(lambda: d.xpos[bottle].copy(), state))]
    shake = [_tremor(rng), _tremor(rng)]

    def drive(t: float) -> None:
        for i, h in enumerate(hands):
            dp, de = shake[i](t)
            q = R.from_euler("xyz", h.e + de, degrees=True)
            d.mocap_pos[mocap[i]] = h.p + dp - q.apply(off)
            d.mocap_quat[mocap[i]] = q.as_quat(scalar_first=True)
            d.ctrl[2 * i:2 * i + 2] = h.jaw

    for i, h in enumerate(hands):                   # start at rest in the first pose
        d.qpos[hinge[i]] = h.jaw
        adr = m.jnt_qposadr[name(mujoco.mjtObj.mjOBJ_JOINT, f"{'LR'[i]}_gripper_free")]
        q = R.from_euler("xyz", h.e, degrees=True)
        d.qpos[adr:adr + 3], d.qpos[adr + 3:adr + 7] = h.p - q.apply(off), q.as_quat(scalar_first=True)
    drive(0.0)
    for _ in range(300):
        mujoco.mj_step(m, d)

    contacts, fsm = _Contacts(m, "bottle_to_bin", prefix="R_"), TaskFSM()
    log: dict[str, list] = {k: [] for k in ("t", "qpos", "mpos", "mquat", "tcp", "quat", "jaw", "acc", "gyro")}
    t, tail = 0.0, 0.5
    while tail > 0:
        for h in hands:
            if not h.done:
                h.step(t, dt)
        drive(t)
        mujoco.mj_step(m, d)
        if len(log["t"]) % 5 == 0:
            touching, holding, supported, hit = contacts.read(d)
            o = d.xpos[bottle]
            inside = abs(o[0] - CRATE[0]) < 0.062 and abs(o[1] - CRATE[1]) < 0.044 and o[2] < 0.04
            fsm.step(Obs(t=t, gap_mm=gap_mm_from_half_angle(float(np.mean(d.qpos[hinge[1]]))), width_mm=BOTTLE_R * 0.86 * 2000, tcp=tuple(d.site_xpos[tcp[1]]),
                         obj=tuple(o), touching=touching, holding=holding, supported=supported, in_target=inside, collision=hit))
        log["t"].append(t)
        log["qpos"].append(d.qpos.copy()); log["mpos"].append(d.mocap_pos.copy()); log["mquat"].append(d.mocap_quat.copy())
        log["tcp"].append([d.site_xpos[k].copy() for k in tcp])
        log["quat"].append([R.from_matrix(d.site_xmat[k].reshape(3, 3)).as_quat() for k in tcp])
        log["jaw"].append([math.degrees(float(d.qpos[h[0]] + d.qpos[h[1]])) for h in hinge])
        log["acc"].append([d.sensordata[s[0]:s[0] + 3].copy() for s in sens])
        log["gyro"].append([d.sensordata[s[1]:s[1] + 3].copy() for s in sens])
        t += dt
        if all(h.done for h in hands):
            tail -= dt
    return {"model": m, "rng": rng, "dt": dt, "duration": t, "phases": [h.phases for h in hands], "events": fsm.events, "fsm": fsm.summary(),
            **{k: np.asarray(v) for k, v in log.items()}}


# ---------------------------------------------------------------------------
# Sensors
# ---------------------------------------------------------------------------
def _at(run: dict, key: str, t: np.ndarray, hand: int) -> np.ndarray:
    a = run[key][:, hand]
    a = a[:, None] if a.ndim == 1 else a
    return np.column_stack([np.interp(t, run["t"], a[:, k]) for k in range(a.shape[1])])


def _csv(path: Path, head: list[str], rows: list[list]) -> None:
    path.write_text("\n".join([",".join(head)] + [",".join(str(v) for v in r) for r in rows]) + "\n", encoding="utf-8", newline="\n")


def _num(v, digits: int) -> str:
    s = f"{float(v):.{digits}f}".rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


def write_sensors(run: dict, out: Path) -> None:
    rng, end = run["rng"], run["duration"]
    side = ("left", "right")
    imu_t = np.arange(0.0, end, 1.0 / IMU_HZ)
    box = np.ones(5) / 5                                   # the sensor averages over 10 ms, it does not see single solver steps
    smooth = {k: np.stack([np.stack([np.convolve(np.pad(run[k][:, h, c], 2, mode="edge"), box, "valid") for c in range(3)], 1) for h in range(2)], 1) for k in ("acc", "gyro")}
    rows = []
    for h in range(2):
        a = _at({**run, **smooth}, "acc", imu_t, h) + rng.normal(0, ACC_NOISE, (len(imu_t), 3))
        g = _at({**run, **smooth}, "gyro", imu_t, h) + rng.normal(0, GYRO_NOISE, (len(imu_t), 3))
        lost = (imu_t >= IMU_RIGHT_LOST_S[0]) & (imu_t < IMU_RIGHT_LOST_S[1]) if h == 1 else np.zeros(len(imu_t), bool)
        stamp = imu_t + OFFSETS_MS["imu"] / 1000.0
        rows += [[_num(stamp[k], 4), side[h], *(_num(v, 3) for v in a[k]), *(_num(v, 4) for v in g[k])] for k in np.flatnonzero(~lost)]
    _csv(out / "imu.csv", ["t_s", "side", "ax", "ay", "az", "gx", "gy", "gz"], rows)

    t = np.arange(0.0, end, 1.0 / GRIPPER_HZ)
    rows = []
    for h in range(2):
        deg = np.maximum(0.0, _at(run, "jaw", t, h)[:, 0] + rng.normal(0, JAW_NOISE_DEG, len(t)))
        rows += [[_num(t[k], 4), side[h], _num(deg[k], 2), _num(max(0.0, gap_mm_from_half_angle(math.radians(deg[k] / 2))), 2)] for k in range(len(t))]
    _csv(out / "gripper_state.csv", ["t_s", "side", "jaw_deg", "opening_mm"], rows)

    t = np.arange(0.0, end, 1.0 / POSE_HZ)
    rows = []
    for h in range(2):
        p = _at(run, "tcp", t, h) + rng.normal(0, TRACK_NOISE_M, (len(t), 3))
        q = _at(run, "quat", t, h)
        q = (R.from_rotvec(np.radians(rng.normal(0, TRACK_NOISE_DEG, (len(t), 3)))) * R.from_quat(q)).as_quat()
        q[q[:, 3] < 0] *= -1
        rows += [[_num(t[k], 4), side[h], *(_num(v, 5) for v in p[k]), *(_num(v, 5) for v in q[k])] for k in range(len(t))]
    _csv(out / "ee_pose.csv", ["t_s", "side", "x", "y", "z", "qx", "qy", "qz", "qw"], rows)


class Stage:
    """Puts the simulated state of any moment in front of any camera."""

    def __init__(self, run: dict) -> None:
        self.run, self.m = run, run["model"]
        self.d = mujoco.MjData(self.m)
        self.cam = {k: mujoco.mj_name2id(self.m, mujoco.mjtObj.mjOBJ_CAMERA, n) for k, n in CAMERAS.items()}
        head = _tremor(np.random.default_rng(SEED + 1))
        n = max(1, int(0.5 / run["dt"]))
        look = run["tcp"][:, 1].copy()                      # the head turns towards the working hand, a little late
        look = np.column_stack([np.convolve(np.pad(look[:, k], (n, 0), mode="edge"), np.ones(n + 1) / (n + 1), "valid") for k in range(3)])
        self.gaze = lambda i: np.array([0.55 * look[i, 0], 0.04 + 0.4 * look[i, 1], 0.05])
        self.eye = lambda t: np.array([0.0, -0.46, 0.42]) + 6.0 * head(t)[0]

    def set(self, t: float) -> None:
        r, d, m = self.run, self.d, self.m
        i = int(np.clip(round(t / r["dt"]), 0, len(r["t"]) - 1))
        d.qpos[:], d.mocap_pos[:], d.mocap_quat[:] = r["qpos"][i], r["mpos"][i], r["mquat"][i]
        eye, target = self.eye(r["t"][i]), self.gaze(i)
        z = eye - target
        z /= np.linalg.norm(z)
        x = np.cross([0.0, 0.0, 1.0], z)
        x /= np.linalg.norm(x)
        m.cam_pos[self.cam["ego"]] = eye
        m.cam_quat[self.cam["ego"]] = R.from_matrix(np.column_stack([x, np.cross(z, x), z])).as_quat(scalar_first=True)
        mujoco.mj_forward(m, d)

    def pose(self, cam: str) -> tuple[np.ndarray, R]:
        """World pose of a camera in the OpenCV convention: x right, y down, z forward."""
        k = self.cam[cam]
        return self.d.cam_xpos[k].copy(), R.from_matrix(self.d.cam_xmat[k].reshape(3, 3) @ np.diag([1.0, -1.0, -1.0]))


def write_camera_poses(run: dict, stage: Stage, out: Path) -> None:
    rows = []
    for t in np.arange(0.0, run["duration"], 1.0 / CAMPOSE_HZ):
        stage.set(t)
        for cam in CAMERAS:
            p, r = stage.pose(cam)
            q = r.as_quat()
            rows.append([_num(t, 4), cam, *(_num(v, 5) for v in p), *(_num(v, 5) for v in (q if q[3] >= 0 else -q))])
    rows.sort(key=lambda r: (list(CAMERAS).index(r[1]), float(r[0])))
    _csv(out / "camera_pose.csv", ["t_s", "camera", "x", "y", "z", "qx", "qy", "qz", "qw"], rows)


def write_videos(run: dict, stage: Stage, out: Path) -> dict[str, int]:
    """H.264 with the frame times the camera would have stamped. Dropped frames leave a hole in the time stamps."""
    count = {}
    ren = mujoco.Renderer(run["model"], height=H, width=W)
    try:
        for cam in CAMERAS:
            late = OFFSETS_MS.get(cam, 0.0) / 1000.0
            with av.open(str(out / f"{cam}.mp4"), "w", options={"movflags": "+faststart"}) as f:
                st = f.add_stream("libx264", rate=FPS)
                st.width, st.height, st.pix_fmt, st.time_base = W, H, "yuv420p", Fraction(1, 30000)
                st.codec_context.time_base = Fraction(1, 30000)
                st.options = {"crf": "27", "preset": "slow", "g": "30", "bf": "0", "profile": "main"}
                n = 0
                for k in range(int(run["duration"] * FPS)):
                    t = k / FPS
                    if cam == "exo" and EXO_DROPPED_S[0] <= t < EXO_DROPPED_S[1]:
                        continue
                    stage.set(t - late)
                    ren.update_scene(stage.d, camera=CAMERAS[cam])
                    frame = av.VideoFrame.from_ndarray(ren.render(), format="rgb24")
                    frame.pts, frame.time_base = k * 1000, Fraction(1, 30000)
                    for pkt in st.encode(frame):
                        f.mux(pkt)
                    n += 1
                for pkt in st.encode():
                    f.mux(pkt)
                count[cam] = n
    finally:
        ren.close()
    return count


# ---------------------------------------------------------------------------
# JSON files
# ---------------------------------------------------------------------------
def _transform(p, r: R, digits: int = 5) -> list[list[float]]:
    T = np.eye(4)
    T[:3, :3], T[:3, 3] = r.as_matrix(), p
    return [[round(float(v), digits) + 0.0 for v in row] for row in T]


def calibration(run: dict, stage: Stage) -> dict:
    stage.set(0.0)
    m, cams = run["model"], {}
    for cam in CAMERAS:
        f = 0.5 * H / math.tan(0.5 * math.radians(float(m.cam_fovy[stage.cam[cam]])))
        cams[cam] = {"width": W, "height": H, "fx": round(f, 2), "fy": round(f, 2), "cx": W / 2, "cy": H / 2, "distortion": [0, 0, 0, 0, 0]}
        p, r = stage.pose(cam)
        if cam.endswith("wrist"):
            s = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_SITE, f"{'L' if cam.startswith('left') else 'R'}_tcp_site")
            rt = R.from_matrix(stage.d.site_xmat[s].reshape(3, 3)).inv()
            cams[cam]["T_ee_camera"] = _transform(rt.apply(p - stage.d.site_xpos[s]), rt * r)
        elif cam == "exo":
            cams[cam]["T_world_camera"] = _transform(p, r)
    imu = _transform(np.array(GRIPPER_GEOM.slam_imu_local) - np.array(GRIPPER_GEOM.tcp_local), R.identity())
    return {"schema": "edl-calibration/1", "recording_id": RECORDING_ID, "origin": SYNTHETIC, "convention": "opencv", "units": {"length": "m", "pixel": "px"},
            "note_zh": "仿真相机的参数，按理想针孔给出，没有做过标定实验。ego 相机会动，外参看 camera_pose.csv。",
            "cameras": cams, "imu": {"left": {"T_ee_imu": imu}, "right": {"T_ee_imu": imu}}}


def annotation(run: dict) -> dict:
    segs = []
    for hand, phases in zip(("left", "right"), run["phases"]):
        ends = [p[0] for p in phases[1:]] + [run["duration"]]
        segs += [{"start_s": round(p[0], 2), "end_s": round(e, 2), "phase": p[1], "hand": hand, "note": ""} for p, e in zip(phases, ends)]
    drop = next(e for e in run["events"] if e["event"] == "drop")
    again = next(e for e in run["events"] if e["event"] == "grasp" and e["t"] > drop["t"])
    return {"schema": "edl-annotation/1", "recording_id": RECORDING_ID, "task_id": TASK_ID, "annotator": "仿真程序", "outcome": "recovered_success", "behavior": "recovery",
            "segments": segs,
            "events": [{"t_s": round(drop["t"], 2), "class": "failure", "type": "drop", "hand": "right", "note": f"瓶子离桌约 {drop.get('fall_mm', 0):.0f} mm 时滑落"},
                       {"t_s": round(again["t"], 2), "class": "recovery", "type": "regrasp", "hand": "right", "note": "重新对准后抓起"}]}


def manifest(run: dict) -> dict:
    role = lambda f, kind, clock=None, r=None: {"file": f, "kind": kind, **({"role": r} if r else {}), **({"clock": clock} if clock else {})}  # noqa: E731
    return {"schema": "edl-recording/1", "recording_id": RECORDING_ID, "origin": SYNTHETIC, "task_id": TASK_ID, "task_zh": "双手把水瓶放进收纳盒",
            "scene_id": "HOM-KITCHEN", "location_id": "LOC-SIM", "operator_id": "OP-SIM", "device_id": "UMI-SIM-01", "duration_s": round(run["duration"], 2),
            "rights": {"consent": True, "commercial": True, "deidentified": True},      # simulated: no person and no real site
            "reference": "ee_pose", "files": [*(role(f"{c}.mp4", "video", f"cam-{c}", c) for c in CAMERAS), role("imu.csv", "imu", "imu"), role("gripper_state.csv", "gripper", "umi"),
                                              role("ee_pose.csv", "ee_pose", "umi"), role("camera_pose.csv", "camera_pose", "umi"), role("calibration.json", "calibration"), role("annotation.json", "annotation")]}


def truth(run: dict, frames: dict[str, int]) -> dict:
    return {"note_zh": "生成时放进去的问题，只用来核对页面的检查结果，不参与导入。", "offsets_ms": OFFSETS_MS, "exo_dropped_s": EXO_DROPPED_S, "imu_right_lost_s": IMU_RIGHT_LOST_S,
            "duration_s": round(run["duration"], 3), "frames": frames, "events": run["events"], "summary": run["fsm"]}


def dump(path: Path, obj: dict) -> None:
    text = json.dumps(obj, ensure_ascii=False, indent=1)
    text = re.sub(r"\[\s+(-?[\d.][^\[\]{}\"]*?)\s+\]", lambda m: "[" + re.sub(r"\s+", " ", m[1]) + "]", text)      # numbers of one row on one line
    path.write_text(text + "\n", encoding="utf-8", newline="\n")


def build(out: Path) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    run = simulate()
    write_sensors(run, out)
    stage = Stage(run)
    write_camera_poses(run, stage, out)
    frames = write_videos(run, stage, out)
    for name, obj in (("calibration", calibration(run, stage)), ("annotation", annotation(run)), ("manifest", manifest(run))):
        dump(out / f"{name}.json", obj)
    dump(out.with_name(f"{out.name}.truth.json"), truth(run, frames))
    return run
