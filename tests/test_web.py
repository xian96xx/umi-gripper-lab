"""The static page: every script present and loaded once, data in step with outputs/, JavaScript tests green."""
from __future__ import annotations

import gzip
import json
import re
import shutil
import subprocess

import pytest

from umi_gripper_lab.paths import ROOT
from umi_gripper_lab.pilot_batch import OUT_FILES

WEB = ROOT / "web"
HTML = (WEB / "index.html").read_text(encoding="utf-8")
APP = (WEB / "app.js").read_text(encoding="utf-8")
TAGS = re.findall(r'<script (?:type="later" data-turn="(\d)" data-)?src="([^"?]+)\?v=[\d.]+"', HTML)   # (turn, file): no turn for what the front page needs
SCRIPTS = [s for _, s in TAGS]
LAZY = dict(re.findall(r'(UMI_\w+): "(\w+\.js)"', APP))                             # data that is loaded when the one page that reads it opens


def _global(path: str) -> dict:
    raw = (WEB / path).read_text(encoding="utf-8")
    return json.loads(raw[raw.index("{"): raw.rindex("}") + 1])


def test_every_module_is_loaded_exactly_once():
    assert len(SCRIPTS) == len(set(SCRIPTS)) and all((WEB / s).is_file() for s in SCRIPTS)
    modules = {p.relative_to(WEB).as_posix() for p in (WEB / "js").rglob("*.js")}
    assert modules == {s for s in SCRIPTS if s.startswith("js/")}


def _uses() -> dict[str, set[str]]:
    """For every script the scripts whose EDL.* or window.UMI_* it uses, found by name in the text."""
    text = {s: re.sub(r"/\*.*?\*/", "", (WEB / s).read_text(encoding="utf-8"), flags=re.S) for s in SCRIPTS}
    owner = {n: s for s, t in text.items() if s != "app.js" for n in re.findall(r"(?:\(root\.EDL = root\.EDL \|\| \{\}\)|\bEDL|\bE|^window)\.(\w+) = ", t, flags=re.M)}

    def names(t: str) -> set[str]:
        found = set(re.findall(r"\b(?:EDL|E|window)\.(\w+)", t))
        for m in re.finditer(r"\}\s*=\s*(?:window\.|root\.)?EDL\b(?!\.)", t):     # { a, b: c, d: { e } } = EDL
            at, depth, top = m.start(), 1, ""
            while depth:
                at -= 1
                depth += {"}": 1, "{": -1}.get(t[at], 0)
                top = t[at] + top if depth == 1 and t[at] not in "{}" else top
            found |= {re.split(r"[:=]", x)[0].strip() for x in top.split(",")}
        return found

    return {s: {owner[n] for n in names(t) if n in owner} - {s} for s, t in text.items()} | {"names": {n: {s} for n, s in owner.items()}}


def test_a_page_is_opened_when_everything_it_uses_is_there():
    """app.js opens a page as soon as the scripts that it names for it have run, so whatever those use has to be listed before them."""
    uses = _uses()
    owner = {n: next(iter(s)) for n, s in uses.pop("names").items()}

    def all_of(names) -> set[str]:
        todo, got = [owner[n] for n in names if n in owner], set()
        while todo:
            if (s := todo.pop()) not in got:
                got.add(s)
                todo += uses[s]
        return got

    shared = re.findall(r"EDL\.(\w+)", APP[APP.index("const common = "): APP.index("})());")])
    pages = {name: (re.findall(r"\w+", needs), body) for name, needs, body in re.findall(r'page\("(\w+)", \[([^\]]*)\], (.*)\);\n', APP)}
    assert set(pages) == set(re.findall(r'data-view="(\w+)"', HTML)), "every entry of the menu has its page"
    for name, (needs, body) in pages.items():
        last = max(SCRIPTS.index(owner[n]) for n in needs if n not in LAZY)
        late = {s for s in all_of(re.findall(r"EDL\.(\w+)", body) + needs + (shared if "common()" in body else [])) if SCRIPTS.index(s) > last}
        assert not late, f"{name} uses {sorted(late)}, listed after {SCRIPTS[last]}"
    assert SCRIPTS.index("js/views/tour.js") > SCRIPTS.index("js/views/viewer_view.js")
    # what app.js needs at once, and the first page, are there before it runs
    first = {s for turn, s in TAGS if not turn}
    assert all_of(["createGL", "objectFactory", "load", "storage", "createLiveView"]) <= first
    # turn 4 goes ahead of 2 and 3 when the design page is the one that was asked for
    assert all_of(["createDesignerView"]) <= first | {s for turn, s in TAGS if turn == "4"}


def test_the_front_page_does_not_wait_for_the_others():
    turns = [int(turn or 1) for turn, _ in TAGS]
    assert SCRIPTS[-1] == "app.js" and turns[:-1] == sorted(turns[:-1]) and set(turns) == {1, 2, 3, 4}
    size = {n: sum(len(gzip.compress((WEB / s).read_bytes().replace(b"\r\n", b"\n"))) for t, s in zip(turns, SCRIPTS) if t == n) / 1024 for n in (1, 2)}
    assert size[1] < 320 and size[2] < 160, f"{size} KB have to arrive before the front page, and then the recording page, can open"
    # big data is left for the page that reads it, and the recording comes in pieces
    assert set(LAZY) == {"UMI_PHYSICS", "UMI_HUMAN"} and all((WEB / f).is_file() and f not in SCRIPTS for f in LAZY.values())
    roles = re.findall(r'"(\w+)"', re.search(r"\.\.\.(\[[^\]]+\])\.map\(\(x\) => `sample_recording_", APP).group(1))
    assert {"sample_recording.js", *(f"sample_recording_{r}.js" for r in roles)} == {p.name for p in WEB.glob("sample_recording*.js")}
    assert not [s for s in SCRIPTS if s.startswith("sample_recording")]


def test_every_address_carries_the_version():
    """A browser may keep a file for ten minutes. Without the version, somebody who reloads after a release gets the new page with old scripts."""
    given = re.findall(r'(?:src|href)="[\w./-]+\.(?:js|css)([^"]*)"', HTML)
    version = re.search(r'^version = "(.+)"', (ROOT / "pyproject.toml").read_text(encoding="utf-8"), re.M).group(1)
    released = re.search(r"^## (\d[\d.]+)：", (ROOT / "CHANGELOG.md").read_text(encoding="utf-8"), re.M).group(1)
    assert len(given) == len(SCRIPTS) + 1 and set(given) == {f"?v={version}"} and version == released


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
    refs = [r.split("?")[0] for r in re.findall(r'(?:src|href)="([^"#]+)"', HTML)]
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
