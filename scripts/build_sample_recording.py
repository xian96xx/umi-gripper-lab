"""Make the sample recording for the Data Viewer and wrap it for the page.

    python scripts/build_sample_recording.py            simulate, render, write outputs/samples/ and web/sample_recording*.js
    python scripts/build_sample_recording.py --wrap     only wrap the files that are already in outputs/samples/

The page loads web/sample_recording.js on demand and feeds the files through the same importer as a user's own files. That file holds the data and
the first bytes of every video, which is enough to show the recording; the pictures follow, one file per video, so that nobody waits for 1.3 MB.
"""
from __future__ import annotations

import base64
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "src") not in sys.path:
    sys.path.insert(0, str(ROOT / "src"))

RECORDING_ID = "REC-DEMO-01"
FOLDER = ROOT / "outputs" / "samples" / RECORDING_ID
TYPES = {".mp4": "video/mp4", ".csv": "text/csv", ".json": "application/json"}


def pictures_at(video: bytes) -> int:
    """Where the pictures of an MP4 begin. The table of frames has to come before them, as it does with movflags=+faststart."""
    at, seen = 0, set()
    while at + 8 <= len(video):
        kind = video[at + 4 : at + 8]
        if kind == b"mdat":
            assert b"moov" in seen, "the table of frames comes after the pictures"
            return at
        seen.add(kind)
        at += int.from_bytes(video[at : at + 4], "big")
    raise ValueError("no pictures in this file")


def wrap(folder: Path = FOLDER) -> dict[str, str]:
    """What the page loads, as file name -> text."""
    files, out = [], {}
    for f in sorted(folder.iterdir()):
        if f.suffix == ".mp4":
            video, rest = f.read_bytes(), f"sample_recording_{f.stem}.js"
            cut = pictures_at(video)
            body = {"size": len(video), "base64": base64.b64encode(video[:cut]).decode(), "rest": rest}
            out[rest] = f'(window.UMI_SAMPLE_PICTURES = window.UMI_SAMPLE_PICTURES || {{}})["{f.name}"] = "{base64.b64encode(video[cut:]).decode()}";\n'
        else:
            body = {"text": f.read_text(encoding="utf-8")}
        files.append({"name": f.name, "type": TYPES[f.suffix], **body})
    out["sample_recording.js"] = "window.UMI_SAMPLE_RECORDING = " + json.dumps({"recording_id": folder.name, "files": files}, ensure_ascii=False, separators=(",", ":")) + ";\n"
    return out


def main(argv: list[str]) -> None:
    if "--wrap" not in argv:
        from umi_gripper_lab.simulation import recording

        assert recording.RECORDING_ID == RECORDING_ID
        recording.build(FOLDER)
    for name, text in wrap().items():
        (ROOT / "web" / name).write_text(text, encoding="utf-8", newline="\n")
        print(f"Wrote web/{name} ({len(text) / 1e6:.2f} MB) from {FOLDER.relative_to(ROOT).as_posix()}")


if __name__ == "__main__":
    main(sys.argv[1:])
