"""Where the gate limits come from.

Every limit in configs/quality_gates.json has to tell sound recordings from faulty ones. This
module simulates both kinds on purpose, measures them with the same code as the pilot batches and
writes outputs/gate_evidence.json: per gate the value range of each group and whether the limit
lies between them. Everything is Synthetic. On real devices the limits have to be set again.
"""
from __future__ import annotations

import json
from concurrent.futures import ProcessPoolExecutor
from dataclasses import replace

import numpy as np

from .paths import ROOT
from .pilot_batch import _seed, check_device, make_spec, measure_take
from .provenance import SYNTHETIC
from .quality import gates as G
from .quality import metrics as M
from .simulation.episode import DeviceState, _record_streams, run_collection, run_replay
from .simulation.processing import process

OUT = ROOT / "outputs" / "gate_evidence.json"
TASKS = ("cup_pick_place", "bottle_to_bin", "block_to_tray", "peg_in_hole")
REPEATS = 3
HEALTHY = DeviceState()

# name -> (what was changed, change to the take, device state, processing version)
TAKES = {
    "sound": ("正常", {}, HEALTHY, "proc-1.1.0"),
    "fast": ("搬运时间缩短到六成", {"pace": 0.6}, HEALTHY, "proc-1.1.0"),
    "shake_4mm": ("手抖 4 mm", {"shake_mm": 4.0, "pace": 0.8}, HEALTHY, "proc-1.1.0"),
    "shake_10mm": ("手抖 10 mm", {"shake_mm": 10.0, "pace": 0.45}, HEALTHY, "proc-1.1.0"),
    "sleeve": ("深色袖口挡镜头", {"occluder": "dark"}, HEALTHY, "proc-1.1.0"),
    "palm": ("手掌挡镜头", {"occluder": "skin"}, HEALTHY, "proc-1.1.0"),
    "dim": ("光照降到四分之一", {"light_scale": 0.25}, HEALTHY, "proc-1.1.0"),
    "frozen": ("编码器冻结", {}, DeviceState(encoder_frozen=True), "proc-1.1.0"),
    "lag_68": ("编码器时钟慢 68 ms", {}, DeviceState(clock_lag_ms=68.0), "proc-1.1.0"),
    "lost_frames": ("处理程序每 30 帧丢 4 帧", {}, HEALTHY, "proc-1.2.0"),
}
DEVICES = {
    "sound": ("正常", HEALTHY),
    "camera_loose": ("相机松动 1 mm、1°", DeviceState(cam_tx_mm=1.0, cam_tilt_deg=1.0)),
    "pod_knocked": ("相机舱整体撞歪 5 mm、2°", DeviceState(pod_tx_mm=5.0, pod_tilt_deg=-2.0)),
}
# gate -> (metric, groups that must pass, groups that must fail)
CLAIMS = {
    "processing": ("frame_loss_pct", ("sound", "fast"), ("lost_frames",)),
    "encoder": ("encoder_span_deg", ("sound", "fast"), ("frozen",)),
    "sync": ("sync_offset_ms", ("sound", "fast"), ("lag_68",)),
    "calib": ("calib_reproj_px", ("sound",), ("camera_loose",)),
    "tcp": ("tcp_touch_mm", ("sound",), ("pod_knocked",)),
    "light": ("scene_luma", ("sound", "fast"), ("dim",)),
    "vision": ("occlusion_pct", ("sound", "fast"), ("sleeve", "palm")),
    "smoothness": ("jerk_p98_mps3", ("sound", "fast"), ("shake_10mm",)),
    "replay_dev": ("replay_dev_mm", ("sound", "fast"), ()),
}
POD_OFFSETS_MM = (2, 4, 5, 6, 7, 8, 10, 12, 15, 20)     # fingertip error; as a shift, or as a tilt of half as many degrees
LAGS_MS = (0.0, 15.0, 30.0, 68.0, 100.0, 200.0, 300.0, 440.0)


def _spec(task: str, i: int, changes: dict):
    return replace(make_spec(task, "standard", "", changes.get("light_scale", 1.0), _seed("evidence", task, i)), **changes)


def _take(job: tuple) -> dict:
    group, task, i = job
    _, changes, dev, version = TAKES[group]
    raw = run_collection(_spec(task, i, changes), dev)
    log = process(raw, version)
    return {"group": group, "task_id": task, **measure_take(raw, log, run_replay(log))[0]}


def _device(job: tuple) -> dict:
    group, i = job
    r = check_device({"job_id": "", "device_state": DEVICES[group][1], "seed": _seed("evidence", group, i)})
    return {"group": group, "calib_reproj_px": r["calib_reproj_px"], "tcp_touch_mm": r["tcp_touch_mm"]}


def _pod_sweep(job: tuple) -> list[dict]:
    """The same recording, seen by an ever more displaced pod: from which offset does the replay fail?"""
    task, i, kind = job
    log = run_collection(_spec(task, i, {}), HEALTHY, render=False)
    rows = []
    for mm in POD_OFFSETS_MM:
        for sign in (1, -1):
            dev = DeviceState(pod_tx_mm=sign * mm) if kind == "shift" else DeviceState(pod_tilt_deg=sign * mm / 2.0)
            slam, enc, vis = _record_streams(log.truth, dev, np.random.default_rng(_seed("pod", i, mm)))
            out = run_replay(replace(log, slam=slam, encoder=enc, vision=vis))["outcome"]
            rows.append({"task_id": task, "kind": kind, "offset_mm": mm, "success": bool(out["success"])})
    return rows


def _lag_sweep(job: tuple) -> list[dict]:
    task, i = job
    log = run_collection(_spec(task, i, {}), HEALTHY, render=False)
    rows = []
    for ms in LAGS_MS:
        slam, enc, vis = _record_streams(log.truth, DeviceState(clock_lag_ms=ms), np.random.default_rng(_seed("lag", task, i, ms)))
        est = M.sync_offset_ms(enc["t"], enc["rad"], vis["t"], vis["rad"])
        out = run_replay(replace(log, slam=slam, encoder=enc, vision=vis))["outcome"]
        rows.append({"task_id": task, "lag_ms": ms, "error_ms": None if est is None else round(est - ms, 1), "success": bool(out["success"])})
    return rows


_KINDS = {"take": _take, "device": _device, "pod": _pod_sweep, "lag": _lag_sweep}


def _run(job: tuple):
    return job[0], _KINDS[job[0]](job[1])


def _range(rows: list[dict], metric: str) -> dict:
    v = [r[metric] for r in rows if r[metric] is not None]
    return {"n": len(rows), "not_computable": len(rows) - len(v), "min": min(v) if v else None, "max": max(v) if v else None}


def _count(rows: list[dict], keys: tuple[str, ...]) -> list[dict]:
    """Replays that still succeed, per combination of ``keys`` in the order they were simulated."""
    out: dict[tuple, dict] = {}
    for r in rows:
        c = out.setdefault(tuple(r[k] for k in keys), {**{k: r[k] for k in keys}, "success": 0, "n": 0})
        c["success"] += r["success"]
        c["n"] += 1
    return list(out.values())


def first_failure(rows: list[dict], x: str, **where) -> float | None:
    """Smallest value of ``x`` at which at least one replay failed; None if none did."""
    return min((r[x] for r in rows if all(r[k] == v for k, v in where.items()) and r["success"] < r["n"]), default=None)


def summarise(takes: list[dict], devices: list[dict], pod: list[dict], lag: list[dict]) -> dict:
    cfg = G.default_gates()
    gates = []
    for key, (metric, good, bad) in CLAIMS.items():
        gate = cfg.gate(key)
        rows, labels = (devices, DEVICES) if gate["scope"] == "device" else (takes, TAKES)
        groups = []
        for name in (*good, *bad):
            mine = [r for r in rows if r["group"] == name]
            values = [r[metric] for r in mine if r[metric] is not None]
            passed = sum(G.check(gate, v) == G.PASS for v in values)
            groups.append({"group": name, "label_zh": labels[name][0], "expected": "pass" if name in good else "fail", "passed": passed, **_range(mine, metric)})
        gates.append({
            "key": key, "metric": metric, "label_zh": gate["label_zh"], "unit": gate["unit"], "op": gate["op"], "limit": gate["limit"], "groups": groups,
            "separates": all(g["passed"] == g["n"] - g["not_computable"] if g["expected"] == "pass" else g["passed"] == 0 for g in groups),
        })
    return {
        "origin": SYNTHETIC, "gates_version": cfg.version, "gates": gates,
        # which check sees which kind of looseness
        "device_checks": [{"group": k, "label_zh": DEVICES[k][0], **{m: _range([r for r in devices if r["group"] == k], m) for m in ("calib_reproj_px", "tcp_touch_mm")}} for k in DEVICES],
        "pod_offset": _count(pod, ("task_id", "kind", "offset_mm")),
        "clock_lag": {
            "max_error_ms": max(abs(r["error_ms"]) for r in lag if r["error_ms"] is not None),
            "rows": _count(lag, ("task_id", "lag_ms")),
        },
        "shake_4mm": _range([r for r in takes if r["group"] == "shake_4mm"], "jerk_p98_mps3"),
    }


def generate_gate_evidence(workers: int = 8) -> dict:
    # longest jobs first, so that no worker is left alone with one at the end
    jobs = [("pod", (t, i, k)) for t in TASKS for i in range(2) for k in ("shift", "tilt")]
    jobs += [("lag", (t, i)) for t in TASKS for i in range(REPEATS)]
    jobs += [("take", (g, t, i)) for g in TAKES for t in TASKS for i in range(REPEATS)]
    jobs += [("device", (g, i)) for g in DEVICES for i in range(2 * REPEATS)]
    out: dict[str, list] = {k: [] for k in _KINDS}
    with ProcessPoolExecutor(workers) as ex:
        for kind, res in ex.map(_run, jobs):
            out[kind] += res if isinstance(res, list) else [res]
    report = summarise(out["take"], out["device"], out["pod"], out["lag"])
    OUT.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    return report
