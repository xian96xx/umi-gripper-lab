"""Generate the pilot batches: simulate every recording, measure it, judge it, find causes.

simulate (MuJoCo) -> process -> measure -> gates -> four verdicts -> attribution -> work orders

Each sample is its own simulation with its own seed. All results are Synthetic.
"""
from __future__ import annotations

import json
import os
import zlib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from .media import load_font
from .paths import ROOT
from .provenance import SYNTHETIC
from .quality import attribution as A
from .quality import gates as G
from .quality import metrics as M
from .quality import verdict as V
from .quality import workorder as W
from .simulation import batches as B
from .simulation.device_check import chessboard_reproj_px, tcp_touch_mm
from .simulation.episode import EpisodeLog, EpisodeSpec, run_collection, run_replay
from .simulation.processing import process

OUT_FILES = {"PILOT-202612-02": "pilot_batch.json", "PILOT-202612-03": "pilot_batch_extended.json"}
TRAJ_HZ = 20


# ---------------------------------------------------------------------------
# Workers (top level so they can be sent to other processes)
# ---------------------------------------------------------------------------
def _seed(*parts) -> int:
    return zlib.crc32("|".join(str(p) for p in parts).encode("utf-8"))


def _r(v, digits: int) -> float | None:
    return None if v is None else round(float(v), digits)


def make_spec(task_id: str, behavior: str, style: str, light_scale: float, seed: int) -> EpisodeSpec:
    """Human variation: nobody aims or places at exactly the same point twice."""
    rng = np.random.default_rng(seed)
    aim, place = rng.normal(0, 0.8, 2), rng.normal(0, 1.0, 2)
    extra = {"shaky": {"shake_mm": 10.0, "pace": 0.45}, "occluded": {"occluder": "skin"}}.get(style, {})
    kw = {"pace": float(rng.uniform(0.95, 1.10)), **extra}
    return EpisodeSpec(task_id=task_id, behavior=behavior, seed=seed, aim_err_mm=tuple(map(float, aim)),
                       place_err_mm=tuple(map(float, place)), light_scale=light_scale, **kw)


def _pack(traj: dict, hz: int = TRAJ_HZ) -> dict:
    """Small integer arrays for the browser: 0.1 mm, 0.1 deg of full opening, quaternion x1000."""
    t = traj["t"]
    k = np.unique(np.searchsorted(t, np.arange(t[0], t[-1], 1.0 / hz)).clip(0, len(t) - 1))
    q = lambda a, s: np.round(np.asarray(a)[k] * s).astype(int).ravel().tolist()  # noqa: E731
    out = {"hz": hz, "n": int(len(k)), "tcp": q(traj["tcp"], 1e4), "jaw": q(np.degrees(2.0 * traj["joint"]), 10),
           "obj": q(traj["obj_pos"], 1e4), "oq": q(traj["obj_quat"], 1000)}
    gq = np.asarray(traj["grip_quat"])[k]
    if np.max(np.abs(gq - [1, 0, 0, 0])) > 0.002:
        out["gq"] = np.round(gq * 1000).astype(int).ravel().tolist()
    return out


def measure_take(raw: EpisodeLog, log: EpisodeLog, rep: dict) -> tuple[dict, dict]:
    """All episode metrics of one recording: ``raw`` as recorded, ``log`` as delivered, ``rep`` its replay."""
    frame_pos = np.column_stack([np.interp(raw.frame_t, raw.slam["t"], raw.slam["pos"][:, k]) for k in range(3)])
    moving = M.moving_frames(np.asarray(raw.frames), frame_pos)
    col, out = raw.outcome, rep["outcome"]
    same = col["success"] == out["success"] and (col["success"] or col["in_target_xy"] == out["in_target_xy"])
    dev_mm = 1000.0 * float(np.linalg.norm(np.subtract(col["obj_final_pos"], out["obj_final_pos"])))
    sync = M.sync_offset_ms(raw.encoder["t"], raw.encoder["rad"], raw.vision["t"], raw.vision["rad"])
    metrics = {
        "frame_loss_pct": _r(100.0 * (1.0 - log.kept_frame_count / log.raw_frame_count), 1),
        "encoder_span_deg": _r(M.encoder_span_deg(raw.encoder["rad"]), 2),
        "sync_offset_ms": _r(sync, 1),
        "scene_luma": _r(M.scene_luma(moving if moving is not None else np.asarray(raw.frames)), 1),
        "occlusion_pct": _r(M.occlusion_pct(moving), 1),
        "jerk_p98_mps3": _r(M.jerk_p98(raw.slam["t"], raw.slam["pos"]), 1),
        "replay_same_outcome": bool(same),
        "replay_dev_mm": _r(dev_mm, 1) if col["success"] and out["success"] else None,
    }
    na = {}
    if sync is None:
        na["sync_offset_ms"] = {"kind": G.NOT_EVALUABLE, "why_zh": "编码器没有读数，算不出"}
    if moving is None:
        na["occlusion_pct"] = {"kind": G.NOT_EVALUABLE, "why_zh": "手移动范围太小，算不出"}
    if metrics["replay_dev_mm"] is None:
        na["replay_dev_mm"] = {"kind": G.NOT_APPLICABLE, "why_zh": "任务未完成，不比较"}
    return metrics, na


def simulate_take(job: dict) -> dict:
    """One recording, start to finish. Returns numbers only, no verdicts."""
    raw = run_collection(make_spec(**job["spec"]), job["device_state"], render=True)
    log = process(raw, job["processing_version"])
    rep = run_replay(log)
    metrics, na = measure_take(raw, log, rep)
    lift = next((e["t"] for e in raw.events if e["event"] == "lift"), None)
    drop = next((e["t"] for e in reversed(raw.events) if e["event"] == "release"), None)
    detour = M.detour_ratio(raw.slam["t"], raw.slam["pos"], lift, drop) if lift is not None and drop is not None else None
    res = {
        "job_id": job["job_id"], "metrics": metrics, "na": na, "fsm": raw.fsm, "events": raw.events, "collect": raw.outcome, "replay": rep["outcome"],
        "detour_ratio": _r(detour, 2), "duration_s": round(float(raw.truth["t"][-1]), 2),
        "traj": {"collect": _pack(raw.truth), "replay": _pack(rep["traj"])},
    }
    if job.get("keep_frame"):
        res["frame"] = raw.frames[len(raw.frames) // 2]
    return res


def check_device(job: dict) -> dict:
    s = job["device_state"]
    return {"job_id": job["job_id"], "calib_reproj_px": round(chessboard_reproj_px(s, job["seed"]), 2), "tcp_touch_mm": round(tcp_touch_mm(s, job["seed"]), 1)}


def _dispatch(job: dict) -> dict:
    return check_device(job) if job["kind"] == "device" else simulate_take(job)


# ---------------------------------------------------------------------------
# Job lists
# ---------------------------------------------------------------------------
def _take_job(job_id, task, state, *, behavior="standard", style="", light=1.0, version="proc-1.1.0", keep_frame=False) -> dict:
    return {"kind": "take", "job_id": job_id, "device_state": state, "processing_version": version, "keep_frame": keep_frame,
            "spec": {"task_id": task, "behavior": behavior, "style": style, "light_scale": light, "seed": _seed(job_id)}}


def _batch_jobs(b: B.Batch) -> list[dict]:
    jobs = [{"kind": "device", "job_id": f"{b.batch_id}/dev/{d}", "device_state": info["state"], "seed": _seed(b.batch_id, d)} for d, info in b.devices.items()]
    for t in b.takes:
        jobs.append(_take_job(f"{b.batch_id}/{t.sample_id}", t.task_id, t.device_state or b.devices[t.device_id]["state"], behavior=t.behavior,
                              style=t.style, light=B.SCENES[t.scene_id]["light_scale"], version=t.processing_version, keep_frame=True))
    trial_tasks = ("peg_in_hole", "block_to_tray", "cup_pick_place")
    for target, levels in b.repairs.items():
        for level, v in levels.items():
            pre = f"{b.batch_id}/fix/{target}/{level}"
            if isinstance(v, B.DeviceState):
                jobs.append({"kind": "device", "job_id": f"{pre}/dev", "device_state": v, "seed": _seed(pre)})
                jobs += [_take_job(f"{pre}/{i}", t, v) for i, t in enumerate(trial_tasks)]
            elif isinstance(v, tuple):          # operator: three fresh recordings
                for i, (t, st) in enumerate(zip(("cup_pick_place", "block_to_tray", "peg_in_hole"), v)):
                    jobs.append(_take_job(f"{pre}/{i}", t, B.HEALTHY, behavior="early_release" if st == "early_release" else "standard", style=st if st != "early_release" else ""))
            elif isinstance(v, float):          # scene: light level
                jobs += [_take_job(f"{pre}/{i}", t, B.HEALTHY, light=v) for i, t in enumerate(("cup_pick_place", "bottle_to_bin", "block_to_tray"))]
            elif v.startswith("proc-"):         # processing version: same raw recordings, processed again
                for i, t in enumerate(trial_tasks):
                    j = _take_job(f"{pre}/{i}", t, B.HEALTHY, version=v)
                    j["spec"]["seed"] = _seed(b.batch_id, target, i)
                    jobs.append(j)
            else:                               # task redesign: three people, two takes each
                for i in range(6):
                    j = _take_job(f"{pre}/{i}", v, B.HEALTHY)
                    j["spec"]["seed"] = _seed(b.batch_id, target, i)
                    jobs.append(j)
    return jobs


def _worst(gate: dict, values: list) -> object:
    if any(v is None for v in values) or not values:
        return None
    if gate["op"] == "is_true":
        return all(values)
    if gate["op"] == "abs<=":
        return max(values, key=abs)
    return min(values) if gate["op"] in (">=", ">") else max(values)


def _trial_result(b: B.Batch, target: str, level: str, res: dict[str, dict], cfg: G.GateConfig) -> dict:
    pre = f"{b.batch_id}/fix/{target}/{level}/"
    runs = [r for k, r in res.items() if k.startswith(pre) and "metrics" in r]
    dev = res.get(pre + "dev", {})
    values = {}
    for g in cfg.gates:
        if g["scope"] == "device":
            values[g["key"]] = dev.get(g["metric"])
        else:
            vs = [r["metrics"][g["metric"]] for r in runs]
            if g["key"] == "replay_dev":
                vs = [v for v in vs if v is not None]
            values[g["key"]] = _worst(g, vs)
    ok = sum(bool(r["collect"]["success"] and r["fsm"]["done"]) for r in runs)
    values["trial"] = round(100.0 * ok / len(runs), 1)
    return {"level": level, "origin": SYNTHETIC, "episodes": len(runs), "successes": ok, "values": values,
            "simulated_field_state": _state_text(b.repairs[target][level])}


def _state_text(v) -> str:
    if isinstance(v, B.DeviceState):
        return f"相机舱偏移 {v.pod_tx_mm:g} mm / {v.pod_tilt_deg:g}°，时钟偏差 {v.clock_lag_ms:g} ms，编码器{'冻结' if v.encoder_frozen else '正常'}"
    if isinstance(v, tuple):
        n = sum(1 for x in v if x)
        return f"3 条重采里仍有 {n} 条带着原来的毛病" if n else "3 条重采都按要求操作"
    if isinstance(v, float):
        return f"现场光照为标准工位的 {v * 100:.0f}%"
    if v.startswith("proc-"):
        return f"用 {v} 重新处理"
    from .simulation.episode import SOCKET_INNER_R_BY_TASK, PEG_R
    return f"单边间隙 {(SOCKET_INNER_R_BY_TASK[v] - PEG_R) * 1000:.1f} mm"


# ---------------------------------------------------------------------------
# Assemble one batch
# ---------------------------------------------------------------------------
def _summary_text(verdict: dict, checks: dict, causes: list[str]) -> str:
    if verdict["technical"]["status"] != "pass":
        return verdict["technical"]["reason_zh"]
    if causes:
        return f"数据合格，任务{verdict['outcome']['status_zh']}"
    return f"数据合格，{verdict['behavior']['status_zh']}"


def build_batch(b: B.Batch, res: dict[str, dict], cfg: G.GateConfig) -> dict:
    orders = V.load_orders()
    default_order = orders["default_order_id"]
    checkin = {d: res[f"{b.batch_id}/dev/{d}"] for d in b.devices}
    samples = []
    for t in b.takes:
        r = res[f"{b.batch_id}/{t.sample_id}"]
        ci = checkin[t.device_id]
        metrics = {**r["metrics"], "calib_reproj_px": ci["calib_reproj_px"], "tcp_touch_mm": ci["tcp_touch_mm"]}
        checks = G.evaluate(metrics, r["na"], cfg)
        verdict = V.judge(checks, r["fsm"], r["collect"]["success"], r["collect"]["in_target_xy"], r["detour_ratio"], orders, cfg)
        dev, op = b.devices[t.device_id], B.OPERATORS[t.operator_id]
        samples.append({
            "sample_id": t.sample_id, "origin": SYNTHETIC, "task_id": t.task_id, "task_zh": B.TASKS[t.task_id]["name_zh"],
            "difficulty_zh": B.TASKS[t.task_id]["level_zh"], "supplier_id": dev["supplier_id"], "supplier_zh": B.SUPPLIERS[dev["supplier_id"]]["name_zh"],
            "device_id": t.device_id, "operator_id": t.operator_id, "operator_zh": op["name_zh"], "operator_level_zh": op["level_zh"],
            "scene_id": t.scene_id, "scene_zh": B.SCENES[t.scene_id]["name_zh"], "processing_version": t.processing_version, "intent": t.intent,
            "duration_s": r["duration_s"], "metrics": metrics, "checks": checks, "verdict": verdict, "outcome": verdict["outcome"]["status"],
            "detour_ratio": r["detour_ratio"], "fsm": r["fsm"], "events": r["events"],
            "collect_label_zh": r["collect"]["label_zh"], "replay_label_zh": r["replay"]["label_zh"], "target_error_mm": r["replay"]["target_error_mm"],
            "initial_status": V.STATUS_FROM_DELIVERY[verdict["delivery"][default_order]["status"]],
            "injected_cause": t.latent_cause,
        })
    # The engine sees measurements and group keys only.
    visible = ("sample_id", "device_id", "operator_id", "task_id", "scene_id", "processing_version", "checks", "outcome", "intent")
    result = A.attribute([{k: s[k] for k in visible} for s in samples], cfg)
    for s in samples:
        cats = result["by_sample"].get(s["sample_id"], [])
        s["attribution"] = cats
        s["attribution_zh"] = "、".join(A.CATEGORY_ZH[c] for c in cats) or ("按计划录的失败，不归因" if s["outcome"] in ("failure", "partial") else "无异常")
        s["summary_zh"] = _summary_text(s["verdict"], s["checks"], cats)
    names = {
        "device": {d: f"设备 {d}" for d in b.devices}, "operator": {o: f"{v['name_zh']}（{o}）" for o, v in B.OPERATORS.items()},
        "task": {k: v["name_zh"] for k, v in B.TASKS.items()}, "scene": {k: v["name_zh"] for k, v in B.SCENES.items()},
        "processing": {},
    }
    alerts = W.build_work_orders(result["findings"], samples, names, cfg)
    for a in alerts:
        a["device_config"] = {k: b.devices[a["target_id"]][k] for k in ("firmware", "calib_id")} if a["target_kind"] == "device" else None
        a["trials"] = [_trial_result(b, a["target_id"], lv, res, cfg) for lv in ("none", "partial", "full")] if a["target_id"] in b.repairs else []
    truth = [(s["injected_cause"], s["attribution"]) for s in samples]
    faulty = [(c, p) for c, p in truth if c != "none"]
    payload = {
        "schema": "embodied-data-lab/quality-batch@1.1", "origin": SYNTHETIC, "batch_id": b.batch_id, "batch_name_zh": b.name_zh, "summary_zh": b.summary_zh,
        "gates_version": cfg.version, "rules_version": result["rules_version"], "orders_version": orders["version"],
        "total_samples": len(samples), "samples": samples, "alerts": alerts,
        "devices": {d: {"supplier_id": i["supplier_id"], "firmware": i["firmware"], "calib_id": i["calib_id"],
                        "calib_reproj_px": checkin[d]["calib_reproj_px"], "tcp_touch_mm": checkin[d]["tcp_touch_mm"]} for d, i in b.devices.items()},
        "suppliers": B.SUPPLIERS, "operators": {o: B.OPERATORS[o] for o in {t.operator_id: 0 for t in b.takes}},
        "tasks": {k: B.TASKS[k] for k in {t.task_id: 0 for t in b.takes}}, "scenes": {k: B.SCENES[k] for k in {t.scene_id: 0 for t in b.takes}},
        "pipeline_stages": _pipeline_stages(samples),
        "self_check": {
            "note_zh": "只说明规则能找回自己注入的故障，不代表在真实现场的准确率。",
            "faulty": len(faulty), "matched": sum(c in p for c, p in faulty),
            "clean": len(truth) - len(faulty), "false_alarms": sum(bool(p) for c, p in truth if c == "none"),
        },
    }
    return payload


def _pipeline_stages(samples: list[dict]) -> list[dict]:
    rows = (
        ("assembly", "组装自检", ("encoder",), "夹爪开合行程", "编码器线束松脱、零位漂移、指套装反", "开机空载开合 3 次，行程不足就不让开始采集"),
        ("calib_sync", "标定与同步", ("calib", "tcp", "sync"), "棋盘格、指尖对点、时差", "相机舱被撞歪、相机松动、时钟不同步", "每天开工前拍棋盘格、做指尖对点、开合夹爪核对时差"),
        ("capture", "现场采集", ("light", "vision", "smoothness"), "亮度、遮挡、抖动", "光线太暗、手或袖口挡住镜头、动作过急", "采集时实时提示，当场重录，不留到事后返工"),
        ("processing", "处理与回放", ("processing", "replay", "replay_dev"), "丢帧率、回放一致性", "处理程序丢帧、录下的动作复现不了", "处理版本上线前先用固定样本回归，抽样交给机械臂回放"),
    )
    out = []
    for i, (sid, name, keys, gate, faults, fix) in enumerate(rows):
        bad = [s["sample_id"] for s in samples if any(s["checks"][k]["status"] in (G.FAIL, G.NOT_EVALUABLE) for k in keys)]
        out.append({"stage_id": sid, "step": str(i + 1), "name_zh": name, "gate_zh": gate, "gate_keys": list(keys), "common_faults_zh": faults,
                    "solution_zh": fix, "ok_count": len(samples) - len(bad), "bad_count": len(bad), "bad_sample_ids": bad})
    bad = [s["sample_id"] for s in samples if s["initial_status"] != "auto_pass"]
    out.append({"stage_id": "settlement", "step": "5", "name_zh": "订单验收", "gate_zh": "四项判定都符合订单", "gate_keys": [],
                "common_faults_zh": "把任务失败当成坏数据丢掉、规则误判引起供应商争议", "solution_zh": "同一条数据对每个订单分别判断；人工改判要写理由并留痕",
                "ok_count": len(samples) - len(bad), "bad_count": len(bad), "bad_sample_ids": bad})
    return out


def _preview(tiles: list[tuple[str, np.ndarray]], path: Path) -> None:
    w, h = 456, 336
    sheet = Image.new("RGB", (w * 3 + 40, (h + 34) * 2 + 20), (17, 20, 24))
    d, f = ImageDraw.Draw(sheet), load_font(16)
    for i, (title, arr) in enumerate(tiles[:6]):
        x, y = 10 + (i % 3) * (w + 10), 10 + (i // 3) * (h + 34)
        d.text((x + 2, y + 4), title, fill=(226, 232, 240), font=f)
        sheet.paste(Image.fromarray(arr).resize((w, h), Image.LANCZOS), (x, y + 28))
    path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(path)


def generate_pilot_batches(out_dir: str | Path = ROOT / "outputs", workers: int | None = None, batches=B.BATCHES) -> list[dict]:
    out_dir, cfg = Path(out_dir), G.load_gates()
    out_dir.mkdir(parents=True, exist_ok=True)
    jobs = [j for b in batches for j in _batch_jobs(b)]
    workers = workers or max(1, min(8, (os.cpu_count() or 2) // 2))
    print(f"Simulating {len(jobs)} jobs on {workers} workers ...", flush=True)
    if workers == 1:
        done = [_dispatch(j) for j in jobs]
    else:
        with ProcessPoolExecutor(workers) as ex:
            done = list(ex.map(_dispatch, jobs, chunksize=2))
    res = {r["job_id"]: r for r in done}
    payloads, traj, tiles = [], {}, []
    want = {"S-10": "水瓶放进收纳盒", "S-24": "手掌挡住镜头（肤色）", "M-19": "仓库角落，光线过暗", "S-03": "物料块放进分格", "S-04": "圆销插孔", "S-01": "水杯放进托盘"}
    for b in batches:
        p = build_batch(b, res, cfg)
        payloads.append(p)
        (out_dir / OUT_FILES[b.batch_id]).write_text(json.dumps(p, ensure_ascii=False, indent=1), encoding="utf-8", newline="\n")
        for t in b.takes:
            r = res[f"{b.batch_id}/{t.sample_id}"]
            traj[f"{b.batch_id}/{t.sample_id}"] = r["traj"]
            if t.sample_id in want:
                tiles.append((f"{t.sample_id}  {want[t.sample_id]}", r["frame"]))
        sc = p["self_check"]
        print(f"  {b.batch_id}: {p['total_samples']} samples, {len(p['alerts'])} work orders, injected faults found {sc['matched']}/{sc['faulty']}, false alarms {sc['false_alarms']}/{sc['clean']}", flush=True)
    (out_dir / "physics_trajectories.json").write_text(json.dumps({"origin": SYNTHETIC, "engine": "MuJoCo", "items": traj}, separators=(",", ":")), encoding="utf-8", newline="\n")
    _preview(tiles, out_dir / "media" / "pilot_tasks_preview.png")
    return payloads


def generate_pilot_batch(**kw) -> dict:
    """Kept for older callers: returns the first batch."""
    return generate_pilot_batches(**kw)[0]


if __name__ == "__main__":
    generate_pilot_batches()
