"""Turn one episode recorded with a head camera and two handheld grippers into files the Data Viewer imports.

    python scripts/convert_mobile_umi_recording.py OUT --source DATASET --episode N --left B --right A [--about ABOUT.json] [--calibration CAL.json]
    python scripts/convert_umi_recording.py OUT --motion        measure the picture change of the converted videos, for scripts/check_recording.js

DATASET is a LeRobot v3 folder with the columns of starpilot-ai/mobile_umi_test: pose, opening and IMU of the grippers A and B, the pose of
the head camera, the measured exposure time of every frame, and which values were measured. It does not say which gripper is in which hand.
OUT is the new recording folder. Keep it outside the repository unless the licence and the project owner allow otherwise.

Every row and every frame gets the measured exposure time, not the even 30 Hz grid. Values that the dataset marks as filled in have no row.
Nothing is smoothed or moved. Pictures are triggered by the head camera, so all files name one clock; whether that holds is what the page checks.
"""
from __future__ import annotations

import argparse
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
from pathlib import Path

import av
import numpy as np
from scipy.spatial.transform import Rotation as R

sys.path.insert(0, str(Path(__file__).resolve().parent))      # python -I leaves this folder out
from convert_umi_recording import _csv  # noqa: E402

CLOCK = "head-camera-trigger"
# Hand axes of this project (jaw opens along x, y up, fingers along -z) written in the axes of each marker cube. The dataset does not state them: they follow
# from comparing how the wrist cameras turned with the published orientation, and were checked against the head picture.
CUBE_TO_HAND = {"A": np.array([[0, 0, -1], [-1, 0, 0], [0, 1, 0]]), "B": np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]])}


def table(source: Path, episode: int) -> tuple[dict[str, np.ndarray], int]:
    """The rows of one episode, one array per column, and the number of its first frame in the video files. Flags are named valid.<what>."""
    import pyarrow.parquet as pq

    info = json.loads((source / "meta" / "info.json").read_text(encoding="utf-8"))
    parts = [pq.read_table(f) for f in sorted((source / "data").rglob("*.parquet"))]
    if len(parts) != 1 or any(len(list(d.rglob("*.mp4"))) > 1 for d in (source / "videos").iterdir()):
        raise ValueError("only datasets with one table and one file per video are supported")
    rows = np.flatnonzero(np.asarray(parts[0]["episode_index"].to_pylist()).ravel() == episode)
    if not len(rows):
        raise ValueError(f"there is no episode {episode}")
    cols = {n: np.array(parts[0][n].to_pylist(), float)[rows].reshape(len(rows), -1) for n in parts[0].column_names}
    for k, name in enumerate(info["features"]["valid"]["names"]):
        cols[f"valid.{name}"] = cols["valid"][:, k] > 0.5
    return cols, int(rows[0])


def video(src: Path, dst: Path, first: int, t: np.ndarray, ok: np.ndarray) -> dict:
    """H.264 in the size it has. Frame first + k of the source is row k; it gets the time of that row. Frames that were not recorded are left out."""
    with av.open(str(src)) as f, av.open(str(dst), "w", options={"movflags": "+faststart"}) as g:
        v, base = f.streams.video[0], Fraction(1, 90000)
        v.thread_type = "AUTO"
        out = g.add_stream("libx264", rate=v.average_rate)
        out.width, out.height, out.pix_fmt, out.time_base, out.codec_context.time_base = v.width, v.height, "yuv420p", base, base
        out.options = {"crf": "24", "preset": "veryfast", "g": "60", "bf": "0", "profile": "main"}       # as in convert_umi_recording.py
        n = 0
        for k, frame in enumerate(f.decode(v), -first):
            if k >= len(t):
                break
            if k < 0 or not ok[k]:
                continue
            same = frame.reformat(v.width, v.height, "yuv420p")
            same.pts, same.time_base = round(float(t[k]) / base), base
            g.mux(out.encode(same))
            n += 1
        g.mux(out.encode())
        return {"frames": n, "width": v.width, "height": v.height, "from": f"{v.width}x{v.height} {v.codec_context.name} {float(v.average_rate):.2f} fps, frame {first} on"}


def hand(out: Path, side: str, unit: str, c: dict[str, np.ndarray], t: np.ndarray) -> dict:
    """The tables of one gripper."""
    pose, seen, ok, imu = c[f"observation.gripper_{unit}.pose_world"], c[f"valid.gripper_{unit}_pose"], c[f"valid.gripper_{unit}_opening"], c[f"valid.imu_{unit}"]
    q, length = R.from_quat(pose[seen, 3:7]) * R.from_matrix(CUBE_TO_HAND[unit]), float(t[-1])
    done = {"gripper": unit, "pose": _csv(out / f"{side}_ee_pose.csv", "t_s,side,x,y,z,qx,qy,qz,qw", t[seen], length, side, np.column_stack([pose[seen, :3], q.as_quat()]), 6)}
    done["pose_bridged_with_the_imu"] = int((c["pose_source"][seen, "AB".index(unit)] == 2).sum())
    done["opening"] = _csv(out / f"{side}_gripper.csv", "t_s,side,opening_mm", t[ok], length, side, c[f"observation.gripper_{unit}.opening"][ok, 1], 3)
    done["frames_without_opening"] = int((~ok).sum())
    done["imu"] = _csv(out / f"{side}_imu.csv", "t_s,side,ax,ay,az,gx,gy,gz", t[imu], length, side, c[f"observation.imu_{unit}"][imu][:, [3, 4, 5, 0, 1, 2]], 5)
    return done


def convert(out: Path, source: Path, episode: int, units: dict[str, str], about: dict | None = None, calibration: dict | None = None) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    c, first = table(source, episode)
    t = c["exposure_t"][:, 0] - c["exposure_t"][0, 0]
    clips = {"ego": "stereo_left", **{f"{side}_wrist": f"wrist_{unit}" for side, unit in units.items()}}
    with ThreadPoolExecutor(len(clips)) as pool:
        jobs = {role: pool.submit(video, next((source / "videos" / f"observation.images.{cam}").rglob("*.mp4")), out / f"{role}.mp4", first, t, c[f"valid.img_{cam}"]) for role, cam in clips.items()}
        done = {role: j.result() for role, j in jobs.items()}
    head = c["valid.head_pose"]
    _csv(out / "ego_camera_pose.csv", "t_s,camera,x,y,z,qx,qy,qz,qw", t[head], float(t[-1]), "ego", c["observation.head.pose_world"][head], 6)
    done.update({side: hand(out, side, unit, c, t) for side, unit in units.items()})

    files = [{"file": f"{role}.mp4", "kind": "video", "role": role, "clock": CLOCK} for role in clips]
    files += [{"file": f"{side}_{kind}.csv", "kind": kind, "clock": CLOCK} for kind in ("imu", "gripper", "ee_pose") for side in units]
    files.append({"file": "ego_camera_pose.csv", "kind": "camera_pose", "clock": CLOCK})
    if calibration:
        (out / "calibration.json").write_text(json.dumps({**calibration, "recording_id": out.name}, indent=1) + "\n", encoding="utf-8", newline="\n")
        files.append({"file": "calibration.json", "kind": "calibration"})
    note = {"changes": "Videos re-encoded in the size they have. Rows and frames take the measured exposure time instead of the even 30 Hz grid. Orientation turned by a fixed rotation into this project's hand axes. "
                       "Values marked as filled in were left out. Nothing was smoothed or moved here; the dataset itself is smoothed over one frame.",
            "position": "centre of the marker cube on the gripper, as published, not the finger tips", "imu": "mean over a frame, 30 per second, as published; the raw 300 Hz data is not part of the dataset",
            "episode": episode, "device": done}
    manifest = {"schema": "edl-recording/1", "recording_id": out.name, "origin": "Measured", **(about or {}), "conversion": note, "files": files}
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    return manifest


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("out", type=Path)
    ap.add_argument("--source", type=Path, required=True)
    ap.add_argument("--episode", type=int, required=True)
    ap.add_argument("--left", choices="AB", required=True, help="the gripper in the left hand")
    ap.add_argument("--right", choices="AB", required=True)
    ap.add_argument("--about", type=Path, help="JSON with source, licence and attribution, copied into the manifest")
    ap.add_argument("--calibration", type=Path, help="JSON in the page's calibration format, copied into the recording")
    a = ap.parse_args()
    if a.left == a.right:
        ap.error("--left and --right name the same gripper")
    read = lambda p: json.loads(p.read_text(encoding="utf-8")) if p else None  # noqa: E731
    got = convert(a.out, a.source, a.episode, {"left": a.left, "right": a.right}, read(a.about), read(a.calibration))
    print(json.dumps(got["conversion"], ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
