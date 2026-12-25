"""Turn a recording made with UMI-style handheld grippers into files the Data Viewer imports.

    python scripts/convert_umi_recording.py OUT --left DEMO [--right DEMO] [--gripper RANGE.json ...] [--map TX_SLAM_TAG.json] [--about ABOUT.json]
    python scripts/convert_umi_recording.py OUT --motion        measure the picture change of the converted videos, for scripts/check_recording.js

DEMO is one demo folder of the UMI or TRUMI pipeline: raw_video.mp4, imu_data.json, camera_trajectory.csv, tag_detection.pkl.
OUT is the new recording folder. Keep it outside the repository unless the licence and the project owner allow otherwise.

Nothing is filled in, smoothed or moved: every sample keeps the time its own device gave it, and frames without a pose or without
a visible gripper tag simply have no row. With two grippers, the start times in the videos' time code put both devices on one time
axis. That is the only synchronisation the recording brings along, so each device keeps its own clock name in the manifest.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import pickle
import re
from concurrent.futures import ProcessPoolExecutor
from fractions import Fraction
from pathlib import Path

import av
import numpy as np
from scipy.spatial.transform import Rotation as R

# Fixed geometry of the UMI gripper, from the pipeline's 06_generate_dataset_plan.py. Camera axes: x right, y down, z forward.
CAM_TO_TIP = np.array([0.0, 0.086, 0.01465 + 0.205])
CAM_TO_HAND = np.diag([1.0, -1.0, -1.0])        # this project's hand frame points the fingers along -z
TAG_DEPTH_M, TAG_DEPTH_TOL_M = 0.072, 0.008      # a finger tag further off than this is a wrong detection
WIDTH = 960


class _Plain(pickle.Unpickler):
    """Reads numbers, text, lists, dicts and numpy arrays. Any other name in the file is refused, so that a downloaded file cannot run code."""

    ALLOWED = {("numpy", "ndarray"), ("numpy", "dtype"), ("numpy._core.multiarray", "_reconstruct"), ("numpy._core.multiarray", "scalar"), ("numpy._core.numeric", "_frombuffer")}

    def find_class(self, module: str, name: str):
        module = re.sub(r"^numpy\.core\b", "numpy._core", module)
        if (module, name) not in self.ALLOWED:
            raise pickle.UnpicklingError(f"refused {module}.{name}: only plain values and numpy arrays are read")
        return super().find_class(module, name)


def read_plain(path: Path):
    with open(path, "rb") as f:
        return _Plain(f).load()


def telemetry(path: Path) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Time (s, camera clock), acceleration and turning speed, axes in the order of the file. The gyroscope is read at the times of the accelerometer."""
    streams = json.loads(path.read_text(encoding="utf-8"))["1"]["streams"]

    def of(key: str) -> tuple[np.ndarray, np.ndarray]:
        s = streams[key]["samples"]
        return np.array([x["cts"] for x in s], float) / 1000.0, np.array([x["value"][:3] for x in s], float)

    (t, acc), (tg, gyro) = of("ACCL"), of("GYRO")
    if len(t) != len(tg) or np.abs(t - tg).max() > 5e-4:
        inside = (t >= tg[0]) & (t <= tg[-1])
        t, acc = t[inside], acc[inside]
        gyro = np.column_stack([np.interp(t, tg, gyro[:, k]) for k in range(3)])
    return t, acc, gyro


def trajectory(path: Path) -> tuple[np.ndarray, np.ndarray, R, int]:
    """Times, camera positions and orientations of the frames that were tracked, and how many were lost."""
    with open(path, encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    ok = [r for r in rows if r["is_lost"].strip().lower() not in ("true", "1")]
    col = lambda *k: np.array([[float(r[x]) for x in k] for r in ok])  # noqa: E731
    return col("timestamp")[:, 0], col("x", "y", "z"), R.from_quat(col("q_x", "q_y", "q_z", "q_w")), len(rows) - len(ok)


def opening(frames: list[dict], grip: dict | None) -> tuple[np.ndarray, np.ndarray, int]:
    """Times and finger opening (mm) from the two finger tags, as the UMI pipeline computes it, and how many frames show neither tag."""
    if grip is None:
        seen = [t for f in frames for t in f["tag_dict"] if t % 6 < 2]
        if not seen:
            return np.empty(0), np.empty(0), len(frames)
        left = 6 * (int(np.bincount(seen).argmax()) // 6)
        grip = {"left_finger_tag_id": left, "right_finger_tag_id": left + 1, "min_width": None}
    t, w = [], []
    for f in frames:
        x = [None if (d := f["tag_dict"].get(grip[k])) is None or abs(float(np.ravel(d["tvec"])[2]) - TAG_DEPTH_M) >= TAG_DEPTH_TOL_M else float(np.ravel(d["tvec"])[0]) for k in ("left_finger_tag_id", "right_finger_tag_id")]
        if x != [None, None]:
            t.append(f["time"])
            w.append(x[1] - x[0] if None not in x else 2 * abs(x[0] if x[1] is None else x[1]))
    w = np.array(w)
    zero = grip["min_width"] if grip["min_width"] is not None else (np.percentile(w, 0.5) if len(w) else 0.0)
    return np.array(t), 1000.0 * np.maximum(0.0, w - zero), len(frames) - len(t)


def start_of(path: Path) -> dt.datetime:
    """When the first frame was taken, by the camera's time code (counted in whole frames of the rounded rate, as GoPro does)."""
    with av.open(str(path)) as f:
        v = f.streams.video[0]
        code = v.metadata.get("timecode") or next(s.metadata["timecode"] for s in f.streams if "timecode" in s.metadata)
        h, m, s, n = (int(x) for x in re.split("[:;]", code))
        day = dt.datetime.fromisoformat((v.metadata.get("creation_time") or f.metadata["creation_time"]).replace("Z", "+00:00"))
        rate = v.average_rate
    return day.replace(hour=0, minute=0, second=0, microsecond=0) + dt.timedelta(seconds=float(((3600 * h + 60 * m + s) * round(rate) + n) / rate))


def video(src: Path, dst: Path, skip_s: float, hz: float = 60.0) -> dict:
    """H.264 in a size the page plays well. Frames keep their own time stamps, moved only by the start of the recording."""
    with av.open(str(src)) as f, av.open(str(dst), "w", options={"movflags": "+faststart"}) as g:
        v = f.streams.video[0]
        v.thread_type = "AUTO"
        stride, base = max(1, round(float(v.average_rate) / hz)), Fraction(1, 90000)
        height = 2 * round(WIDTH * v.height / v.width / 2)
        out = g.add_stream("libx264", rate=v.average_rate / stride)
        out.width, out.height, out.pix_fmt, out.time_base, out.codec_context.time_base = WIDTH, height, "yuv420p", base, base
        out.options = {"crf": "24", "preset": "veryfast", "g": "60", "bf": "0", "profile": "main"}
        n = 0
        for k, frame in enumerate(f.decode(v)):
            t = float(frame.pts * v.time_base) - skip_s
            if k % stride or t < 0:
                continue
            small = frame.reformat(WIDTH, height, "yuv420p", interpolation="AREA")
            small.pts, small.time_base = round(t / base), base
            g.mux(out.encode(small))
            n += 1
        g.mux(out.encode())
        return {"frames": n, "width": WIDTH, "height": height, "stride": stride, "from": f"{v.width}x{v.height} {v.codec_context.name} {float(v.average_rate):.2f} fps, {k + 1} frames"}


def _num(v: float, digits: int) -> str:
    s = f"{v:.{digits}f}"
    return s.rstrip("0").rstrip(".") if "." in s else s


def _csv(path: Path, head: str, t: np.ndarray, who: str, cols: np.ndarray, digits: int) -> int:
    keep = t >= -1e-9
    lines = [f"{_num(a, 6)},{who},{','.join(_num(x, digits) for x in b)}" for a, b in zip(t[keep], np.reshape(cols, (len(t), -1))[keep])]
    path.write_text("\n".join([head, *lines]) + "\n", encoding="utf-8", newline="\n")
    return len(lines)


def device(out: Path, demo: Path, side: str, skip_s: float, grips: list[dict], world: np.ndarray) -> dict:
    """All files of one gripper. skip_s: how long its camera ran before the recording begins."""
    done = {"video": video(demo / "raw_video.mp4", out / f"{side}_wrist.mp4", skip_s)}
    t, acc, gyro = telemetry(demo / "imu_data.json")
    done["imu"] = _csv(out / f"{side}_imu.csv", "t_s,side,ax,ay,az,gx,gy,gz", t - skip_s, side, np.column_stack([acc, gyro]), 5)
    if (demo / "camera_trajectory.csv").is_file():
        t, p, q, lost = trajectory(demo / "camera_trajectory.csv")
        turn = R.from_matrix(world[:3, :3])
        p, q = turn.apply(p) + world[:3, 3], turn * q
        pose = "x,y,z,qx,qy,qz,qw"
        _csv(out / f"{side}_camera_pose.csv", f"t_s,camera,{pose}", t - skip_s, f"{side}_wrist", np.column_stack([p, q.as_quat()]), 6)
        done["pose"] = _csv(out / f"{side}_ee_pose.csv", f"t_s,side,{pose}", t - skip_s, side, np.column_stack([p + q.apply(CAM_TO_TIP), (q * R.from_matrix(CAM_TO_HAND)).as_quat()]), 6)
        done["frames_without_pose"] = lost
    if (demo / "tag_detection.pkl").is_file():
        frames = read_plain(demo / "tag_detection.pkl")
        seen = {k for f in frames for k in f["tag_dict"]}
        t, mm, blind = opening(frames, next((g for g in grips if {g["left_finger_tag_id"], g["right_finger_tag_id"]} & seen), None))
        done["gripper"] = _csv(out / f"{side}_gripper.csv", "t_s,side,opening_mm", t - skip_s, side, mm, 3)
        done["frames_without_tag"] = blind
    return done


def convert(out: Path, demos: dict[str, Path], grips: list[Path] = (), world: Path | None = None, about: dict | None = None) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    start = {side: start_of(d / "raw_video.mp4") for side, d in demos.items()} if len(demos) > 1 else {side: None for side in demos}
    skip = {side: (max(start.values()) - s).total_seconds() if s else 0.0 for side, s in start.items()}
    T = np.linalg.inv(np.array(json.loads(world.read_text(encoding="utf-8"))["tx_slam_tag"], float)) if world else np.eye(4)
    ranges = [json.loads(Path(g).read_text(encoding="utf-8")) for g in grips]
    with ProcessPoolExecutor(len(demos)) as pool:
        jobs = {side: pool.submit(device, out, d, side, skip[side], ranges, T) for side, d in demos.items()}
        done = {side: j.result() for side, j in jobs.items()}

    kinds = {"imu": "imu", "gripper": "gripper", "ee_pose": "ee_pose", "camera_pose": "camera_pose"}
    files = [{"file": f"{side}_wrist.mp4", "kind": "video", "role": f"{side}_wrist", "clock": f"{side}-camera"} for side in demos]
    files += [{"file": f.name, "kind": kinds[k], "clock": f"{side}-camera"} for k in kinds for side in demos if (f := out / f"{side}_{k}.csv").is_file()]
    note = {"changes": "Videos re-encoded and scaled down, every n-th frame kept. Finger-tip pose computed from the camera pose with the fixed gripper geometry. Opening computed from the finger tags. No sample was filled in, smoothed or moved.",
            "camera_started_s_before_recording": {k: round(v, 6) for k, v in skip.items()}, "device": done}
    manifest = {"schema": "edl-recording/1", "recording_id": out.name, "origin": "Measured", **(about or {}), "conversion": note, "files": files}
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    return manifest


def motion(path: Path) -> dict:
    """What web/js/recording/video_motion.js measures in the browser: change of a small grey picture per second, brightness, frozen stretches."""
    t, v, luma, runs, times, prev, prev_t, run = [], [], [], [], [], None, 0.0, None
    with av.open(str(path)) as f:
        st = f.streams.video[0]
        st.thread_type = "AUTO"
        for frame in f.decode(st):
            now = float(frame.pts * st.time_base)
            times.append(now)
            g = frame.reformat(96, max(2, round(96 * frame.height / frame.width)), "rgb24", interpolation="AREA").to_ndarray().astype(np.float32) @ np.array([0.299, 0.587, 0.114], np.float32)
            luma.append(int(np.sort(g.astype(np.uint8), axis=None)[-(g.size // 4)]))
            if prev is not None:
                s = float(np.abs(g - prev).mean())
                if s < 0.01:
                    if run:
                        run[1] = now
                    else:
                        runs.append(run := [prev_t, now])
                else:
                    run = None
                t.append((now + prev_t) / 2)
                v.append(s / (now - prev_t))
            prev, prev_t = g, now
    step = np.median(np.diff(times))
    return {"t": [round(x, 5) for x in t], "v": [round(x, 3) if d < 1.8 * step else None for x, d in zip(v, np.diff(times))], "luma": int(np.median(luma)), "runs": runs}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("out", type=Path)
    ap.add_argument("--left", type=Path)
    ap.add_argument("--right", type=Path)
    ap.add_argument("--gripper", type=Path, nargs="*", default=[], help="gripper_range.json of the calibration videos")
    ap.add_argument("--map", type=Path, help="tx_slam_tag.json: puts the table level")
    ap.add_argument("--about", type=Path, help="JSON with source, licence and attribution, copied into the manifest")
    ap.add_argument("--motion", action="store_true")
    a = ap.parse_args()
    if a.motion:
        clips = sorted(a.out.glob("*.mp4"))
        with ProcessPoolExecutor(min(4, len(clips))) as pool:
            got = dict(zip([c.stem for c in clips], pool.map(motion, clips)))
        to = a.out.with_name(f"{a.out.name}.motion.json")
        to.write_text(json.dumps(got, separators=(",", ":")), encoding="utf-8")
        print(f"Wrote {to}")
        return
    demos = {k: v for k, v in (("left", a.left), ("right", a.right)) if v}
    if not demos:
        ap.error("give --left, --right or both")
    got = convert(a.out, demos, a.gripper, a.map, json.loads(a.about.read_text(encoding="utf-8")) if a.about else None)
    print(json.dumps(got["conversion"], ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
