"""scripts/convert_mobile_umi_recording.py: one episode of a LeRobot v3 folder becomes a recording the Data Viewer can import. The folder is made up here, no real data is needed."""
from __future__ import annotations

import csv
import json
import tempfile
from fractions import Fraction
from pathlib import Path

import av
import convert_mobile_umi_recording as conv
import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from scipy.spatial.transform import Rotation as R

BEFORE, N = 10, 40                                   # frames of the episode before, and of the one that is converted
FLAGS = ["head_pose", "gripper_A_pose", "gripper_A_opening", "gripper_B_pose", "gripper_B_opening", "img_stereo_left", "img_wrist_A", "img_wrist_B", "imu_A", "imu_B"]
LOST = {"head_pose": [3], "gripper_B_pose": [7, 8], "gripper_A_opening": [5], "img_wrist_A": [20], "imu_B": [0]}      # rows of the episode that were filled in
rng = np.random.default_rng(1)
SHOT = 134.87 + np.arange(N) / 30 + rng.uniform(0, 0.004, N)          # exposure times: uneven, and not starting at zero


def dataset(folder: Path) -> Path:
    """Two episodes in one table and one file per camera. Picture k is k * 4 bright, so that a frame can be told from the next."""
    (folder / "meta").mkdir(parents=True)
    (folder / "meta" / "info.json").write_text(json.dumps({"features": {"valid": {"names": FLAGS}}}), encoding="utf-8")
    n, valid = BEFORE + N, np.ones((BEFORE + N, len(FLAGS)))
    for name, rows in LOST.items():
        valid[[BEFORE + k for k in rows], FLAGS.index(name)] = 0
    col = {"episode_index": [0] * BEFORE + [1] * N, "exposure_t": np.concatenate([np.arange(BEFORE) / 30, SHOT]), "valid": valid, "pose_source": np.tile([1, 2], (n, 1))}
    turned = {"A": R.identity().as_quat(), "B": R.from_euler("z", 90, degrees=True).as_quat()}
    for k, unit in enumerate("AB"):
        col[f"observation.gripper_{unit}.pose_world"] = [[i / 100, k, 1, *turned[unit]] for i in range(n)]
        col[f"observation.gripper_{unit}.opening"] = [[0, 50 + 20 * k + i / 10, 0] for i in range(n)]
        col[f"observation.imu_{unit}"] = [[1, 2, 3, 4, 5, 6 + k] for _ in range(n)]
    col["observation.head.pose_world"] = [[0, 0, i / 100, 0, 0, 0, 1] for i in range(n)]
    (folder / "data" / "chunk-000").mkdir(parents=True)
    pq.write_table(pa.table({k: (v.tolist() if isinstance(v, np.ndarray) else v) for k, v in col.items()}), folder / "data" / "chunk-000" / "file-000.parquet")
    for cam in ("stereo_left", "wrist_A", "wrist_B"):
        at = folder / "videos" / f"observation.images.{cam}" / "chunk-000"
        at.mkdir(parents=True)
        with av.open(str(at / "file-000.mp4"), "w") as f:
            st = f.add_stream("libx264", rate=30)
            st.width, st.height, st.pix_fmt = 128, 80, "yuv420p"
            for k in range(n):
                f.mux(st.encode(av.VideoFrame.from_ndarray(np.full((80, 128), 20 + 4 * k, np.uint8), format="gray").reformat(format="yuv420p")))
            f.mux(st.encode())
    return folder


def rows(path: Path) -> list[dict]:
    with open(path, encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


@pytest.fixture(scope="module")
def made():
    with tempfile.TemporaryDirectory() as d:
        source, out = dataset(Path(d) / "source"), Path(d) / "REC-X"
        yield source, out, conv.convert(out, source, 1, {"left": "B", "right": "A"}, about={"license": "Apache-2.0"}, calibration={"schema": "edl-calibration/1", "cameras": {}})


def test_frames_and_rows_keep_the_measured_exposure_time(made):
    _, out, _ = made
    t = SHOT - SHOT[0]
    for role, unit in (("ego", None), ("left_wrist", "B"), ("right_wrist", "A")):
        with av.open(str(out / f"{role}.mp4")) as f:
            got = [(float(x.pts * x.time_base), x.to_ndarray(format="gray").mean()) for x in f.decode(video=0)]
        kept = [k for k in range(N) if k not in LOST.get(f"img_wrist_{unit}", [])]
        assert np.allclose([g[0] for g in got], t[kept], atol=float(Fraction(1, 90000))), role
        want = np.array([20 + 4 * (BEFORE + k) for k in kept])
        assert np.abs(np.array([g[1] for g in got]) - want).max() < 2, "the pictures of this episode, not of the one before"
    assert np.allclose([float(r["t_s"]) for r in rows(out / "right_ee_pose.csv")], t, atol=1e-4)


def test_values_that_were_filled_in_have_no_row(made):
    _, out, manifest = made
    count = {f: len(rows(out / f"{f}.csv")) for f in ("ego_camera_pose", "left_ee_pose", "right_ee_pose", "left_gripper", "right_gripper", "left_imu", "right_imu")}
    assert count == {"ego_camera_pose": N - 1, "left_ee_pose": N - 2, "right_ee_pose": N, "left_gripper": N, "right_gripper": N - 1, "left_imu": N - 1, "right_imu": N}
    assert manifest["conversion"]["device"]["left"]["pose_bridged_with_the_imu"] == N - 2 and manifest["conversion"]["device"]["right"]["pose_bridged_with_the_imu"] == 0


def test_each_hand_gets_its_own_gripper_in_the_axes_of_this_project(made):
    _, out, _ = made
    for side, unit, fingers in (("left", "B", [-1, 0, 0]), ("right", "A", [1, 0, 0])):      # B is turned by 90 degrees about z
        p, g, m = rows(out / f"{side}_ee_pose.csv")[0], rows(out / f"{side}_gripper.csv")[0], rows(out / f"{side}_imu.csv")[-1]
        assert float(p["y"]) == "AB".index(unit) and float(p["x"]) == pytest.approx(BEFORE / 100)
        q = R.from_quat([float(p[k]) for k in ("qx", "qy", "qz", "qw")])
        assert np.allclose(q.apply([0, 0, -1]), fingers, atol=1e-5) and np.allclose(q.apply([0, 1, 0]), [0, 0, 1], atol=1e-5), side
        assert float(g["opening_mm"]) == pytest.approx(51 + 20 * "AB".index(unit))
        assert [float(m[k]) for k in ("ax", "ay", "az", "gx", "gy", "gz")] == [4, 5, 6 + "AB".index(unit), 1, 2, 3], "the dataset names the gyroscope first"


def test_the_manifest_says_what_this_is(made):
    source, out, manifest = made
    assert manifest["origin"] == "Measured" and manifest["license"] == "Apache-2.0" and manifest["recording_id"] == "REC-X"
    assert {f["file"] for f in manifest["files"]} | {"manifest.json"} == {p.name for p in out.iterdir()}
    assert {f.get("clock") for f in manifest["files"] if f["kind"] != "calibration"} == {conv.CLOCK}
    with pytest.raises(ValueError, match="no episode 7"):
        conv.table(source, 7)
