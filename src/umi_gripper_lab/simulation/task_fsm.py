"""Pick-and-place task state machine, independent of where the signals come from.

The same logic exists in ``web/js/simulation/task_fsm.js``. Python feeds it MuJoCo
contacts (Physics Validation), the browser feeds it geometric approximations
(Kinematic Preview). ``tests/fixtures/fsm_cases.json`` keeps both in step.

Phases   approach -> contact -> grasp -> lift -> move -> release -> stabilize -> success
Events   miss, slip, collision, drop, retry, recovery, misplaced (plus one event per phase)
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

PHASES = ("approach", "contact", "grasp", "lift", "move", "release", "stabilize", "success")
FAULT_EVENTS = ("miss", "slip", "collision", "drop", "misplaced")

DEFAULT_PARAMS: dict[str, float] = {
    "lift_mm": 12.0,             # object raised this much above the grasp height -> lift
    "move_mm": 25.0,             # horizontal travel while held -> move
    "drop_mm": 10.0,             # free fall outside the target that counts as a drop
    "drop_in_target_mm": 30.0,   # free fall inside the target that counts as a drop
    "slip_mm": 8.0,              # object shift relative to the TCP while held -> slip
    "miss_gap_margin_mm": 4.0,   # jaws closed this much below the object width without contact -> miss
    "rest_speed_mps": 0.02,
    "stable_s": 0.30,            # must stay at rest inside the target this long
}


@dataclass
class Obs:
    """One tick of signals for one hand / object pair (metres unless the name says mm)."""

    t: float
    gap_mm: float
    width_mm: float
    tcp: tuple[float, float, float]
    obj: tuple[float, float, float]
    touching: bool
    holding: bool
    supported: bool
    in_target: bool
    collision: bool = False


@dataclass
class TaskFSM:
    params: dict[str, float] = field(default_factory=lambda: dict(DEFAULT_PARAMS))
    phase: str = "approach"
    events: list[dict] = field(default_factory=list)
    attempts: int = 0
    misses: int = 0
    drops: int = 0
    slips: int = 0
    collisions: int = 0
    retries: int = 0
    max_lift_mm: float = 0.0
    done: bool = False
    recovered: bool = False

    _armed: bool = True            # jaws are open wide enough for a new closing attempt
    _fail_open: bool = False       # a miss/drop/misplacement is waiting for a retry
    _grasp_obj: tuple | None = None
    _rel: tuple | None = None
    _loss_z: float | None = None
    _rest_since: float | None = None
    _prev: Obs | None = None
    _prev_collision: bool = False

    # ------------------------------------------------------------------ helpers
    def _emit(self, t: float, name: str, **detail) -> None:
        self.events.append({"t": round(float(t), 3), "event": name, **detail})

    def _goto(self, t: float, phase: str) -> None:
        self.phase = phase
        self._emit(t, phase)

    def _fail(self, t: float, name: str, **detail) -> None:
        self._emit(t, name, **detail)
        self._fail_open = True

    def _begin_attempt(self, t: float) -> None:
        if self._fail_open:
            self.retries += 1
            self._fail_open = False
            self._emit(t, "retry", n=self.retries)

    # ------------------------------------------------------------------ step
    def step(self, o: Obs) -> str:
        p = self.params
        speed = 0.0
        if self._prev is not None and o.t > self._prev.t:
            speed = math.dist(o.obj, self._prev.obj) / (o.t - self._prev.t)
        closed_empty = o.gap_mm < o.width_mm - p["miss_gap_margin_mm"] and not o.touching

        if o.collision and not self._prev_collision:
            self.collisions += 1
            self._emit(o.t, "collision")
        self._prev_collision = o.collision

        if self.phase in ("approach", "contact"):
            if o.gap_mm > o.width_mm + p["miss_gap_margin_mm"]:
                self._armed = True
            if o.holding:
                if self.phase == "approach":
                    self._begin_attempt(o.t)
                    self._goto(o.t, "contact")
                self.attempts += 1
                self._armed = False
                self._grasp_obj = o.obj
                self._rel = None
                self._goto(o.t, "grasp")
            elif self.phase == "approach" and o.touching and self._armed:
                self._begin_attempt(o.t)
                self._goto(o.t, "contact")
            elif closed_empty and self._armed:
                if self.phase == "approach":
                    self._begin_attempt(o.t)
                self.attempts += 1
                self.misses += 1
                self._armed = False
                self._fail(o.t, "miss")
                self.phase = "approach"
            elif self.phase == "contact" and not o.touching:
                self.phase = "approach"

        elif self.phase in ("grasp", "lift", "move"):
            gx, gy, gz = self._grasp_obj
            lift_mm = (o.obj[2] - gz) * 1000.0
            if not o.holding:
                if self.phase == "grasp" and o.supported:
                    self.phase = "approach"          # let go on the spot, nothing moved
                else:
                    self._loss_z = o.obj[2]
                    self._rest_since = None
                    self._goto(o.t, "release")
            else:
                self.max_lift_mm = max(self.max_lift_mm, lift_mm)
                if self.phase == "grasp" and lift_mm > p["lift_mm"]:
                    self._rel = tuple(a - b for a, b in zip(o.obj, o.tcp))
                    self._goto(o.t, "lift")
                elif self.phase == "lift" and math.hypot(o.obj[0] - gx, o.obj[1] - gy) * 1000.0 > p["move_mm"]:
                    self._goto(o.t, "move")
                if self._rel is not None:
                    rel = tuple(a - b for a, b in zip(o.obj, o.tcp))
                    shift_mm = math.dist(rel, self._rel) * 1000.0
                    if shift_mm > p["slip_mm"]:
                        self.slips += 1
                        self._rel = rel
                        self._emit(o.t, "slip", shift_mm=round(shift_mm, 1))

        elif self.phase == "release":
            if o.holding:                             # caught again before landing
                self.phase = "move"
            elif o.supported:
                fall_mm = (self._loss_z - o.obj[2]) * 1000.0
                limit = p["drop_in_target_mm"] if o.in_target else p["drop_mm"]
                if fall_mm > limit:
                    self.drops += 1
                    self._fail(o.t, "drop", fall_mm=round(fall_mm, 1))
                self._rest_since = None
                self._goto(o.t, "stabilize")

        elif self.phase == "stabilize":
            if o.holding:
                self._begin_attempt(o.t)
                self.attempts += 1
                self._grasp_obj, self._rel = o.obj, None
                self._goto(o.t, "grasp")
            else:
                if speed < p["rest_speed_mps"] and o.supported:
                    self._rest_since = o.t if self._rest_since is None else self._rest_since
                else:
                    self._rest_since = None
                if self._rest_since is not None and o.t - self._rest_since >= p["stable_s"] - 1e-9:
                    if o.in_target:
                        self.done = True
                        self.recovered = self.retries > 0
                        if self.recovered:
                            self._emit(o.t, "recovery", retries=self.retries)
                        self._goto(o.t, "success")
                    else:
                        if not self._fail_open:
                            self._fail(o.t, "misplaced")
                        self.phase = "approach"
                        self._armed = False

        elif self.phase == "success":
            if o.holding:                             # picked up again: the task is open again
                self.done = False
                self.attempts += 1
                self._grasp_obj, self._rel = o.obj, None
                self._goto(o.t, "grasp")

        self._prev = o
        return self.phase

    def summary(self) -> dict:
        return {
            "phase": self.phase,
            "done": self.done,
            "recovered": self.recovered,
            "attempts": self.attempts,
            "misses": self.misses,
            "drops": self.drops,
            "slips": self.slips,
            "collisions": self.collisions,
            "retries": self.retries,
            "max_lift_mm": round(float(self.max_lift_mm), 1),
        }
