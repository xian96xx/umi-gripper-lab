"""One MuJoCo episode: handheld collection, then open-loop robot replay of what was recorded.

Collection yields a physics truth log plus three *recorded* streams with their own
clocks (SLAM pose, jaw encoder, camera-observed aperture). Replay only sees the
recorded streams, so device faults act on the replay the way they would in reality:

* pod knocked      -> SLAM pose is measured from the displaced pod
* clock lag        -> encoder samples carry timestamps that are late by the lag
* frozen encoder   -> the logged jaw angle never moves

All outputs are Synthetic.
"""
from __future__ import annotations

import math
from collections import deque
from collections.abc import Iterator
from dataclasses import dataclass

import mujoco
import numpy as np
from scipy.signal import savgol_filter
from scipy.spatial.transform import Rotation as R

from ..cad_gripper import GRIPPER_GEOM
from ..mjcf_builder import BLOCK_HALF, BOTTLE_R, CUP_OUTER_R, PEG_R, SOCKET_INNER_R, build_task_scene_xml
from ..sim_collect import _eval_task_outcome, _smoothstep, _task_waypoints
from .task_fsm import Obs, TaskFSM

TRUTH_HZ, SLAM_HZ, ENC_HZ, VISION_HZ = 100, 50, 100, 30
SLAM_JITTER_M, SLAM_JITTER_DEG = 0.00015, 0.05
VISION_NOISE_DEG, ENC_NOISE_DEG = 0.8, 0.05
HINGE_TAU_S = 0.8 / 28.0          # jaw joint damping / servo gain in the MJCF

TASK_BASE = {"peg_tight": "peg_in_hole", "peg_tight_r2": "peg_in_hole", "peg_tight_r3": "peg_in_hole"}
OBJECT_BODY = {"cup_pick_place": "cup_obj", "bottle_to_bin": "bottle_obj", "block_to_tray": "block_obj", "peg_in_hole": "peg_obj"}
TARGET_BODY = {"cup_pick_place": "target_tray", "bottle_to_bin": "crate_bin", "block_to_tray": "divided_tray", "peg_in_hole": "socket_block"}
OBJECT_WIDTH_MM = {
    "cup_pick_place": CUP_OUTER_R * 2000.0,
    "bottle_to_bin": BOTTLE_R * 0.86 * 2000.0,
    "block_to_tray": BLOCK_HALF * 2000.0,
    "peg_in_hole": PEG_R * 2000.0,
}
# radial clearance: 3.0 mm for the normal hole, 0.5 mm for the badly designed one, then two redesigns
SOCKET_INNER_R_BY_TASK = {
    "peg_in_hole": SOCKET_INNER_R, "peg_tight": PEG_R + 0.0005, "peg_tight_r2": PEG_R + 0.0010, "peg_tight_r3": PEG_R + 0.0030,
}
OCCLUDER_RGBA = {"dark": (0.10, 0.12, 0.16, 1.0), "skin": (0.86, 0.66, 0.52, 1.0)}


@dataclass(frozen=True)
class DeviceState:
    """Latent physical condition of a device. Never handed to the attribution engine."""

    pod_tx_mm: float = 0.0
    pod_tilt_deg: float = 0.0
    cam_tx_mm: float = 0.0
    cam_tilt_deg: float = 0.0
    clock_lag_ms: float = 4.0
    clock_jitter_ms: float = 0.8
    encoder_frozen: bool = False


@dataclass(frozen=True)
class EpisodeSpec:
    task_id: str
    behavior: str = "standard"        # see PROGRAMS
    seed: int = 0
    aim_err_mm: tuple[float, float] = (0.0, 0.0)
    place_err_mm: tuple[float, float] = (0.0, 0.0)
    pace: float = 1.0                 # <1 = faster transport
    shake_mm: float = 0.0             # hand oscillation amplitude during transport
    shake_hz: float = 3.5
    occluder: str | None = None
    light_scale: float = 1.0


@dataclass
class Seg:
    tcp: np.ndarray
    ang: float
    dur: float
    shake: bool = False


@dataclass
class EpisodeLog:
    spec: EpisodeSpec
    truth: dict[str, np.ndarray]
    slam: dict[str, np.ndarray]
    encoder: dict[str, np.ndarray]
    vision: dict[str, np.ndarray]
    frames: list[np.ndarray]
    frame_t: np.ndarray
    outcome: dict
    fsm: dict
    events: list[dict]
    raw_frame_count: int = 0          # set by processing.py: frames before processing
    kept_frame_count: int = 0


def se3(pos, rot: R | None = None) -> np.ndarray:
    T = np.eye(4)
    T[:3, 3] = pos
    if rot is not None:
        T[:3, :3] = rot.as_matrix()
    return T


T_G_SLAM = se3(GRIPPER_GEOM.slam_imu_local)
T_G_TCP = se3(GRIPPER_GEOM.tcp_local)
T_SLAM_TCP = np.linalg.inv(T_G_SLAM) @ T_G_TCP
T_TCP_G = np.linalg.inv(T_G_TCP)


def pod_displacement(dev: DeviceState) -> np.ndarray:
    return se3([dev.pod_tx_mm / 1000.0, 0.0, 0.0], R.from_euler("y", dev.pod_tilt_deg, degrees=True))


def gap_mm_from_half_angle(rad: float) -> float:
    """Clear distance between the pad faces at pad centre height."""
    return 2000.0 * (0.114 * math.sin(rad) + 0.002 * math.cos(rad))


# ---------------------------------------------------------------------------
# Handheld programs: closed loop on the object's current position, like a person
# ---------------------------------------------------------------------------
def _program(task: str, spec: EpisodeSpec, obj_xyz) -> Iterator[Seg]:
    w = _task_waypoints(TASK_BASE.get(task, task))
    open_a, close_a = w[0][1], w[2][1]
    z_hi, z_grasp, z_lift = w[0][0][2], w[1][0][2], w[3][0][2]
    target = w[4][0]
    lowers = w[5:-2]
    ax, ay = (v / 1000.0 for v in spec.aim_err_mm)
    px, py = (v / 1000.0 for v in spec.place_err_mm)
    pace = spec.pace
    shake = spec.shake_mm > 0

    def at_obj(z, dx=0.0, dy=0.0):
        o = obj_xyz()
        return np.array([o[0] + ax + dx, o[1] + ay + dy, z])

    def grasp(dx=0.0, dy=0.0, first=True):
        p = at_obj(z_hi, dx, dy)
        yield Seg(p, open_a, w[0][2] if first else 0.60)
        low = np.array([p[0], p[1], z_grasp])
        yield Seg(low, open_a, w[1][2])
        yield Seg(low, close_a, w[2][2])

    def place(from_xy):
        yield Seg(np.array([from_xy[0], from_xy[1], z_lift]), close_a, w[3][2] * pace, shake)
        hi = np.array([target[0] + px, target[1] + py, target[2]])
        yield Seg(hi, close_a, w[4][2] * pace, shake)
        last = hi
        for q, a, d in lowers:
            last = np.array([target[0] + px, target[1] + py, q[2]])
            yield Seg(last, a, d)
        yield Seg(last, open_a, w[-2][2])
        yield Seg(np.array([last[0], last[1], w[-1][0][2]]), open_a, w[-1][2])

    b = spec.behavior
    if b == "standard":
        yield from grasp()
        o = obj_xyz()
        yield from place((o[0] + ax, o[1] + ay))

    elif b == "miss_retry":                      # closes in front of the object, then re-aims
        yield from grasp(dy=-0.040)
        p = at_obj(z_grasp, dy=-0.040)
        yield Seg(p, open_a, 0.35)
        yield from grasp(first=False)
        o = obj_xyz()
        yield from place((o[0] + ax, o[1] + ay))

    elif b == "drop_regrasp":                    # loses the object just after lift-off, picks it up again
        yield from grasp()
        o = obj_xyz()
        up = np.array([o[0] + ax, o[1] + ay, z_grasp + 0.028])
        yield Seg(up, close_a, 0.40)
        yield Seg(up, open_a, 0.22)
        yield Seg(np.array([up[0], up[1], z_hi]), open_a, 0.55)
        yield from grasp(first=False)
        o = obj_xyz()
        yield from place((o[0] + ax, o[1] + ay))

    elif b == "correction":                      # heads for the wrong spot, notices, corrects while holding
        yield from grasp()
        o = obj_xyz()
        yield Seg(np.array([o[0] + ax, o[1] + ay, z_lift]), close_a, w[3][2])
        wrong = np.array([target[0] - 0.015, target[1] + 0.075, z_lift])
        yield Seg(wrong, close_a, 0.85)
        yield Seg(wrong, close_a, 0.30)
        yield from place((wrong[0], wrong[1]))

    elif b in ("early_release", "drop_give_up"):  # opens the jaws mid-transport and stops there
        yield from grasp()
        o = obj_xyz()
        yield Seg(np.array([o[0] + ax, o[1] + ay, z_lift]), close_a, w[3][2])
        mid = np.array([0.03, 0.0, 0.155])
        yield Seg(mid, close_a, 0.55)
        yield Seg(mid, open_a, 0.30)
        yield Seg(np.array([target[0], target[1], z_hi]), open_a, 0.60)

    elif b == "explore":                         # squeezes and releases in place, never lifts
        yield from grasp()
        low = at_obj(z_grasp)
        yield Seg(low, open_a, 0.35)
        yield Seg(low, close_a, 0.40)
        yield Seg(low, open_a, 0.35)
        yield Seg(np.array([low[0], low[1], z_hi]), open_a, 0.50)
    else:
        raise ValueError(f"Unknown behaviour: {b}")


BEHAVIORS = ("standard", "miss_retry", "drop_regrasp", "correction", "early_release", "explore")


def _scene(task: str, robot_mode: bool, init_pos, spec: EpisodeSpec):
    xml = build_task_scene_xml(
        TASK_BASE.get(task, task),
        robot_mode=robot_mode,
        init_pos=tuple(float(v) for v in init_pos),
        occlude_cam=spec.occluder is not None and not robot_mode,
        socket_inner_r=SOCKET_INNER_R_BY_TASK.get(task, SOCKET_INNER_R),
    )
    m = mujoco.MjModel.from_xml_string(xml)
    if spec.occluder is not None and not robot_mode:
        for g in ("cam_occluder_main", "cam_occluder_side"):
            m.geom_rgba[mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_GEOM, g)] = OCCLUDER_RGBA[spec.occluder]
    if spec.light_scale != 1.0:
        m.light_diffuse[:] *= spec.light_scale
        m.vis.headlight.ambient[:] *= spec.light_scale
        m.vis.headlight.diffuse[:] *= spec.light_scale
    return m, mujoco.MjData(m)


class _Contacts:
    """Reads pad / object / target contacts out of MuJoCo, debounced over 40 ms."""

    def __init__(self, m: mujoco.MjModel, base_task: str, prefix: str = "") -> None:
        gid = lambda n: mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_GEOM, n)  # noqa: E731
        bid = lambda n: mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, n)  # noqa: E731
        self.pads = (gid(f"{prefix}col_pl"), gid(f"{prefix}col_pr"))
        self.obj = bid(OBJECT_BODY[base_task])
        self.tgt = bid(TARGET_BODY[base_task])
        self.table = gid("table")
        self.body = m.geom_bodyid
        self.hist: deque = deque(maxlen=4)

    def read(self, d: mujoco.MjData) -> tuple[bool, bool, bool, bool]:
        left = right = supported = collision = False
        for c in range(d.ncon):
            g1, g2 = int(d.contact.geom1[c]), int(d.contact.geom2[c])
            for a, b in ((g1, g2), (g2, g1)):
                if a in self.pads:
                    if self.body[b] == self.obj:
                        left |= a == self.pads[0]
                        right |= a == self.pads[1]
                    elif b == self.table or self.body[b] == self.tgt:
                        collision = True
                elif self.body[a] == self.obj and b not in self.pads:
                    supported = True
        self.hist.append((left or right, left and right))
        return any(h[0] for h in self.hist), any(h[1] for h in self.hist), supported, collision


def run_collection(spec: EpisodeSpec, dev: DeviceState, render: bool = True) -> EpisodeLog:
    task, base = spec.task_id, TASK_BASE.get(spec.task_id, spec.task_id)
    rng = np.random.default_rng(spec.seed)
    tcp_off = np.array(GRIPPER_GEOM.tcp_local)
    w0 = _task_waypoints(base)[0]
    m, d = _scene(task, False, w0[0] - tcp_off, spec)
    mocap = m.body_mocapid[mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, "mocap_gripper")]
    grip = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, "gripper_base")
    obj = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, OBJECT_BODY[base])
    tcp_site = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_SITE, "tcp_site")
    j_adr = [m.jnt_qposadr[mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_JOINT, n)] for n in ("left_hinge", "right_hinge")]
    contacts = _Contacts(m, base)
    fsm = TaskFSM()

    d.mocap_pos[mocap], d.mocap_quat[mocap] = w0[0] - tcp_off, [1, 0, 0, 0]
    d.ctrl[:] = w0[1]
    d.qpos[j_adr] = w0[1]
    for _ in range(80):
        mujoco.mj_step(m, d)

    dt = float(m.opt.timestep)
    every = int(round(1.0 / (dt * TRUTH_HZ)))
    img_every = int(round(0.24 * TRUTH_HZ))
    ren = mujoco.Renderer(m, height=112, width=152) if render else None
    cols = ("t", "grip_pos", "grip_quat", "tcp", "hinge", "joint", "obj_pos", "obj_quat", "holding", "supported", "in_target")
    log: dict[str, list] = {c: [] for c in cols}
    frames: list[np.ndarray] = []
    frame_t: list[float] = []
    hinge = float(w0[1])
    step = 0
    phases = rng.uniform(0, 2 * math.pi, 3)

    def tick() -> None:
        mujoco.mj_forward(m, d)
        touching, holding, supported, collision = contacts.read(d)
        joint = float(np.mean(d.qpos[j_adr]))
        ok = bool(_eval_task_outcome(base, m, d)["success"])
        t = step * dt
        tcp, o = d.site_xpos[tcp_site].copy(), d.xpos[obj].copy()
        fsm.step(Obs(
            t=t, gap_mm=gap_mm_from_half_angle(joint), width_mm=OBJECT_WIDTH_MM[base],
            tcp=tuple(tcp), obj=tuple(o), touching=touching, holding=holding,
            supported=supported, in_target=ok, collision=collision,
        ))
        for k, v in zip(cols, (t, d.xpos[grip].copy(), d.xquat[grip].copy(), tcp, hinge, joint, o, d.xquat[obj].copy(), holding, supported, ok)):
            log[k].append(v)
        if ren is not None and (len(log["t"]) - 1) % img_every == 0:
            ren.update_scene(d, camera="wrist_cam")
            frames.append(ren.render().copy())
            frame_t.append(t)

    try:
        cur_p, cur_a = w0[0].copy(), float(w0[1])
        for seg in _program(task, spec, lambda: d.xpos[obj].copy()):
            n = max(1, int(round(seg.dur / dt)))
            for k in range(n):
                u = (k + 1) / n
                s = _smoothstep(u)
                p = cur_p + (seg.tcp - cur_p) * s
                a = cur_a + (seg.ang - cur_a) * s
                if seg.shake:
                    w = 2 * math.pi * spec.shake_hz * (step * dt)
                    env = math.sin(math.pi * u)
                    p = p + env * spec.shake_mm / 1000.0 * np.array([math.sin(w + phases[0]), 0.8 * math.sin(1.13 * w + phases[1]), 0.6 * math.sin(0.91 * w + phases[2])])
                d.mocap_pos[mocap] = p - tcp_off
                d.ctrl[:] = a
                hinge += (a - hinge) * dt / HINGE_TAU_S
                mujoco.mj_step(m, d)
                if step % every == 0:
                    tick()
                step += 1
            cur_p, cur_a = seg.tcp, seg.ang
        for _ in range(int(0.7 / dt)):
            mujoco.mj_step(m, d)
            if step % every == 0:
                tick()
            step += 1
        outcome = _eval_task_outcome(base, m, d)
    finally:
        if ren is not None:
            ren.close()

    truth = {k: np.asarray(v, dtype=bool if k in ("holding", "supported", "in_target") else float) for k, v in log.items()}
    slam, enc, vis = _record_streams(truth, dev, rng)
    return EpisodeLog(spec, truth, slam, enc, vis, frames, np.asarray(frame_t), outcome, fsm.summary(), fsm.events)


def _record_streams(truth: dict, dev: DeviceState, rng: np.random.Generator):
    """Turn physics truth into what the device would have written to disk."""
    t = truth["t"]
    # SLAM pose of the (possibly displaced) pod, on the reference clock
    ts = np.arange(t[0], t[-1], 1.0 / SLAM_HZ)
    idx = np.clip(np.searchsorted(t, ts), 0, len(t) - 1)
    T_disp = pod_displacement(dev)
    pos, quat = [], []
    for i in idx:
        q = truth["grip_quat"][i]
        T_meas = se3(truth["grip_pos"][i], R.from_quat([q[1], q[2], q[3], q[0]])) @ T_G_SLAM @ T_disp @ se3(
            rng.normal(0, SLAM_JITTER_M, 3), R.from_euler("xyz", rng.normal(0, SLAM_JITTER_DEG, 3), degrees=True))
        pos.append(T_meas[:3, 3])
        quat.append(R.from_matrix(T_meas[:3, :3]).as_quat())
    slam = {"t": t[idx], "pos": np.asarray(pos), "quat_xyzw": np.asarray(quat)}

    # Jaw encoder: reads the hinge, stamps it with the encoder board's clock
    te = np.arange(t[0], t[-1], 1.0 / ENC_HZ)
    val = np.interp(te, t, truth["hinge"]) + np.radians(rng.normal(0, ENC_NOISE_DEG, len(te))) / 2.0
    if dev.encoder_frozen:
        val = np.full(len(te), truth["hinge"][0])
    stamp = te + dev.clock_lag_ms / 1000.0 + rng.normal(0, dev.clock_jitter_ms / 1000.0, len(te))
    enc = {"t": np.maximum.accumulate(stamp), "rad": val}

    # Aperture seen by the wrist camera (finger markers), on the reference clock
    tv = np.arange(t[0], t[-1], 1.0 / VISION_HZ)
    vis = {"t": tv, "rad": np.interp(tv, t, truth["hinge"]) + np.radians(rng.normal(0, VISION_NOISE_DEG, len(tv))) / 2.0}
    return slam, enc, vis


def smooth_positions(pos: np.ndarray, window: int = 11) -> np.ndarray:
    return savgol_filter(pos, window, 3, axis=0) if len(pos) > window else pos


def run_replay(log: EpisodeLog, lag_comp_ms: float = 0.0, T_pod_corr: np.ndarray | None = None) -> dict:
    """Open-loop robot replay of the recorded streams with the nominal SLAM->TCP extrinsic.

    ``lag_comp_ms`` shifts the encoder clock back; ``T_pod_corr`` applies a re-calibrated
    pod displacement. Both are zero unless a repair is being verified.
    """
    task, base = log.spec.task_id, TASK_BASE.get(log.spec.task_id, log.spec.task_id)
    T_corr = np.eye(4) if T_pod_corr is None else np.linalg.inv(T_pod_corr)
    pos = smooth_positions(log.slam["pos"])
    T_cmd = [se3(p, R.from_quat(q)) @ T_corr @ T_SLAM_TCP @ T_TCP_G for p, q in zip(pos, log.slam["quat_xyzw"])]
    cmd_t = log.slam["t"]
    cmd_p = np.array([T[:3, 3] for T in T_cmd])
    cmd_q = np.array([R.from_matrix(T[:3, :3]).as_quat() for T in T_cmd])
    cmd_q *= np.sign(np.sum(cmd_q * cmd_q[0], axis=1, keepdims=True))
    enc_t = log.encoder["t"] - lag_comp_ms / 1000.0

    spec_plain = EpisodeSpec(task_id=task)
    m, d = _scene(task, True, cmd_p[0], spec_plain)
    mocap = m.body_mocapid[mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, "mocap_gripper")]
    obj = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, OBJECT_BODY[base])
    tcp_site = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_SITE, "tcp_site")
    j_adr = [m.jnt_qposadr[mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_JOINT, n)] for n in ("left_hinge", "right_hinge")]
    a0 = float(np.interp(cmd_t[0] + HINGE_TAU_S, enc_t, log.encoder["rad"]))
    d.mocap_pos[mocap], d.mocap_quat[mocap] = cmd_p[0], np.roll(cmd_q[0], 1)
    d.ctrl[:] = a0
    d.qpos[j_adr] = a0
    for _ in range(80):
        mujoco.mj_step(m, d)

    dt = float(m.opt.timestep)
    steps = np.arange(cmd_t[0], log.truth["t"][-1], dt)
    P = np.column_stack([np.interp(steps, cmd_t, cmd_p[:, k]) for k in range(3)])
    Q = np.column_stack([np.interp(steps, cmd_t, cmd_q[:, k]) for k in range(4)])
    Q /= np.linalg.norm(Q, axis=1, keepdims=True)
    A = np.interp(steps + HINGE_TAU_S, enc_t, log.encoder["rad"])   # servo latency matched, as UMI does
    traj: dict[str, list] = {k: [] for k in ("t", "tcp", "joint", "obj_pos", "obj_quat", "grip_quat")}
    grip = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, "gripper_base")
    for i, t in enumerate(steps):
        d.mocap_pos[mocap], d.mocap_quat[mocap] = P[i], np.roll(Q[i], 1)
        d.ctrl[:] = A[i]
        mujoco.mj_step(m, d)
        if i % 20 == 0:
            for k, v in zip(traj, (t, d.site_xpos[tcp_site].copy(), float(np.mean(d.qpos[j_adr])), d.xpos[obj].copy(), d.xquat[obj].copy(), d.xquat[grip].copy())):
                traj[k].append(v)
    for _ in range(int(0.4 / dt)):
        mujoco.mj_step(m, d)
    outcome = _eval_task_outcome(base, m, d)
    return {"outcome": outcome, "traj": {k: np.asarray(v) for k, v in traj.items()}}
