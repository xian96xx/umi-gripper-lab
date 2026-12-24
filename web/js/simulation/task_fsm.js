/* Task state machine for the browser. Port of src/umi_gripper_lab/simulation/task_fsm.py;
 * tests/fixtures/fsm_cases.json replays the same inputs through both.
 *
 * approach -> contact -> grasp -> lift -> move -> release -> stabilize -> success
 * plus miss, slip, collision, drop, misplaced, retry, recovery */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).TaskFSM = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const PHASES = ["approach", "contact", "grasp", "lift", "move", "release", "stabilize", "success"];
  const DEFAULTS = { lift_mm: 12, move_mm: 25, drop_mm: 10, drop_in_target_mm: 30, slip_mm: 8, miss_gap_margin_mm: 4, rest_speed_mps: 0.02, stable_s: 0.3 };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const norm = (v) => Math.hypot(v[0], v[1], v[2]);

  class TaskFSM {
    constructor(params) {
      this.params = { ...DEFAULTS, ...(params || {}) };
      Object.assign(this, { phase: "approach", events: [], attempts: 0, misses: 0, drops: 0, slips: 0, collisions: 0, retries: 0, maxLiftMm: 0, done: false, recovered: false });
      this._armed = true; this._failOpen = false; this._graspObj = null; this._rel = null;
      this._lossZ = null; this._restSince = null; this._prev = null; this._prevCollision = false;
    }
    _emit(t, event, detail) { this.events.push({ t: Math.round(t * 1000) / 1000, event, ...(detail || {}) }); }
    _goto(t, phase) { this.phase = phase; this._emit(t, phase); }
    _fail(t, name, detail) { this._emit(t, name, detail); this._failOpen = true; }
    _begin(t) { if (this._failOpen) { this.retries += 1; this._failOpen = false; this._emit(t, "retry", { n: this.retries }); } }
    _regrasp(o, count) { this.attempts += count; this._graspObj = o.obj.slice(); this._rel = null; this._goto(o.t, "grasp"); }

    step(o) {
      const p = this.params, pr = this._prev;
      const speed = pr && o.t > pr.t ? norm(sub(o.obj, pr.obj)) / (o.t - pr.t) : 0;
      const closedEmpty = o.gapMm < o.widthMm - p.miss_gap_margin_mm && !o.touching;
      if (o.collision && !this._prevCollision) { this.collisions += 1; this._emit(o.t, "collision"); }
      this._prevCollision = !!o.collision;

      if (this.phase === "approach" || this.phase === "contact") {
        if (o.gapMm > o.widthMm + p.miss_gap_margin_mm) this._armed = true;
        if (o.holding) {
          if (this.phase === "approach") { this._begin(o.t); this._goto(o.t, "contact"); }
          this._armed = false;
          this._regrasp(o, 1);
        } else if (this.phase === "approach" && o.touching && this._armed) {
          this._begin(o.t); this._goto(o.t, "contact");
        } else if (closedEmpty && this._armed) {
          if (this.phase === "approach") this._begin(o.t);
          this.attempts += 1; this.misses += 1; this._armed = false;
          this._fail(o.t, "miss"); this.phase = "approach";
        } else if (this.phase === "contact" && !o.touching) this.phase = "approach";
      } else if (this.phase === "grasp" || this.phase === "lift" || this.phase === "move") {
        const g = this._graspObj, liftMm = (o.obj[2] - g[2]) * 1000;
        if (!o.holding) {
          if (this.phase === "grasp" && o.supported) this.phase = "approach";
          else { this._lossZ = o.obj[2]; this._restSince = null; this._goto(o.t, "release"); }
        } else {
          this.maxLiftMm = Math.max(this.maxLiftMm, liftMm);
          if (this.phase === "grasp" && liftMm > p.lift_mm) { this._rel = sub(o.obj, o.tcp); this._goto(o.t, "lift"); }
          else if (this.phase === "lift" && Math.hypot(o.obj[0] - g[0], o.obj[1] - g[1]) * 1000 > p.move_mm) this._goto(o.t, "move");
          if (this._rel) {
            const rel = sub(o.obj, o.tcp), shift = norm(sub(rel, this._rel)) * 1000;
            if (shift > p.slip_mm) { this.slips += 1; this._rel = rel; this._emit(o.t, "slip", { shift_mm: Math.round(shift * 10) / 10 }); }
          }
        }
      } else if (this.phase === "release") {
        if (o.holding) this.phase = "move";
        else if (o.supported) {
          const fall = (this._lossZ - o.obj[2]) * 1000, limit = o.inTarget ? p.drop_in_target_mm : p.drop_mm;
          if (fall > limit) { this.drops += 1; this._fail(o.t, "drop", { fall_mm: Math.round(fall * 10) / 10 }); }
          this._restSince = null; this._goto(o.t, "stabilize");
        }
      } else if (this.phase === "stabilize") {
        if (o.holding) { this._begin(o.t); this._regrasp(o, 1); }
        else {
          if (speed < p.rest_speed_mps && o.supported) { if (this._restSince == null) this._restSince = o.t; }
          else this._restSince = null;
          if (this._restSince != null && o.t - this._restSince >= p.stable_s - 1e-9) {
            if (o.inTarget) {
              this.done = true; this.recovered = this.retries > 0;
              if (this.recovered) this._emit(o.t, "recovery", { retries: this.retries });
              this._goto(o.t, "success");
            } else {
              if (!this._failOpen) this._fail(o.t, "misplaced");
              this.phase = "approach"; this._armed = false;
            }
          }
        }
      } else if (this.phase === "success") {
        if (o.holding) { this.done = false; this._regrasp(o, 1); }
      }
      this._prev = o;
      return this.phase;
    }
    summary() {
      return { phase: this.phase, done: this.done, recovered: this.recovered, attempts: this.attempts, misses: this.misses, drops: this.drops,
        slips: this.slips, collisions: this.collisions, retries: this.retries, max_lift_mm: Math.round(this.maxLiftMm * 10) / 10 };
    }
  }
  TaskFSM.PHASES = PHASES; TaskFSM.DEFAULTS = DEFAULTS;
  TaskFSM.PHASE_ZH = { approach: "接近", contact: "接触", grasp: "夹住", lift: "抬起", move: "搬运", release: "松开", stabilize: "放稳", success: "完成" };
  TaskFSM.EVENT_ZH = { ...TaskFSM.PHASE_ZH, miss: "夹空", slip: "打滑", collision: "碰撞", drop: "掉落", misplaced: "放错位置", retry: "重试", recovery: "恢复成功" };
  TaskFSM.FAULTS = ["miss", "slip", "collision", "drop", "misplaced"];
  return TaskFSM;
});
