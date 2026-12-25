"""scripts/convert_umi_recording.py: a UMI demo folder becomes a recording the Data Viewer can import. The folder is made up here, no real data is needed."""
from __future__ import annotations

import csv
import json
import os
import pickle
import tempfile
from fractions import Fraction
from pathlib import Path

import av
import convert_umi_recording as conv
import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
FPS, SECONDS = 120, 2.0


def demo(folder: Path, timecode: str, lost: range = range(0), sound: np.ndarray | None = None) -> Path:
    """Two seconds of a 120 fps camera with IMU at 200 Hz; pose and finger tags on every second frame, as the pipeline writes them. sound: one channel, 48 kHz."""
    folder.mkdir(parents=True)
    with av.open(str(folder / "raw_video.mp4"), "w") as f:
        f.metadata["creation_time"] = "2026-09-24T00:00:00.000000Z"
        st = f.add_stream("libx264", rate=FPS)
        st.width, st.height, st.pix_fmt = 320, 240, "yuv420p"
        st.metadata["timecode"] = timecode
        heard = f.add_stream("aac", rate=48000, layout="mono") if sound is not None else None
        for k in range(int(FPS * SECONDS)):
            img = np.full((240, 320, 3), 90, np.uint8)
            img[:, (2 * k) % 300 : (2 * k) % 300 + 20] = 220
            f.mux(st.encode(av.VideoFrame.from_ndarray(img, format="rgb24")))
        f.mux(st.encode())
        if heard:
            for k in range(0, len(sound) - 1023, 1024):
                part = av.AudioFrame.from_ndarray(sound[None, k : k + 1024].astype(np.float32), format="fltp", layout="mono")
                part.sample_rate, part.pts, part.time_base = 48000, k, Fraction(1, 48000)
                f.mux(heard.encode(part))
            f.mux(heard.encode())
    imu = np.arange(0, SECONDS, 1 / 200)
    streams = {"ACCL": {"samples": [{"value": [0.1, 9.8, 0.2], "cts": 1000 * t} for t in imu]}, "GYRO": {"samples": [{"value": [t, 0, 0], "cts": 1000 * t + 1} for t in imu]}}
    (folder / "imu_data.json").write_text(json.dumps({"1": {"streams": streams}}), encoding="utf-8")
    t = np.arange(0, SECONDS, 2 / FPS)
    with open(folder / "camera_trajectory.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["frame_idx", "timestamp", "state", "is_lost", "is_keyframe", "x", "y", "z", "q_x", "q_y", "q_z", "q_w"])
        w.writerows([k, x, 2, k in lost, False, 0.1 * x, 0, 0, 0, 0, 0, 1] for k, x in enumerate(t))
    tag = lambda x: {"rvec": np.zeros(3), "tvec": np.array([x, 0.0, 0.072]), "corners": np.zeros((4, 2), np.float32)}  # noqa: E731
    seen = [{"frame_idx": k, "time": float(x), "tag_dict": {} if k == 5 else {0: tag(-0.02 - 0.01 * x), 1: tag(0.02 + 0.01 * x)}} for k, x in enumerate(t)]
    (folder / "tag_detection.pkl").write_bytes(pickle.dumps(seen))
    return folder


def rows(path: Path) -> list[dict]:
    with open(path, encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


@pytest.fixture(scope="module")
def made():
    with tempfile.TemporaryDirectory() as d:
        base = Path(d)
        grip = base / "gripper_range.json"
        grip.write_text(json.dumps({"gripper_id": 0, "left_finger_tag_id": 0, "right_finger_tag_id": 1, "max_width": 0.08, "min_width": 0.01}), encoding="utf-8")
        left, right = demo(base / "left", "10:00:00:60", lost=range(30, 40)), demo(base / "right", "10:00:00:00")
        yield base / "REC-X", conv.convert(base / "REC-X", {"left": left, "right": right}, [grip], about={"license": "CC BY 4.0"})


def test_every_sample_keeps_its_own_time(made):
    out, _ = made
    with av.open(str(out / "left_wrist.mp4")) as f:
        t = [float(x.pts * f.streams.video[0].time_base) for x in f.decode(video=0)]
    assert np.allclose(t, np.arange(91) / 60, atol=2e-5), "the right camera stopped after 1.5 s, so the recording ends there"
    pose = rows(out / "left_ee_pose.csv")
    assert np.allclose([float(r["t_s"]) for r in pose], [k / 60 for k in range(91) if k not in range(30, 40)], atol=1e-6), "lost frames have no row"
    assert float(pose[-1]["y"]) == pytest.approx(0.086) and float(pose[-1]["z"]) == pytest.approx(0.21965)
    grip = rows(out / "left_gripper.csv")
    assert len(grip) == 90 and float(grip[0]["opening_mm"]) == pytest.approx(30.0)
    imu = rows(out / "left_imu.csv")
    assert float(imu[50]["gx"]) == pytest.approx(float(imu[50]["t_s"]) - 0.001, abs=1e-4), "the gyroscope is read at the times of the accelerometer"


def test_without_sound_two_devices_share_one_axis_by_time_code_but_not_a_clock(made):
    out, manifest = made
    assert manifest["conversion"]["sync"] == {"by": "time_code", "right_started_s_before_left": {"sound": None, "time_code": 0.5}}
    assert manifest["origin"] == "Measured" and manifest["license"] == "CC BY 4.0"
    assert manifest["conversion"]["camera_started_s_before_recording"] == {"left": 0.0, "right": 0.5}
    assert {f["clock"] for f in manifest["files"] if f["file"].startswith("right")} == {"right-camera"}
    right = rows(out / "right_ee_pose.csv")
    assert float(right[0]["t_s"]) == pytest.approx(0.0, abs=1e-6) and float(right[-1]["t_s"]) == pytest.approx(SECONDS - 0.5 - 1 / 60, abs=1e-6)
    assert {f["file"] for f in manifest["files"]} | {"manifest.json"} == {p.name for p in out.iterdir()}


def test_the_sound_both_cameras_heard_overrules_a_wrong_time_code():
    """On the real recording the time codes were five seconds wrong. Here the right camera started 0.25 s earlier, its time code says 0.5 s."""
    rng = np.random.default_rng(0)
    room = rng.normal(0, 0.02, 48000 * 3) + np.where(rng.random(48000 * 3) > 0.9997, 0.8, 0.0)
    with tempfile.TemporaryDirectory() as d:
        base, own = Path(d), lambda: rng.normal(0, 0.01, 96000)
        left, right = demo(base / "left", "10:00:00:60", sound=room[12000 : 12000 + 96000] + own()), demo(base / "right", "10:00:00:00", sound=room[:96000] + own())
        sync = (got := conv.convert(base / "REC-S", {"left": left, "right": right}))["conversion"]["sync"]
        assert sync["by"] == "sound" and sync["right_started_s_before_left"] == {"sound": pytest.approx(0.25, abs=0.002), "time_code": 0.5}
        assert {f["clock"] for f in got["files"]} == {"left-camera"}
        assert got["conversion"]["camera_started_s_before_recording"] == {"left": 0.0, "right": pytest.approx(0.25, abs=0.002)}
        assert float(rows(base / "REC-S" / "left_ee_pose.csv")[-1]["t_s"]) <= SECONDS - 0.25 + 0.002, "only what both cameras filmed"
    assert conv.heard_lag(rng.normal(0, 1, 48000), rng.normal(0, 1, 48000)) is None, "nothing in common"


def test_the_gripper_is_the_one_seen_most_often_not_the_first_one_listed():
    tag = lambda x: {"tvec": np.array([x, 0.0, 0.072])}  # noqa: E731
    frames = [{"time": k / 60, "tag_dict": {6: tag(-0.03), 7: tag(0.03), **({0: tag(-0.01)} if k < 3 else {})}} for k in range(20)]
    grips = [{"left_finger_tag_id": i, "right_finger_tag_id": i + 1, "min_width": 0.01} for i in (0, 6)]
    assert conv.own_range(frames, grips) is grips[1] and conv.own_range([{"time": 0, "tag_dict": {}}], grips) is None
    assert np.allclose(conv.opening(frames, grips[1])[1], 50.0)


def test_imu_layout_of_trumi_and_the_printed_lens():
    with tempfile.TemporaryDirectory() as d:
        t = [k / 200 for k in range(10)]
        (Path(d) / "imu.json").write_text(json.dumps({"ACCL": {"data": [[0, 9.8, 0]] * 10, "timestamps_s": t}, "GYRO": {"data": [[1, 2, 3]] * 10, "timestamps_s": t}}), encoding="utf-8")
        at, acc, gyro = conv.telemetry(Path(d) / "imu.json")
        assert np.allclose(at, t) and np.allclose(acc[3], [0, 9.8, 0]) and np.allclose(gyro[3], [1, 2, 3])
        (Path(d) / "slam.txt").write_text("\t-Camera 1 parameters (Kannala-Brandt): [ 948 948 1353 1009 -0.05 -0.06 0.07 -0.03 ]\n\t-Original image size: [ 2704 , 2028 ]\n", encoding="utf-8")
        cam = conv.lens(Path(d) / "slam.txt", 960, 720)
        assert cam["fx"] == pytest.approx(948 * 960 / 2704, abs=1e-3) and cam["distortion"] == [-0.05, -0.06, 0.07, -0.03] and cam["distortion_model"] == "fisheye"
        assert conv.lens(Path(d) / "none.txt", 960, 720) is None


def test_a_frozen_picture_is_found_after_encoding_with_many_key_frames():
    """Rate control makes every key frame a little different. Asking for equal pictures missed this in 12 of 12 encodings of the real video."""
    rng = np.random.default_rng(2)
    wall = (rng.random((60, 80)) * 160 + 40).repeat(4, 0).repeat(4, 1)
    with tempfile.TemporaryDirectory() as d:
        clip = Path(d) / "x.mp4"
        with av.open(str(clip), "w") as f:
            st = f.add_stream("libx264", rate=60)
            st.width, st.height, st.pix_fmt, st.bit_rate = 320, 240, "yuv420p", 600_000
            st.options = {"preset": "veryfast", "g": "15", "sc_threshold": "0"}
            for k in range(150):
                at = k if k < 40 else 40 if k < 100 else k - 60
                f.mux(st.encode(av.VideoFrame.from_ndarray(np.roll(wall, 3 * at, 1).astype(np.uint8), format="gray").reformat(format="yuv420p")))
            f.mux(st.encode())
        runs = conv.motion(clip)["runs"]
    assert len(runs) == 1 and runs[0] == pytest.approx([40 / 60, 100 / 60], abs=0.04)


class _Bomb:
    def __init__(self, folder: Path) -> None:
        self.folder = str(folder)

    def __reduce__(self):
        return os.mkdir, (self.folder,)


def test_a_downloaded_pickle_cannot_run_code():
    with tempfile.TemporaryDirectory() as d:
        bad, trace = Path(d) / "bad.pkl", Path(d) / "should-never-exist"
        bad.write_bytes(pickle.dumps([{"tag_dict": _Bomb(trace)}]))
        with pytest.raises(pickle.UnpicklingError, match="refused"):
            conv.read_plain(bad)
        assert not trace.exists()


def test_time_code_with_a_fractional_rate():
    """17:23:26:52 at 119.88 fps is what the pipeline's own folder names call 17.23.26.435..."""
    n = (3600 * 17 + 60 * 23 + 26) * 120 + 52
    assert float(n / Fraction(120000, 1001)) - (3600 * 17 + 60 * 23 + 26) == pytest.approx(63.04, abs=0.01)


def test_picture_change_matches_the_browser():
    """The offline measurement stands in for video_motion.js, so both must see the same motion."""
    was = json.loads((ROOT / "tests" / "fixtures" / "sample_motion.json").read_text(encoding="utf-8"))["left_wrist"]
    now = conv.motion(ROOT / "outputs" / "samples" / "REC-DEMO-01" / "left_wrist.mp4")
    a, b = (np.array([np.nan if v is None else v for v in x["v"]], float) for x in (now, was))
    ok = ~np.isnan(a) & ~np.isnan(b)
    assert np.allclose(now["t"], was["t"], atol=1e-3) and np.corrcoef(a[ok], b[ok])[0, 1] > 0.99
    assert abs(now["luma"] - was["luma"]) <= 8
