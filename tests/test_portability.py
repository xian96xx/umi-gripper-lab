"""The checkout must work on another machine, another drive and another OS."""
from __future__ import annotations

import ast
import re
import sys
import tempfile
import tomllib
from pathlib import Path

import pytest

from umi_gripper_lab import paths
from umi_gripper_lab.paths import ROOT, resolve_repo_path, to_repo_path

# The system font folder is the one absolute path the code may name.
ABSOLUTE = re.compile(r"""(?:^|["'\s(=])(?:[A-Za-z]:[\\/](?!Windows\b)|/(?:home|Users|mnt|root)/)""")
TEXT = {".json", ".js", ".py", ".toml", ".yml", ".html", ".css", ".xml"}
# import name -> distribution name, where they differ
DIST = {"cv2": "opencv-python-headless", "PIL": "pillow", "imageio": "imageio", "av": "av"}


def _files(*dirs: str):
    for d in dirs:
        yield from (p for p in (ROOT / d).rglob("*") if p.suffix in TEXT and "vendor" not in p.parts and "__pycache__" not in p.parts)


def test_no_absolute_paths_in_code_or_artefacts():
    bad = [f"{p.relative_to(ROOT).as_posix()}: {m.group(0)}" for p in _files("src", "scripts", "configs", "outputs", "assets", "web")
           for m in [ABSOLUTE.search(p.read_text(encoding="utf-8"))] if m]
    assert not bad, bad


def test_repo_paths_round_trip_and_accept_backslashes():
    p = ROOT / "outputs" / "pilot_batch.json"
    assert to_repo_path(p) == "outputs/pilot_batch.json"
    assert resolve_repo_path("outputs\\pilot_batch.json") == resolve_repo_path("outputs/pilot_batch.json") == p


def test_root_override_is_checked(monkeypatch):
    monkeypatch.setenv(paths.ROOT_ENV, str(ROOT / "docs"))
    with pytest.raises(FileNotFoundError):
        paths.find_project_root()


def test_root_is_found_without_any_generated_file():
    with tempfile.TemporaryDirectory() as d:
        root = Path(d)
        assert not paths._looks_like_root(root)
        for f in ("pyproject.toml", "configs/quality_gates.json"):
            (root / f).parent.mkdir(exist_ok=True)
            (root / f).write_bytes((ROOT / f).read_bytes())
        assert paths._looks_like_root(root)


def test_every_third_party_import_is_declared():
    project = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]
    declared = {re.split(r"[<>=!~\[; ]", d, maxsplit=1)[0].lower() for d in project["dependencies"] + project["optional-dependencies"]["dev"]}
    local = {"umi_gripper_lab", *(p.stem for d in ("scripts", "tests") for p in (ROOT / d).glob("*.py"))}
    used: dict[str, str] = {}
    for p in _files("src", "scripts", "tests"):
        if p.suffix != ".py":
            continue
        for node in ast.walk(ast.parse(p.read_text(encoding="utf-8"))):
            names = [a.name for a in node.names] if isinstance(node, ast.Import) else [node.module] if isinstance(node, ast.ImportFrom) and node.level == 0 else []
            for n in names:
                top = n.split(".")[0]
                if top not in sys.stdlib_module_names and top not in local:
                    used.setdefault(DIST.get(top, top).lower(), p.name)
    assert not {k: v for k, v in used.items() if k not in declared}


def test_links_and_file_names_in_documents_resolve():
    docs = [*ROOT.glob("*.md"), *(ROOT / "docs").rglob("*.md")]
    assert len(docs) >= 9
    broken = []
    for d in docs:
        text = d.read_text(encoding="utf-8")
        broken += [f"{d.name}: {u}" for u in re.findall(r"\]\(([^)#\s]+)", text) if "://" not in u and not (d.parent / u).exists()]
        broken += [f"{d.name}: {u}" for u in re.findall(r"`((?:src|scripts|configs|tests|web|docs|outputs|assets)/[\w./-]+\.\w+)`", text)
                   if not (ROOT / u).exists() and u != "web/studio3d.js"]      # named in the changelog as removed
    assert not broken, broken


def test_documents_only_cite_tests_that_exist():
    code = "".join(p.read_text(encoding="utf-8") for p in (ROOT / "tests").rglob("*.*") if p.suffix in (".py", ".js"))
    for d in (ROOT / "docs").rglob("*.md"):
        for name in re.findall(r"`(test_\w+)`", d.read_text(encoding="utf-8")):
            assert f"def {name}(" in code, f"{d.name}: {name}"
        for name in ("standard run passes every phase in order", "never complete while still held, same events at half the step", "ticking every step does not release it",
                     "changing the gate version invalidates the old record", "synthetic data cannot release a target in a measured batch"):
            assert name in code
    # Rows like "| CD-01 | ... | `name of a JavaScript test` |" and the acceptance table of the PRD.
    cited = [n for f in ("docs/modules/capture-designer.md", "docs/modules/data-viewer.md", "docs/modules/task-studio.md", "docs/modules/dataset-builder.md", "docs/PRD.md") for line in (ROOT / f).read_text(encoding="utf-8").splitlines()
             if line.startswith("| ") for n in re.findall(r"`([^`]+ [^`]+)`", line.rsplit(" | ", 1)[-1]) if n.isascii()]
    missing = [n for n in cited if n not in code and not n.startswith(("python ", "node "))]
    assert len(cited) >= 60 and not missing, missing
