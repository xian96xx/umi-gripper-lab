"""The simulated field: who collected what, with which device, and what was really wrong.

Everything here is scenario truth. ``latent_cause`` is written next to the result so the
attribution can be compared with what was injected; it is never passed to the engine.
Names, suppliers and prices are fictional.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from .episode import DeviceState

HEALTHY = DeviceState(pod_tx_mm=0.2, pod_tilt_deg=0.05, clock_lag_ms=4.2)
KNOCKED = DeviceState(pod_tx_mm=5.0, pod_tilt_deg=-2.0, clock_lag_ms=5.0)
CLOCK_DRIFT = DeviceState(pod_tx_mm=-0.2, pod_tilt_deg=0.06, clock_lag_ms=68.0)
CLOCK_DRIFT_FROZEN = DeviceState(pod_tx_mm=-0.2, pod_tilt_deg=0.06, clock_lag_ms=68.0, encoder_frozen=True)

TASKS = {
    "cup_pick_place": {"name_zh": "水杯放进托盘", "level_zh": "宽松", "clearance_mm": 24.0},
    "bottle_to_bin": {"name_zh": "水瓶放进收纳盒", "level_zh": "宽松", "clearance_mm": 25.0},
    "block_to_tray": {"name_zh": "物料块放进分格", "level_zh": "较严", "clearance_mm": 4.0},
    "peg_in_hole": {"name_zh": "圆销插孔", "level_zh": "精密", "clearance_mm": 3.0},
    "peg_tight": {"name_zh": "圆销插孔（紧配合）", "level_zh": "精密", "clearance_mm": 0.5},
}
SUPPLIERS = {"SUP-A": {"name_zh": "虚构供应商 A"}, "SUP-B": {"name_zh": "虚构供应商 B"}}
OPERATORS = {
    "OP-A1": {"name_zh": "陈工", "supplier_id": "SUP-A", "level_zh": "熟手"},
    "OP-A2": {"name_zh": "林工", "supplier_id": "SUP-A", "level_zh": "熟手"},
    "OP-B1": {"name_zh": "周工", "supplier_id": "SUP-B", "level_zh": "熟手"},
    "OP-B2": {"name_zh": "李工", "supplier_id": "SUP-B", "level_zh": "新手"},
    "OP-B3": {"name_zh": "吴工", "supplier_id": "SUP-B", "level_zh": "新手"},
}
SCENES = {
    "SC-EAST": {"name_zh": "A 点标准工位", "light_scale": 1.0},
    "SC-SOUTH": {"name_zh": "B 点标准工位", "light_scale": 1.0},
    "SC-CORNER": {"name_zh": "仓库角落", "light_scale": 0.12},
}


@dataclass(frozen=True)
class Take:
    sample_id: str
    task_id: str
    device_id: str
    operator_id: str
    scene_id: str
    behavior: str = "standard"
    style: str = ""                     # "", shaky, occluded
    processing_version: str = "proc-1.1.0"
    intent: str = "standard"            # standard, failure_case, exploration, recovery
    latent_cause: str = "none"
    device_state: DeviceState | None = None


@dataclass(frozen=True)
class Batch:
    batch_id: str
    name_zh: str
    summary_zh: str
    seed: int
    devices: dict[str, dict]
    takes: tuple[Take, ...]
    # Trial runs after a repair: target id -> level -> what the field looks like then
    repairs: dict[str, dict] = field(default_factory=dict)


def _batch_a() -> Batch:
    e, s = "SC-EAST", "SC-SOUTH"
    T = Take
    takes = (
        T("S-01", "cup_pick_place", "UMI-F3-01", "OP-A1", e), T("S-02", "bottle_to_bin", "UMI-F3-01", "OP-A1", e),
        T("S-03", "block_to_tray", "UMI-F3-01", "OP-A1", e), T("S-04", "peg_in_hole", "UMI-F3-01", "OP-A1", e),
        T("S-05", "cup_pick_place", "UMI-F3-01", "OP-A2", e), T("S-06", "bottle_to_bin", "UMI-F3-01", "OP-A2", e),
        T("S-07", "block_to_tray", "UMI-F3-01", "OP-A2", e), T("S-08", "peg_in_hole", "UMI-F3-01", "OP-A2", e),
        T("S-09", "cup_pick_place", "UMI-F3-02", "OP-B1", s), T("S-10", "bottle_to_bin", "UMI-F3-02", "OP-B1", s),
        T("S-11", "block_to_tray", "UMI-F3-02", "OP-B1", s), T("S-12", "peg_in_hole", "UMI-F3-02", "OP-B1", s),
        T("S-13", "cup_pick_place", "UMI-F3-02", "OP-B2", s), T("S-14", "bottle_to_bin", "UMI-F3-02", "OP-B2", s),
        T("S-15", "block_to_tray", "UMI-F3-02", "OP-B1", s),
        T("S-16", "cup_pick_place", "UMI-F3-03", "OP-A1", e, latent_cause="device_calibration"),
        T("S-17", "bottle_to_bin", "UMI-F3-03", "OP-A2", e, latent_cause="device_calibration"),
        T("S-18", "block_to_tray", "UMI-F3-03", "OP-A1", e, latent_cause="device_calibration"),
        T("S-19", "peg_in_hole", "UMI-F3-03", "OP-A1", e, latent_cause="device_calibration"),
        T("S-20", "peg_in_hole", "UMI-F3-03", "OP-A2", e, latent_cause="device_calibration"),
        T("S-21", "cup_pick_place", "UMI-F3-02", "OP-B2", s, behavior="early_release", latent_cause="operator"),
        T("S-22", "bottle_to_bin", "UMI-F3-02", "OP-B2", s, behavior="early_release", latent_cause="operator"),
        T("S-23", "block_to_tray", "UMI-F3-02", "OP-B2", s, style="shaky", latent_cause="operator"),
        T("S-24", "peg_in_hole", "UMI-F3-02", "OP-B2", s, style="occluded", latent_cause="operator"),
        T("S-25", "bottle_to_bin", "UMI-F3-04", "OP-B1", s, latent_cause="firmware_sync"),
        T("S-26", "block_to_tray", "UMI-F3-04", "OP-B1", s, latent_cause="firmware_sync"),
        T("S-27", "peg_in_hole", "UMI-F3-04", "OP-B1", s, latent_cause="firmware_sync"),
        T("S-28", "cup_pick_place", "UMI-F3-04", "OP-B1", s, latent_cause="encoder", device_state=CLOCK_DRIFT_FROZEN),
        T("S-29", "bottle_to_bin", "UMI-F3-04", "OP-B1", s, latent_cause="encoder", device_state=CLOCK_DRIFT_FROZEN),
        T("S-30", "block_to_tray", "UMI-F3-04", "OP-B1", s, latent_cause="encoder", device_state=CLOCK_DRIFT_FROZEN),
    )
    devices = {
        "UMI-F3-01": {"supplier_id": "SUP-A", "state": HEALTHY, "firmware": "fw-2.3.1", "calib_id": "CAL-1201-01"},
        "UMI-F3-02": {"supplier_id": "SUP-B", "state": DeviceState(pod_tx_mm=-0.3, pod_tilt_deg=-0.04, clock_lag_ms=6.1), "firmware": "fw-2.3.1", "calib_id": "CAL-1201-02"},
        "UMI-F3-03": {"supplier_id": "SUP-A", "state": KNOCKED, "firmware": "fw-2.3.1", "calib_id": "CAL-1201-03"},
        "UMI-F3-04": {"supplier_id": "SUP-B", "state": CLOCK_DRIFT, "firmware": "fw-2.2.0", "calib_id": "CAL-1201-04"},
    }
    repairs = {
        "UMI-F3-03": {"none": KNOCKED, "partial": DeviceState(pod_tx_mm=1.5, pod_tilt_deg=-0.6, clock_lag_ms=5.0), "full": DeviceState(pod_tx_mm=0.1, pod_tilt_deg=0.04, clock_lag_ms=5.0)},
        "UMI-F3-04": {"none": CLOCK_DRIFT_FROZEN, "partial": DeviceState(pod_tx_mm=-0.2, pod_tilt_deg=0.06, clock_lag_ms=31.0), "full": DeviceState(pod_tx_mm=-0.2, pod_tilt_deg=0.06, clock_lag_ms=3.6)},
        "OP-B2": {"none": ("early_release", "shaky", "occluded"), "partial": ("", "shaky", ""), "full": ("", "", "")},
    }
    return Batch("PILOT-202612-02", "设备与人员试采批", "4 台设备、4 名采集员、4 个任务。混入一台撞歪的设备、一台时钟和编码器都有问题的设备，以及一名失误较多的新手。", 202612, devices, takes, repairs)


def _batch_b() -> Batch:
    e, s, c = "SC-EAST", "SC-SOUTH", "SC-CORNER"
    bug = "proc-1.2.0"
    rows = [
        ("cup_pick_place", "UMI-F3-01", "OP-A1", e), ("bottle_to_bin", "UMI-F3-01", "OP-A2", e), ("block_to_tray", "UMI-F3-01", "OP-B1", e),
        ("peg_in_hole", "UMI-F3-01", "OP-A1", e), ("cup_pick_place", "UMI-F3-02", "OP-B1", s), ("bottle_to_bin", "UMI-F3-02", "OP-A1", s),
        ("block_to_tray", "UMI-F3-02", "OP-A2", s), ("peg_in_hole", "UMI-F3-02", "OP-B1", s), ("cup_pick_place", "UMI-F3-03", "OP-A2", e),
        ("bottle_to_bin", "UMI-F3-03", "OP-B1", e), ("peg_in_hole", "UMI-F3-03", "OP-A1", e), ("peg_in_hole", "UMI-F3-03", "OP-A2", s),
    ]
    takes = [Take("", *r) for r in rows]
    takes += [Take("", "peg_tight", d, o, sc, latent_cause="task_design") for d, o, sc in (
        ("UMI-F3-01", "OP-A1", e), ("UMI-F3-02", "OP-A2", s), ("UMI-F3-03", "OP-B1", e),
        ("UMI-F3-01", "OP-B1", s), ("UMI-F3-02", "OP-A1", e), ("UMI-F3-03", "OP-A2", s))]
    takes += [Take("", t, d, o, c, latent_cause="scene_environment") for t, d, o in (
        ("cup_pick_place", "UMI-F3-01", "OP-A1"), ("bottle_to_bin", "UMI-F3-02", "OP-B1"), ("block_to_tray", "UMI-F3-03", "OP-A2"),
        ("cup_pick_place", "UMI-F3-02", "OP-A2"), ("bottle_to_bin", "UMI-F3-01", "OP-B1"))]
    takes += [Take("", t, d, o, sc, processing_version=bug, latent_cause="data_processing") for t, d, o, sc in (
        ("cup_pick_place", "UMI-F3-01", "OP-A1", e), ("bottle_to_bin", "UMI-F3-02", "OP-B1", s), ("block_to_tray", "UMI-F3-03", "OP-A2", e),
        ("peg_in_hole", "UMI-F3-01", "OP-A2", e), ("cup_pick_place", "UMI-F3-02", "OP-A1", s))]
    takes += [Take("", t, "UMI-F3-02", "OP-B3", s, behavior="early_release", latent_cause="insufficient_evidence") for t in ("cup_pick_place", "bottle_to_bin")]
    takes += [
        Take("", "cup_pick_place", "UMI-F3-01", "OP-A1", e, behavior="miss_retry"), Take("", "peg_in_hole", "UMI-F3-03", "OP-A2", e, behavior="miss_retry"),
        Take("", "bottle_to_bin", "UMI-F3-02", "OP-B1", s, behavior="drop_regrasp"), Take("", "block_to_tray", "UMI-F3-01", "OP-A2", e, behavior="drop_regrasp"),
        Take("", "cup_pick_place", "UMI-F3-03", "OP-B1", s, behavior="correction"), Take("", "block_to_tray", "UMI-F3-02", "OP-A1", s, behavior="correction"),
        Take("", "cup_pick_place", "UMI-F3-01", "OP-B1", e, behavior="explore", intent="exploration"),
        Take("", "block_to_tray", "UMI-F3-02", "OP-A2", s, behavior="early_release", intent="failure_case"),
    ]
    takes = tuple(Take(**{**t.__dict__, "sample_id": f"M-{i + 1:02d}"}) for i, t in enumerate(takes))
    devices = {
        "UMI-F3-01": {"supplier_id": "SUP-A", "state": HEALTHY, "firmware": "fw-2.3.1", "calib_id": "CAL-1201-01"},
        "UMI-F3-02": {"supplier_id": "SUP-B", "state": DeviceState(pod_tx_mm=-0.3, pod_tilt_deg=-0.04, clock_lag_ms=6.1), "firmware": "fw-2.3.1", "calib_id": "CAL-1201-02"},
        # Same serial number as the knocked device in the first batch, now repaired and re-calibrated.
        "UMI-F3-03": {"supplier_id": "SUP-A", "state": DeviceState(pod_tx_mm=0.1, pod_tilt_deg=0.04, clock_lag_ms=5.0), "firmware": "fw-2.3.1", "calib_id": "CAL-1220-03"},
    }
    repairs = {
        "peg_tight": {"none": "peg_tight", "partial": "peg_tight_r2", "full": "peg_tight_r3"},
        "SC-CORNER": {"none": 0.12, "partial": 0.22, "full": 1.0},
        "proc-1.2.0": {"none": "proc-1.2.0", "partial": "proc-1.2.1", "full": "proc-1.2.2"},
    }
    return Batch("PILOT-202612-03", "任务、场景与行为扩展批", "3 台设备（含已修好的 UMI-F3-03）、4 名采集员。混入间隙过小的任务、过暗的场景、会丢帧的处理版本，以及失手重试、中途纠正等行为。", 202613, devices, takes, repairs)


BATCHES = (_batch_a(), _batch_b())
