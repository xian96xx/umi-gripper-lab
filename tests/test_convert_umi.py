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


def demo(folder: Path, timecode: str, lost: range = range(0)) -> Path:
    """Two seconds of a 120 fps camera with IMU at 200 Hz; pose and finger tags on every second frame, as the pipeline writes them."""
    folder.mkdir(parents=True)
    with av.open(str(folder / "raw_video.mp4"), "w") as f:
        f.metadata["creation_time"] = "2026-09-24T00:00:00.000000Z"
        st = f.add_stream("libx264", rate=FPS)
        st.width, st.height, st.pix_fmt = 320, 240, "yuv420p"
        st.metadata["timecode"] = timecode
        for k in range(int(FPS * SECONDS)):
            img = np.full((240, 320, 3), 90, np.uint8)
            img[:, (2 * k) % 300 : (2 * k) % 300 + 20] = 220
            f.mux(st.encode(av.VideoFrame.from_ndarray(img, format="rgb24")))
        f.mux(st.encode())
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
    assert np.allclose(t, np.arange(120) / 60, atol=2e-5)
    pose = rows(out / "left_ee_pose.csv")
    assert np.allclose([float(r["t_s"]) for r in pose], [k / 60 for k in range(120) if k not in range(30, 40)], atol=1e-6), "lost frames have no row"
    assert float(pose[-1]["y"]) == pytest.approx(0.086) and float(pose[-1]["z"]) == pytest.approx(0.21965)
    grip = rows(out / "left_gripper.csv")
    assert len(grip) == 119 and float(grip[0]["opening_mm"]) == pytest.approx(30.0)
    imu = rows(out / "left_imu.csv")
    assert float(imu[50]["gx"]) == pytest.approx(float(imu[50]["t_s"]) - 0.001, abs=1e-4), "the gyroscope is read at the times of the accelerometer"


def test_two_devices_share_one_axis_by_time_code(made):
    out, manifest = made
    assert manifest["origin"] == "Measured" and manifest["license"] == "CC BY 4.0"
    assert manifest["conversion"]["camera_started_s_before_recording"] == {"left": 0.0, "right": 0.5}
    assert {f["clock"] for f in manifest["files"] if f["file"].startswith("right")} == {"right-camera"}
    right = rows(out / "right_ee_pose.csv")
    assert float(right[0]["t_s"]) == pytest.approx(0.0, abs=1e-6) and float(right[-1]["t_s"]) == pytest.approx(SECONDS - 0.5 - 1 / 60, abs=1e-6)
    assert {f["file"] for f in manifest["files"]} | {"manifest.json"} == {p.name for p in out.iterdir()}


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
