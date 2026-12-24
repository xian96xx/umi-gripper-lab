"""Make the sample recording for the Data Viewer and wrap it for the page.

    python scripts/build_sample_recording.py            simulate, render, write outputs/samples/ and web/sample_recording.js
    python scripts/build_sample_recording.py --wrap     only wrap the files that are already in outputs/samples/

The page loads web/sample_recording.js on demand and feeds the files through the same importer as a user's own files.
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


def wrap(folder: Path = FOLDER) -> dict:
    files = []
    for f in sorted(folder.iterdir()):
        body = {"base64": base64.b64encode(f.read_bytes()).decode()} if f.suffix == ".mp4" else {"text": f.read_text(encoding="utf-8")}
        files.append({"name": f.name, "type": TYPES[f.suffix], **body})
    return {"recording_id": folder.name, "files": files}


def main(argv: list[str]) -> None:
    if "--wrap" not in argv:
        from umi_gripper_lab.simulation import recording

        assert recording.RECORDING_ID == RECORDING_ID
        recording.build(FOLDER)
    out = ROOT / "web" / "sample_recording.js"
    out.write_text("window.UMI_SAMPLE_RECORDING = " + json.dumps(wrap(), ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8", newline="\n")
    print(f"Wrote {out.relative_to(ROOT).as_posix()} ({out.stat().st_size / 1e6:.2f} MB) from {FOLDER.relative_to(ROOT).as_posix()}")


if __name__ == "__main__":
    main(sys.argv[1:])
