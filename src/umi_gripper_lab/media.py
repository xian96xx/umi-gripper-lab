"""Cross-platform helpers for the few things that touch fonts and video codecs."""
from __future__ import annotations

import os
import warnings
from functools import lru_cache
from pathlib import Path

import imageio.v3 as iio
import numpy as np
from PIL import ImageFont

FONT_ENV = "UMI_LAB_FONT"

# CJK-capable fonts first: figure captions are Chinese.
_WIN_FONTS = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
FONT_CANDIDATES: tuple[Path, ...] = (
    _WIN_FONTS / "msyhbd.ttc",
    _WIN_FONTS / "msyh.ttc",
    _WIN_FONTS / "simhei.ttf",
    Path("/System/Library/Fonts/PingFang.ttc"),
    Path("/System/Library/Fonts/Hiragino Sans GB.ttc"),
    Path("/System/Library/Fonts/STHeiti Medium.ttc"),
    Path("/Library/Fonts/Arial Unicode.ttf"),
    Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"),
    Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"),
    Path("/usr/share/fonts/google-noto-cjk/NotoSansCJK-Regular.ttc"),
    Path("/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc"),
    Path("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc"),
    Path("/usr/share/fonts/truetype/wqy/wqy-microhei.ttc"),
)


@lru_cache(maxsize=1)
def _font_file() -> str | None:
    env = os.environ.get(FONT_ENV)
    for cand in ((Path(env),) if env else ()) + FONT_CANDIDATES:
        try:
            if cand.is_file():
                ImageFont.truetype(str(cand), size=12)
                return str(cand)
        except OSError:
            continue
    warnings.warn(
        f"No CJK font found; Chinese captions in exported figures will not render. Set {FONT_ENV} to a font file.",
        stacklevel=3,
    )
    return None


@lru_cache(maxsize=64)
def load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    path = _font_file()
    return ImageFont.truetype(path, size=size) if path else ImageFont.load_default()


def write_mp4(path: str | Path, frames: list[np.ndarray] | np.ndarray, fps: int) -> Path:
    """Write H.264 MP4 through PyAV (wheels exist for Windows, macOS and Linux)."""
    out = Path(path)
    out.parent.mkdir(parents=True, exist_ok=True)
    arr = np.asarray(frames, dtype=np.uint8)
    iio.imwrite(str(out), arr, plugin="pyav", fps=fps, codec="libx264")
    return out
