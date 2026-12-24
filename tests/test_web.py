"""The static page: every script present and loaded once, data in step with outputs/, JavaScript tests green."""
from __future__ import annotations

import json
import re
import shutil
import subprocess

import pytest

from umi_gripper_lab.paths import ROOT
from umi_gripper_lab.pilot_batch import OUT_FILES

WEB = ROOT / "web"
HTML = (WEB / "index.html").read_text(encoding="utf-8")
SCRIPTS = re.findall(r'<script src="([^"]+)"', HTML)


def _global(path: str) -> dict:
    raw = (WEB / path).read_text(encoding="utf-8")
    return json.loads(raw[raw.index("{"): raw.rindex("}") + 1])


def test_every_module_is_loaded_exactly_once():
    assert len(SCRIPTS) == len(set(SCRIPTS)) and all((WEB / s).is_file() for s in SCRIPTS)
    modules = {p.relative_to(WEB).as_posix() for p in (WEB / "js").rglob("*.js")}
    assert modules == {s for s in SCRIPTS if s.startswith("js/")}


def test_no_two_scripts_claim_the_same_global():
    """Classic scripts share EDL.*; a second module of the same name silently replaces the first."""
    owner: dict[str, str] = {}
    for s in SCRIPTS:
        for name in set(re.findall(r"(?:\(root\.EDL = root\.EDL \|\| \{\}\)|\bEDL)\.(\w+) = ", (WEB / s).read_text(encoding="utf-8"))):
            assert owner.setdefault(name, s) == s, f"EDL.{name} is defined by {owner[name]} and {s}"
    assert {"motion", "taskMotion", "visibility", "createDesignerView"} <= set(owner)


def test_capture_designer_data_matches_its_sources():
    raw = (WEB / "capture_config.js").read_text(encoding="utf-8")
    assert json.loads(raw[raw.index("{"): raw.rindex("}") + 1]) == json.loads((ROOT / "configs" / "capture_designer.json").read_text(encoding="utf-8")), "run: python scripts/build_web.py"
    raw = (WEB / "human_data.js").read_text(encoding="utf-8")
    assert json.loads(raw[raw.index("{"): raw.rindex("}") + 1]) == json.loads((ROOT / "assets" / "human" / "human_model.json").read_text(encoding="utf-8")), "run: python scripts/build_human.py"


def test_recording_rules_on_the_page_match_their_source():
    data = json.loads((WEB / "library_data.js").read_text(encoding="utf-8").split("=", 1)[1].strip().rstrip(";"))
    for key, source in (("recording_checks", "recording_checks"), ("task_rules", "task_library"), ("dataset_rules", "dataset_rules")):
        assert data[key] == json.loads((ROOT / "configs" / f"{source}.json").read_text(encoding="utf-8")), "run: python scripts/build_web.py"
    assert data["sample"]["tasks_csv"] == (ROOT / "assets" / "tasks" / "sample_tasks.csv").read_text(encoding="utf-8-sig")
    assert data["sample"]["ledger"] == json.loads((ROOT / "outputs" / "sample_ledger.json").read_text(encoding="utf-8"))


def test_page_needs_no_network_and_carries_no_video():
    refs = re.findall(r'(?:src|href)="([^"#]+)"', HTML)
    assert not [r for r in refs if "//" in r]
    assert all((WEB / r).is_file() for r in refs)
    assert not list(WEB.rglob("*.mp4"))


def test_page_data_matches_outputs():
    data = _global("data.js")
    want = [json.loads((ROOT / "outputs" / f).read_text(encoding="utf-8")) for f in OUT_FILES.values()]
    assert data["batches"] == want, "run: python scripts/build_web.py"
    assert data["gates"] == json.loads((ROOT / "configs" / "quality_gates.json").read_text(encoding="utf-8"))
    assert data["orders"] == json.loads((ROOT / "configs" / "delivery_orders.json").read_text(encoding="utf-8"))
    assert data["product_metrics"] == json.loads((ROOT / "configs" / "product_metrics.json").read_text(encoding="utf-8"))["metrics"]
    physics = _global("physics_data.js")
    assert physics["items"] == json.loads((ROOT / "outputs" / "physics_trajectories.json").read_text(encoding="utf-8"))["items"]
    assert {s["task_id"] for b in want for s in b["samples"]} <= set(physics["scenes"])


def test_3d_library_is_complete():
    bundle = _global("assets_3d.js")
    assert len(bundle["catalog"]) == 25 and len(bundle["scene_objects"]) == 12
    for sid in ("kitchen_prep", "industrial_bench", "retail_pack"):
        scene = bundle["scenes"][sid]
        assert scene["props"] and scene["tasks"] and scene["demo"]


def test_both_modes_are_labelled_on_the_page():
    assert "运动学预览，不是物理仿真" in HTML and "MuJoCo 物理仿真，非真机" in HTML


def test_javascript_rules():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js is not installed")
    files = sorted(str(p) for p in (ROOT / "tests" / "js").glob("*.test.js"))
    r = subprocess.run([node, "--test", *files], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=120)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-1000:]
