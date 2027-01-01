"""The sample recording of the Data Viewer: a real run of the simulation, packed for the page, with its answers kept apart."""
from __future__ import annotations

import base64
import csv
import json
import sys
from pathlib import Path

import numpy as np
import pytest

from umi_gripper_lab.simulation import recording

ROOT = Path(__file__).resolve().parents[1]
FOLDER = ROOT / "outputs" / "samples" / recording.RECORDING_ID
TRUTH = json.loads(FOLDER.with_name(f"{FOLDER.name}.truth.json").read_text(encoding="utf-8"))
sys.path.insert(0, str(ROOT / "scripts"))


def rows(name: str) -> list[dict]:
    with open(FOLDER / name, encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


@pytest.fixture(scope="module")
def run() -> dict:
    return recording.simulate()


def test_a_new_run_gives_the_stored_result(run):
    """Physics may differ in the last digits between systems, not in what happens."""
    names = [e["event"] for e in run["events"]]
    assert names == [e["event"] for e in TRUTH["events"]]
    assert np.allclose([e["t"] for e in run["events"]], [e["t"] for e in TRUTH["events"]], atol=0.05)
    assert run["fsm"]["drops"] == 1 and run["fsm"]["retries"] == 1 and run["fsm"]["phase"] == "success"
    assert run["duration"] == pytest.approx(TRUTH["duration_s"], abs=0.05)


def test_labels_come_from_the_run(run):
    stored = json.loads((FOLDER / "annotation.json").read_text(encoding="utf-8"))
    fresh = recording.annotation(run)
    assert [(s["phase"], s["hand"]) for s in fresh["segments"]] == [(s["phase"], s["hand"]) for s in stored["segments"]]
    assert [(e["class"], e["type"]) for e in stored["events"]] == [("failure", "drop"), ("recovery", "regrasp")]


def test_sensor_files_have_the_promised_rates_and_the_injected_hole():
    for name, hz in (("ee_pose.csv", 60), ("gripper_state.csv", 100), ("imu.csv", 200)):
        t = np.array([float(r["t_s"]) for r in rows(name) if r["side"] == "left"])
        assert 1 / np.median(np.diff(t)) == pytest.approx(hz, rel=0.01), name
    t = np.array([float(r["t_s"]) for r in rows("imu.csv") if r["side"] == "right"])
    k = int(np.argmax(np.diff(t)))
    a, b = TRUTH["imu_right_lost_s"]
    assert t[k + 1] - t[k] == pytest.approx(b - a, abs=0.02) and t[k] == pytest.approx(a + TRUTH["offsets_ms"]["imu"] / 1000, abs=0.02)


def test_the_answers_are_not_in_the_recording():
    assert not list(FOLDER.glob("*truth*"))
    text = "".join((FOLDER / f).read_text(encoding="utf-8") for f in ("manifest.json", "annotation.json", "calibration.json"))
    assert "offset" not in text.lower() and "dropped" not in text.lower()
    assert json.loads((FOLDER / "manifest.json").read_text(encoding="utf-8"))["origin"] == "Synthetic"


def test_the_page_carries_the_same_files():
    import build_sample_recording

    web = {p.name: p.read_text(encoding="utf-8") for p in (ROOT / "web").glob("sample_recording*.js")}
    assert web == build_sample_recording.wrap(), "run: python scripts/build_sample_recording.py --wrap"
    page = json.loads(web["sample_recording.js"].split("=", 1)[1].strip().rstrip(";"))
    for f in page["files"]:                       # put together again, every file is the one in outputs/samples
        whole = (FOLDER / f["name"]).read_bytes()
        if "rest" not in f:
            assert f["text"] == whole.decode("utf-8").replace("\r\n", "\n"), f["name"]
            continue
        rest = web[f["rest"]]
        assert f'["{f["name"]}"] = "' in rest
        assert base64.b64decode(f["base64"]) + base64.b64decode(rest.split('"] = "', 1)[1].rsplit('"', 1)[0]) == whole and f["size"] == len(whole), f["name"]
    assert len(web["sample_recording.js"]) < 500_000, "what the page waits for before it shows the recording"
    listed = {f["file"] for f in json.loads((FOLDER / "manifest.json").read_text(encoding="utf-8"))["files"]}
    assert listed | {"manifest.json"} == {f.name for f in FOLDER.iterdir()}
