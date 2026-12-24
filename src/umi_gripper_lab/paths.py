"""Project-root resolution and portable path serialisation.

Every path written into a JSON / JS artefact goes through ``to_repo_path`` so the
files stay valid on another machine, another drive letter or another OS.
"""
from __future__ import annotations

import os
from pathlib import Path, PureWindowsPath

ROOT_ENV = "UMI_LAB_ROOT"


def _looks_like_root(p: Path) -> bool:
    """Only hand-written files count, so a checkout without any generated file is recognised too."""
    return (p / "pyproject.toml").is_file() and (p / "configs" / "quality_gates.json").is_file()


def find_project_root() -> Path:
    """Locate the repository root: env override -> parents of this file -> cwd."""
    env = os.environ.get(ROOT_ENV)
    if env:
        root = Path(env).expanduser().resolve()
        if not _looks_like_root(root):
            raise FileNotFoundError(f"{ROOT_ENV}={root} is not an umi-gripper-lab checkout")
        return root
    for cand in (*Path(__file__).resolve().parents, Path.cwd(), *Path.cwd().parents):
        if _looks_like_root(cand):
            return cand
    raise FileNotFoundError(
        "Cannot locate the umi-gripper-lab repository root. "
        f"Run from inside the checkout or set {ROOT_ENV}."
    )


ROOT = find_project_root()


def to_repo_path(p: str | Path) -> str:
    """Serialise a path relative to the repo root with forward slashes.

    Paths outside the repo (a custom output directory) cannot be made portable and
    are returned as absolute POSIX-style strings.
    """
    path = Path(p)
    path = path if path.is_absolute() else ROOT / path
    path = path.resolve()
    try:
        return path.relative_to(ROOT).as_posix()
    except ValueError:
        return path.as_posix()


def resolve_repo_path(s: str | Path) -> Path:
    """Inverse of ``to_repo_path``; also accepts strings written with backslashes."""
    raw = PureWindowsPath(str(s)).as_posix() if "\\" in str(s) else str(s)
    path = Path(raw)
    return path if path.is_absolute() else ROOT / path
