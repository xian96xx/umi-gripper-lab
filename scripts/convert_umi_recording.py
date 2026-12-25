"""Turn a recording made with UMI-style handheld grippers into files the Data Viewer imports.

    python scripts/convert_umi_recording.py OUT --left DEMO [--right DEMO] [--gripper RANGE.json ...] [--map TX_SLAM_TAG.json] [--about ABOUT.json]
    python scripts/convert_umi_recording.py OUT --motion        measure the picture change of the converted videos, for scripts/check_recording.js

DEMO is one demo folder of the UMI or TRUMI pipeline: raw_video.mp4, imu_data.json, camera_trajectory.csv, tag_detection.pkl, slam_stdout.txt.
OUT is the new recording folder. Keep it outside the repository unless the licence and the project owner allow otherwise.

Nothing is filled in, smoothed or moved: every sample keeps the time its own device gave it, and frames without a pose or without
a visible gripper tag simply have no row.

With two grippers the recording is the stretch that both cameras filmed. The sound both of them recorded puts them on one time axis;
moving hands change that lag by a few milliseconds only. When no common sound stands out, the start times in the time code are used.
Those are only as good as the clocks of the cameras, which can be seconds apart, so the manifest then gives each device a clock of
its own and the page will not take them as aligned.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import math
import pickle
import re
from concurrent.futures import ProcessPoolExecutor
from fractions import Fraction
from pathlib import Path

import av
import numpy as np
from scipy.signal import butter, fftconvolve, sosfiltfilt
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
    j = json.loads(path.read_text(encoding="utf-8"))

    def of(key: str) -> tuple[np.ndarray, np.ndarray]:
        if key in j:                             # TRUMI: arrays, seconds
            return np.array(j[key]["timestamps_s"], float), np.array(j[key]["data"], float)[:, :3]
        s = j["1"]["streams"][key]["samples"]    # UMI: one object per sample, milliseconds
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


def own_range(frames: list[dict], grips: list[dict]) -> dict | None:
    """The calibration of this gripper: the one whose finger tags are in view most often. The other gripper's tags come into view too."""
    seen = lambda g: sum(g[k] in f["tag_dict"] for f in frames for k in ("left_finger_tag_id", "right_finger_tag_id"))  # noqa: E731
    top = max(grips, key=seen, default=None)
    return top if top and seen(top) else None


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


def span_of(path: Path) -> tuple[dt.datetime, dt.datetime]:
    """When the camera started and stopped, by its time code (counted in whole frames of the rounded rate, as GoPro does)."""
    with av.open(str(path)) as f:
        v = f.streams.video[0]
        code = v.metadata.get("timecode") or next(s.metadata["timecode"] for s in f.streams if "timecode" in s.metadata)
        h, m, s, n = (int(x) for x in re.split("[:;]", code))
        day = dt.datetime.fromisoformat((v.metadata.get("creation_time") or f.metadata["creation_time"]).replace("Z", "+00:00"))
        rate, length = v.average_rate, float(v.duration * v.time_base)
    start = day.replace(hour=0, minute=0, second=0, microsecond=0) + dt.timedelta(seconds=float(((3600 * h + 60 * m + s) * round(rate) + n) / rate))
    return start, start + dt.timedelta(seconds=length)


def sound(path: Path, rate: int = 16000) -> np.ndarray:
    """What the camera heard between 500 and 4000 Hz, one channel."""
    with av.open(str(path)) as f:
        if not f.streams.audio:
            return np.empty(0)
        to = av.AudioResampler("fltp", "mono", rate)
        x = [g.to_ndarray()[0] for fr in f.decode(f.streams.audio[0]) for g in to.resample(fr)]
    return sosfiltfilt(butter(4, [500, 4000], "band", fs=rate, output="sos"), np.concatenate(x))


def heard_lag(x: np.ndarray, y: np.ndarray, rate: int = 16000, clear: float = 1.8) -> float | None:
    """How much later (s) the sounds of x come in y. None when no lag stands out: the best has to beat every other one by the factor clear."""
    if min(len(x), len(y)) < rate:
        return None
    match = np.abs(fftconvolve(y, x[::-1]))
    k = int(np.argmax(match))
    rest = np.concatenate([match[: max(0, k - rate // 50)], match[k + rate // 50:]])
    return (k - len(x) + 1) / rate if len(rest) and match[k] >= clear * rest.max() else None


def lens(log: Path, width: int, height: int) -> dict | None:
    """The fisheye intrinsics that the SLAM run printed, for a picture of this size."""
    text = log.read_text(encoding="utf-8", errors="replace") if log.is_file() else ""
    k, size = re.search(r"Camera 1 parameters \(Kannala-Brandt\): \[([^\]]+)\]", text), re.search(r"Original image size: \[\s*(\d+)\s*,\s*(\d+)\s*\]", text)
    if not k or not size:
        return None
    v, sx, sy = [float(x) for x in k[1].split()], width / int(size[1]), height / int(size[2])
    return {"width": width, "height": height, "fx": round(v[0] * sx, 3), "fy": round(v[1] * sy, 3), "cx": round(v[2] * sx, 3), "cy": round(v[3] * sy, 3), "distortion_model": "fisheye", "distortion": v[4:8]}


def video(src: Path, dst: Path, skip_s: float, length_s: float, hz: float = 60.0) -> dict:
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
            if k % stride or not 0 <= t <= length_s:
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


def _csv(path: Path, head: str, t: np.ndarray, length_s: float, who: str, cols: np.ndarray, digits: int) -> int:
    keep = (t >= -1e-9) & (t <= length_s)
    lines = [f"{_num(a, 6)},{who},{','.join(_num(x, digits) for x in b)}" for a, b in zip(t[keep], np.reshape(cols, (len(t), -1))[keep])]
    path.write_text("\n".join([head, *lines]) + "\n", encoding="utf-8", newline="\n")
    return len(lines)


def device(out: Path, demo: Path, side: str, skip_s: float, length_s: float, grips: list[dict], world: np.ndarray) -> dict:
    """All files of one gripper. skip_s: how long its camera ran before the recording begins."""
    done = {"video": video(demo / "raw_video.mp4", out / f"{side}_wrist.mp4", skip_s, length_s)}
    t, acc, gyro = telemetry(demo / "imu_data.json")
    done["imu"] = _csv(out / f"{side}_imu.csv", "t_s,side,ax,ay,az,gx,gy,gz", t - skip_s, length_s, side, np.column_stack([acc, gyro]), 5)
    if (demo / "camera_trajectory.csv").is_file():
        t, p, q, lost = trajectory(demo / "camera_trajectory.csv")
        turn = R.from_matrix(world[:3, :3])
        p, q = turn.apply(p) + world[:3, 3], turn * q
        pose = "x,y,z,qx,qy,qz,qw"
        _csv(out / f"{side}_camera_pose.csv", f"t_s,camera,{pose}", t - skip_s, length_s, f"{side}_wrist", np.column_stack([p, q.as_quat()]), 6)
        done["pose"] = _csv(out / f"{side}_ee_pose.csv", f"t_s,side,{pose}", t - skip_s, length_s, side, np.column_stack([p + q.apply(CAM_TO_TIP), (q * R.from_matrix(CAM_TO_HAND)).as_quat()]), 6)
        done["frames_without_pose"] = lost
    if (demo / "tag_detection.pkl").is_file():
        frames = read_plain(demo / "tag_detection.pkl")
        t, mm, blind = opening(frames, own_range(frames, grips))
        done["gripper"] = _csv(out / f"{side}_gripper.csv", "t_s,side,opening_mm", t - skip_s, length_s, side, mm, 3)
        done["frames_without_tag"] = blind
    return done


def convert(out: Path, demos: dict[str, Path], grips: list[Path] = (), world: Path | None = None, about: dict | None = None) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    skip, length, sync = dict.fromkeys(demos, 0.0), math.inf, None
    if len(demos) > 1:
        raw = {side: demos[side] / "raw_video.mp4" for side in ("left", "right")}
        span = {side: span_of(f) for side, f in raw.items()}
        ahead = {"sound": heard_lag(sound(raw["left"]), sound(raw["right"])), "time_code": (span["left"][0] - span["right"][0]).total_seconds()}
        by = "sound" if ahead["sound"] is not None else "time_code"
        long = {side: (b - a).total_seconds() for side, (a, b) in span.items()}
        start, end = max(0.0, -ahead[by]), min(long["left"], long["right"] - ahead[by])            # on the clock of the left camera
        skip, length = {"left": start, "right": start + ahead[by]}, end - start
        sync = {"by": by, "right_started_s_before_left": {k: None if v is None else round(v, 4) for k, v in ahead.items()}}
        if length <= 0:
            raise ValueError("these two videos were not filmed at the same time")
    T = np.linalg.inv(np.array(json.loads(world.read_text(encoding="utf-8"))["tx_slam_tag"], float)) if world else np.eye(4)
    ranges = [json.loads(Path(g).read_text(encoding="utf-8")) for g in grips]
    with ProcessPoolExecutor(len(demos)) as pool:
        jobs = {side: pool.submit(device, out, d, side, skip[side], length, ranges, T) for side, d in demos.items()}
        done = {side: j.result() for side, j in jobs.items()}

    clock = {side: "left-camera" if sync and sync["by"] == "sound" else f"{side}-camera" for side in demos}
    files = [{"file": f"{side}_wrist.mp4", "kind": "video", "role": f"{side}_wrist", "clock": clock[side]} for side in demos]
    files += [{"file": f.name, "kind": k, "clock": clock[side]} for k in ("imu", "gripper", "ee_pose", "camera_pose") for side in demos if (f := out / f"{side}_{k}.csv").is_file()]
    cameras = {f"{side}_wrist": c for side, d in demos.items() if (c := lens(d / "slam_stdout.txt", done[side]["video"]["width"], done[side]["video"]["height"]))}
    if cameras:
        text = {"schema": "edl-calibration/1", "recording_id": out.name, "origin": "Estimated", "convention": "opencv", "note": "Intrinsics as given to the SLAM run. Equal numbers for two cameras describe the type of lens, not each camera.", "cameras": cameras}
        (out / "calibration.json").write_text(json.dumps(text, indent=1) + "\n", encoding="utf-8", newline="\n")
        files.append({"file": "calibration.json", "kind": "calibration"})
    note = {"changes": "Videos re-encoded and scaled down, every n-th frame kept. Finger-tip pose computed from the camera pose with the fixed gripper geometry. Opening computed from the finger tags. No sample was filled in, smoothed or moved.",
            "sync": sync, "camera_started_s_before_recording": {k: round(v, 6) for k, v in skip.items()}, "device": done}
    manifest = {"schema": "edl-recording/1", "recording_id": out.name, "origin": "Measured", **(about or {}), "conversion": note, "files": files}
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    return manifest


def motion(path: Path) -> dict:
    """What web/js/recording/video_motion.js measures in the browser: change of a small grey picture per second, brightness, stretches that stand still."""
    t, v, luma, runs, times, prev, prev_t, run, first = [], [], [], [], [], None, 0.0, None, None

    def differs(a: np.ndarray, b: np.ndarray) -> bool:
        return bool((np.abs(a - b) > 8).mean() > 0.003)
    with av.open(str(path)) as f:
        st = f.streams.video[0]
        st.thread_type = "AUTO"
        for frame in f.decode(st):
            now = float(frame.pts * st.time_base)
            times.append(now)
            g = frame.reformat(96, max(2, round(96 * frame.height / frame.width)), "rgb24", interpolation="AREA").to_ndarray().astype(np.float32) @ np.array([0.299, 0.587, 0.114], np.float32)
            luma.append(int(np.sort(g.astype(np.uint8), axis=None)[-(g.size // 4)]))
            if prev is not None:
                t.append((now + prev_t) / 2)
                v.append(float(np.abs(g - prev).mean()) / (now - prev_t))
                if run and not differs(first, g):
                    run[1] = now
                elif not differs(prev, g):
                    first = prev
                    runs.append(run := [prev_t, now])
                else:
                    run = None
            prev, prev_t = g, now
    step = np.median(np.diff(times))
    return {"t": [round(x, 5) for x in t], "v": [round(x, 3) if d < 1.8 * step else None for x, d in zip(v, np.diff(times))], "luma": int(np.median(luma)), "runs": [r for r in runs if r[1] - r[0] >= 0.2]}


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
