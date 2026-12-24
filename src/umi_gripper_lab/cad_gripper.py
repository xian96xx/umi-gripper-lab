from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from pathlib import Path

import mujoco
import numpy as np
import trimesh
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_SCULTA_EXE = Path(r"E:\simready-audit\tools\sculta\sculta.exe")


@dataclass(frozen=True)
class GripperGeometry:
    """Shared SI-meter coordinate constants for the handheld UMI gripper."""

    tcp_local: tuple[float, float, float] = (0.0, 0.0, -0.074)
    tracker_local: tuple[float, float, float] = (0.0, 0.044, 0.088)
    cam_local: tuple[float, float, float] = (0.0, 0.048, -0.014)
    cam_lookat_local: tuple[float, float, float] = (0.0, 0.0, -0.098)
    cam_fovy_deg: float = 82.0
    finger_half_open_min: float = 0.002
    finger_half_open_max: float = 0.048
    pad_half_thickness: float = 0.006

    @property
    def lever_arm_m(self) -> float:
        return float(np.linalg.norm(np.array(self.tracker_local) - np.array(self.tcp_local)))


GRIPPER_GEOM = GripperGeometry()

# Part specifications built with Rust Sculta CAD (all SI meters, watertight)
PART_SPECS: dict[str, dict[str, object]] = {
    "part_rail_body": {
        "label": "Parallel Rail Body",
        "role": "Linear guide housing (124 x 38 x 28 mm)",
        "rgba": (0.46, 0.51, 0.58, 1.0),
        "script": """
units("m")
main_block = box(0.124, 0.038, 0.024) | move(0.0, 0.0, 0.000)
top_spine = box(0.076, 0.028, 0.012) | move(0.0, -0.004, 0.018)
rail_lip_f = box(0.120, 0.006, 0.008) | move(0.0, 0.016, -0.012)
rail_lip_b = box(0.120, 0.006, 0.008) | move(0.0, -0.016, -0.012)
body = main_block
  | add(top_spine)
  | add(rail_lip_f)
  | add(rail_lip_b)
  | mat("rail_body", color=(0.46, 0.51, 0.58), metallic=0.65, roughness=0.38)
""",
    },
    "part_handle": {
        "label": "Ergonomic Handle",
        "role": "Handheld grip & trigger spine (Z: +24..+138 mm)",
        "rgba": (0.20, 0.23, 0.28, 1.0),
        "script": """
units("m")
base_neck = box(0.034, 0.034, 0.022) | move(0.0, -0.006, 0.030)
grip_core = cyl(0.017, 0.104) | move(0.0, -0.006, 0.086)
trigger_guard = box(0.020, 0.022, 0.044) | move(0.0, 0.016, 0.076)
pommel = cyl(0.020, 0.014) | move(0.0, -0.006, 0.136)
handle = base_neck
  | add(grip_core)
  | add(trigger_guard)
  | add(pommel)
  | mat("handle", color=(0.20, 0.23, 0.28), roughness=0.62)
""",
    },
    "part_finger_left": {
        "label": "Left Finger Arm",
        "role": "Parallel jaw arm (slides along -X)",
        "rgba": (0.72, 0.76, 0.82, 1.0),
        "script": """
units("m")
carriage = box(0.020, 0.026, 0.018) | move(-0.010, 0.0, -0.018)
arm_upper = box(0.012, 0.022, 0.042) | move(-0.012, 0.0, -0.040)
arm_tip = box(0.010, 0.024, 0.046) | move(-0.011, 0.0, -0.073)
finger = carriage
  | add(arm_upper)
  | add(arm_tip)
  | mat("finger_left", color=(0.72, 0.76, 0.82), metallic=0.7, roughness=0.30)
""",
    },
    "part_finger_right": {
        "label": "Right Finger Arm",
        "role": "Parallel jaw arm (slides along +X)",
        "rgba": (0.72, 0.76, 0.82, 1.0),
        "script": """
units("m")
carriage = box(0.020, 0.026, 0.018) | move(0.010, 0.0, -0.018)
arm_upper = box(0.012, 0.022, 0.042) | move(0.012, 0.0, -0.040)
arm_tip = box(0.010, 0.024, 0.046) | move(0.011, 0.0, -0.073)
finger = carriage
  | add(arm_upper)
  | add(arm_tip)
  | mat("finger_right", color=(0.72, 0.76, 0.82), metallic=0.7, roughness=0.30)
""",
    },
    "part_pad_left": {
        "label": "Left Grip Pad",
        "role": "High-friction fingertip pad (inner face x=0)",
        "rgba": (0.95, 0.45, 0.14, 1.0),
        "script": """
units("m")
pad = box(0.006, 0.026, 0.046) | move(-0.003, 0.0, -0.073)
  | mat("pad_left", color=(0.95, 0.45, 0.14), roughness=0.82)
""",
    },
    "part_pad_right": {
        "label": "Right Grip Pad",
        "role": "High-friction fingertip pad (inner face x=0)",
        "rgba": (0.95, 0.45, 0.14, 1.0),
        "script": """
units("m")
pad = box(0.006, 0.026, 0.046) | move(0.003, 0.0, -0.073)
  | mat("pad_right", color=(0.95, 0.45, 0.14), roughness=0.82)
""",
    },
    "part_cam_mount": {
        "label": "Wrist Camera Module",
        "role": "Wide-angle wrist cam housing (+Y, Z=+12 mm)",
        "rgba": (0.16, 0.20, 0.26, 1.0),
        "script": """
units("m")
stalk = box(0.028, 0.024, 0.016) | move(0.0, 0.027, 0.008)
cam_box = box(0.036, 0.020, 0.022) | move(0.0, 0.042, 0.012)
hood = cyl(0.011, 0.014) | move(0.0, 0.044, -0.002)
cam = stalk
  | add(cam_box)
  | add(hood)
  | mat("cam_mount", color=(0.16, 0.20, 0.26), roughness=0.45)
""",
    },
    "part_tracker_mount": {
        "label": "6DoF Tracker Mount",
        "role": "Tracker puck & arm (lever arm 168 mm to TCP)",
        "rgba": (0.14, 0.42, 0.92, 1.0),
        "script": """
units("m")
collar = box(0.038, 0.036, 0.016) | move(0.0, -0.006, 0.088)
arm = box(0.022, 0.050, 0.012) | move(0.0, 0.019, 0.088)
puck = cyl(0.022, 0.018) | move(0.0, 0.044, 0.088)
cap = cyl(0.012, 0.008) | move(0.0, 0.044, 0.100)
tracker = collar
  | add(arm)
  | add(puck)
  | add(cap)
  | mat("tracker_mount", color=(0.14, 0.42, 0.92), roughness=0.35)
""",
    },
}


def load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for cand in (
        r"C:\Windows\Fonts\msyhbd.ttc",
        r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\arialbd.ttf",
        r"C:\Windows\Fonts\consola.ttf",
    ):
        if Path(cand).exists():
            try:
                return ImageFont.truetype(cand, size=size)
            except Exception:
                pass
    return ImageFont.load_default()


def camera_pos_xyaxes(eye: np.ndarray, target: np.ndarray, up: np.ndarray | None = None) -> str:
    if up is None:
        up = np.array([0.0, 0.0, 1.0], dtype=np.float64)
    fwd = target - eye
    fwd = fwd / max(float(np.linalg.norm(fwd)), 1e-9)
    right = np.cross(fwd, up)
    if float(np.linalg.norm(right)) < 1e-6:
        up = np.array([0.0, 1.0, 0.0], dtype=np.float64)
        right = np.cross(fwd, up)
    right = right / max(float(np.linalg.norm(right)), 1e-9)
    cam_up = np.cross(right, fwd)
    cam_up = cam_up / max(float(np.linalg.norm(cam_up)), 1e-9)
    return (
        f'pos="{eye[0]:.5f} {eye[1]:.5f} {eye[2]:.5f}" '
        f'xyaxes="{right[0]:.5f} {right[1]:.5f} {right[2]:.5f} '
        f'{cam_up[0]:.5f} {cam_up[1]:.5f} {cam_up[2]:.5f}"'
    )


def _xml_esc(p: str | Path) -> str:
    return str(Path(p).resolve()).replace("&", "&amp;").replace('"', "&quot;")


def generate_gripper_parts(
    out_dir: str | Path = ROOT / "assets" / "gripper_parts",
    sculta_exe: str | Path = DEFAULT_SCULTA_EXE,
) -> dict[str, dict]:
    """Generate all parametric UMI gripper parts via Rust Sculta CAD."""
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    exe = Path(sculta_exe)
    if not exe.exists():
        raise FileNotFoundError(f"Sculta binary not found: {exe}")

    meta: dict[str, dict] = {}
    for name, spec in PART_SPECS.items():
        script_p = out / f"{name}.sculta"
        obj_p = out / f"{name}.obj"
        script_p.write_text(str(spec["script"]).strip() + "\n", encoding="utf-8")
        proc = subprocess.run(
            [str(exe), "eval", "--strict", "--unit", "m", "--out", str(obj_p), str(script_p)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"Sculta failed for {name}: {proc.stdout}\n{proc.stderr}")
        m = trimesh.load(str(obj_p), force="mesh", process=True)
        meta[name] = {
            "label": str(spec["label"]),
            "role": str(spec["role"]),
            "obj_path": str(obj_p),
            "sculta_path": str(script_p),
            "rgba": list(spec["rgba"]),  # type: ignore[arg-type]
            "watertight": bool(m.is_watertight),
            "faces": int(len(m.faces)),
            "extents_mm": [round(float(x) * 1000.0, 1) for x in m.extents],
        }
        print(
            f"  [CAD] {name:20s} | wt={str(m.is_watertight):5s} | faces={len(m.faces):4d} | ext={meta[name]['extents_mm']} mm",
            flush=True,
        )

    manifest = {
        "lever_arm_mm": round(GRIPPER_GEOM.lever_arm_m * 1000.0, 1),
        "tcp_local_m": list(GRIPPER_GEOM.tcp_local),
        "tracker_local_m": list(GRIPPER_GEOM.tracker_local),
        "cam_local_m": list(GRIPPER_GEOM.cam_local),
        "parts": meta,
    }
    (out / "gripper_manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    return meta


def render_gripper_showcases(
    parts_dir: str | Path = ROOT / "assets" / "gripper_parts",
    out_media: str | Path = ROOT / "outputs" / "media",
) -> dict[str, str]:
    """Render 2x2 assembled view + exploded parts showcase in MuJoCo."""
    pdir = Path(parts_dir)
    mdir = Path(out_media)
    mdir.mkdir(parents=True, exist_ok=True)
    open_x = 0.028  # 56 mm opening

    def _build_xml(exploded: bool) -> str:
        offsets = {
            "part_rail_body": (0.0, 0.0, 0.0),
            "part_handle": (0.0, -0.022 if exploded else 0.0, 0.036 if exploded else 0.0),
            "part_tracker_mount": (0.0, 0.038 if exploded else 0.0, 0.068 if exploded else 0.0),
            "part_cam_mount": (0.0, 0.056 if exploded else 0.0, 0.008 if exploded else 0.0),
            "part_finger_left": (-open_x - (0.030 if exploded else 0.0), 0.0, -0.020 if exploded else 0.0),
            "part_finger_right": (open_x + (0.030 if exploded else 0.0), 0.0, -0.020 if exploded else 0.0),
            "part_pad_left": (-open_x - (0.008 if exploded else 0.0), 0.0, -0.054 if exploded else 0.0),
            "part_pad_right": (open_x + (0.008 if exploded else 0.0), 0.0, -0.054 if exploded else 0.0),
        }
        assets_xml = []
        geoms_xml = []
        for name, spec in PART_SPECS.items():
            ox, oy, oz = offsets[name]
            r, g, b, a = spec["rgba"]  # type: ignore[misc]
            assets_xml.append(f'    <mesh name="{name}" file="{_xml_esc(pdir / (name + ".obj"))}"/>')
            geoms_xml.append(
                f'      <geom type="mesh" mesh="{name}" pos="{ox:.4f} {oy:.4f} {oz:.4f}" '
                f'rgba="{r:.2f} {g:.2f} {b:.2f} {a:.2f}" contype="0" conaffinity="0"/>'
            )

        # Add visual lens glass + TCP/tracker indicator spheres & lever-arm line
        extra_xml = ""
        if not exploded:
            tx, ty, tz = GRIPPER_GEOM.tcp_local
            kx, ky, kz = GRIPPER_GEOM.tracker_local
            cx, cy, cz = GRIPPER_GEOM.cam_local
            extra_xml = f"""
      <geom name="lens_glass" type="sphere" pos="{cx:.4f} {cy-0.004:.4f} {cz+0.006:.4f}" size="0.006" rgba="0.10 0.78 0.85 0.9" contype="0" conaffinity="0"/>
      <geom name="tcp_dot" type="sphere" pos="{tx:.4f} {ty:.4f} {tz:.4f}" size="0.006" rgba="0.95 0.22 0.22 1" contype="0" conaffinity="0"/>
      <geom name="tracker_dot" type="sphere" pos="{kx:.4f} {ky:.4f} {kz+0.012:.4f}" size="0.006" rgba="0.10 0.92 0.45 1" contype="0" conaffinity="0"/>
      <geom name="lever_arm" type="capsule" fromto="{tx:.4f} {ty:.4f} {tz:.4f} {kx:.4f} {ky:.4f} {kz:.4f}" size="0.0018" rgba="0.98 0.82 0.16 0.95" contype="0" conaffinity="0"/>"""

        center = np.array([0.0, 0.01, 0.02])
        cam_pos = np.array(GRIPPER_GEOM.cam_local)
        cam_tgt = np.array(GRIPPER_GEOM.cam_lookat_local)
        cams = {
            "iso": camera_pos_xyaxes(np.array([0.30, 0.36, 0.19]), center),
            "front": camera_pos_xyaxes(np.array([0.0, 0.48, 0.02]), center),
            "side": camera_pos_xyaxes(np.array([0.48, 0.02, 0.02]), center),
            "wrist": camera_pos_xyaxes(cam_pos, cam_tgt, up=np.array([0.0, 1.0, 0.0])),
            "exp": camera_pos_xyaxes(np.array([0.36, 0.42, 0.20]), np.array([0.0, 0.01, 0.02])),
        }
        cam_xml = "\n".join(
            f'    <camera name="{k}" {v} fovy="{GRIPPER_GEOM.cam_fovy_deg if k=="wrist" else 42}"/>'
            for k, v in cams.items()
        )
        return f"""<mujoco model="gripper_showcase">
  <visual>
    <global offwidth="960" offheight="640"/>
    <headlight ambient="0.34 0.36 0.40" diffuse="0.40 0.41 0.44" specular="0.16 0.16 0.16"/>
  </visual>
  <asset>
    <texture name="sky" type="skybox" builtin="gradient" rgb1="0.88 0.91 0.96" rgb2="0.76 0.81 0.88" width="64" height="64"/>
    <texture name="grid" type="2d" builtin="checker" rgb1="0.86 0.89 0.93" rgb2="0.79 0.83 0.88" width="128" height="128"/>
    <material name="floor_mat" texture="grid" texrepeat="10 10" roughness="0.88"/>
{chr(10).join(assets_xml)}
  </asset>
  <worldbody>
    <light pos="0.7 0.8 1.4" dir="-0.5 -0.6 -1.0" diffuse="0.52 0.52 0.55"/>
    <light pos="-0.6 -0.4 0.9" dir="0.5 0.4 -0.7" diffuse="0.24 0.26 0.30"/>
    <geom type="plane" size="2 2 0.01" pos="0 0 -0.15" material="floor_mat" contype="0" conaffinity="0"/>
    <body name="gripper" pos="0 0 0">
{chr(10).join(geoms_xml)}
{extra_xml}
    </body>
{cam_xml}
  </worldbody>
</mujoco>
"""

    # 1. Assembled 2x2 sheet (1200x840)
    m_asm = mujoco.MjModel.from_xml_string(_build_xml(exploded=False))
    d_asm = mujoco.MjData(m_asm)
    mujoco.mj_forward(m_asm, d_asm)
    r_asm = mujoco.Renderer(m_asm, height=380, width=580)
    sheet = Image.new("RGB", (1200, 840), (246, 248, 251))
    draw = ImageDraw.Draw(sheet)
    draw.rectangle([(0, 0), (1200, 56)], fill=(17, 24, 39))
    draw.text((24, 15), "UMI Handheld Gripper · Assembled (Yellow Line = 168 mm Lever Arm: Tracker → TCP)", fill=(248, 250, 252), font=load_font(19))
    tiles = [
        (16, 68, "iso", "3D Isometric (Red=TCP, Green=Tracker, Blue=Puck)"),
        (604, 68, "front", "Front View (+Y Camera Side)"),
        (16, 456, "side", "Side View (Camera & Tracker Offset)"),
        (604, 456, "wrist", "Wrist Camera FOV Preview (82 deg)"),
    ]
    try:
        for x, y, cname, title in tiles:
            r_asm.update_scene(d_asm, camera=cname)
            arr = r_asm.render().copy()
            sheet.paste(Image.fromarray(arr), (x, y))
            draw.rectangle([(x, y), (x + 580, y + 28)], fill=(17, 24, 39))
            draw.text((x + 10, y + 6), title, fill=(242, 246, 252), font=load_font(13))
            draw.rectangle([(x, y), (x + 579, y + 379)], outline=(200, 208, 220), width=1)
    finally:
        r_asm.close()
    asm_path = mdir / "gripper_assembled.png"
    sheet.save(str(asm_path))

    # 2. Exploded showcase (1200x680)
    m_exp = mujoco.MjModel.from_xml_string(_build_xml(exploded=True))
    d_exp = mujoco.MjData(m_exp)
    mujoco.mj_forward(m_exp, d_exp)
    r_exp = mujoco.Renderer(m_exp, height=560, width=820)
    try:
        r_exp.update_scene(d_exp, camera="exp")
        exp_arr = r_exp.render().copy()
    finally:
        r_exp.close()

    exp_img = Image.new("RGB", (1200, 680), (246, 248, 251))
    de = ImageDraw.Draw(exp_img)
    de.rectangle([(0, 0), (1200, 62)], fill=(17, 24, 39))
    de.text((24, 17), "UMI Handheld Gripper · Exploded Parts (8 Meshes / 6 Part Groups via Rust Sculta CAD)", fill=(248, 250, 252), font=load_font(19))
    exp_img.paste(Image.fromarray(exp_arr), (20, 88))
    de.rectangle([(20, 88), (840, 648)], outline=(200, 208, 220), width=2)

    # Clean legend sidebar on right
    de.rounded_rectangle([(862, 88), (1180, 648)], radius=10, fill=(255, 255, 255), outline=(214, 221, 232), width=2)
    de.text((884, 108), "Part List (SI meters)", fill=(17, 24, 39), font=load_font(16))
    items = [
        ("6DoF Tracker Mount", "Cobalt blue puck, 168 mm from TCP", (36, 107, 235)),
        ("Ergonomic Handle", "Matte grip + trigger guard", (51, 59, 71)),
        ("Parallel Rail Body", "124 mm titanium guide housing", (117, 130, 148)),
        ("Wrist Camera Module", "82 deg FOV angled to TCP", (41, 51, 66)),
        ("Left / Right Fingers", "Symmetric parallel-slide arms", (184, 194, 209)),
        ("Fingertip Grip Pads", "Orange high-friction contact", (242, 115, 36)),
    ]
    yy = 152
    for title, desc, col in items:
        de.rounded_rectangle([(884, yy + 2), (904, yy + 22)], radius=4, fill=col)
        de.text((916, yy), title, fill=(17, 24, 39), font=load_font(14))
        de.text((916, yy + 22), desc, fill=(82, 96, 117), font=load_font(12))
        yy += 66

    de.rounded_rectangle([(884, 560), (1158, 626)], radius=8, fill=(254, 243, 199), outline=(252, 211, 77), width=1)
    de.text((898, 572), "Why lever arm matters:", fill=(146, 64, 14), font=load_font(13))
    de.text((898, 594), "2 deg tilt × 168 mm ≈ 5.9 mm swing", fill=(17, 24, 39), font=load_font(12))

    exp_path = mdir / "gripper_exploded.png"
    exp_img.save(str(exp_path))
    return {"assembled": str(asm_path), "exploded": str(exp_path)}


if __name__ == "__main__":
    generate_gripper_parts()
    res = render_gripper_showcases()
    print(f"Rendered showcases: {res}")
