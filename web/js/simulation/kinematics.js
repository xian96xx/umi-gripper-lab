/* Kinematic Preview world: geometry and simple rules, no forces, no contact solver.
 *
 * What it does model: jaw gap against object width, self-centring, stall on contact, weak grip
 * sliding, free fall, resting height taken from a height map of the container mesh.
 * What it does not: friction, inertia, tipping, deformation. Use Physics Validation for those.
 * Units: metres, seconds, degrees of full jaw opening. Z is up. */
(function (root, factory) {
  const FSM = typeof module === "object" && module.exports ? require("./task_fsm.js") : root.EDL.TaskFSM;
  const api = factory(FSM);
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).kinematics = api;
})(typeof self !== "undefined" ? self : this, function (TaskFSM) {
  "use strict";
  const PAD_R = 0.114, PAD_T = 0.002;           // pad centre distance from the hinge, pad half offset
  const PAD_LOW = -0.009, PAD_HIGH = 0.033;     // pad extent relative to the TCP, vertical
  const PAD_DEPTH = 0.012;                      // pad half depth
  const RULES = {
    contact_mm: 0.5,          // jaws count as touching within this gap
    firm_squeeze_mm: 3.0,     // commanded closing beyond contact that gives a firm grip
    weak_slide_mps: 0.040,    // a weakly held object slides down at this speed once lifted
    min_overlap_m: 0.006,     // pad height that must still cover the object
    max_step_up_m: 0.004,     // a pushed object cannot climb a higher edge than this
    near_xy_m: 0.090,         // a hand further away than this says nothing about the object
    gravity: 9.81,
  };

  const gapMm = (openDeg) => { const f = (openDeg * Math.PI) / 360; return 2000 * (PAD_R * Math.sin(f) + PAD_T * Math.cos(f)); };
  /** Opening at which the pads just touch an object of this width. */
  function openForGap(mm) {
    const r = Math.hypot(PAD_R, PAD_T), d = Math.atan2(PAD_T, PAD_R);
    return ((Math.asin(Math.min(1, mm / (2000 * r))) - d) * 360) / Math.PI;
  }

  /** Height of a static container's surface at a world point, in metres. */
  function heightAt(obj, x, y) {
    const h = obj.heightmap;
    if (!h) return 0;
    const a = (-obj.rotDeg * Math.PI) / 180, dx = x - obj.pos[0], dy = y - obj.pos[1];
    const lx = (dx * Math.cos(a) - dy * Math.sin(a)) / obj.scale, ly = (dx * Math.sin(a) + dy * Math.cos(a)) / obj.scale;
    if (h.kind === "socket") { const r = Math.hypot(lx, ly); return r > h.outer_r ? 0 : (r < h.inner_r ? h.floor : h.top) * obj.scale; }
    const i = Math.floor((lx - h.x0) / h.step), j = Math.floor((ly - h.y0) / h.step);
    if (i < 0 || j < 0 || i >= h.nx || j >= h.ny) return 0;
    return (h.mm[j * h.nx + i] / 1000) * obj.scale;
  }

  class KinematicWorld {
    /** specs: assetId -> { width_mm, height_m, footprint_r, heightmap } */
    constructor(specs) { this.specs = specs; this.objects = []; this.tasks = []; this.t = 0; }

    load(props, tasks) {
      this.objects = props.map((p) => this._make(p));
      this.t = 0;
      this.tasks = tasks.map((def) => ({ def, fsm: new TaskFSM(), distMm: null, inTarget: false }));
    }
    _make(p) {
      const s = this.specs[p.assetId] || { width_mm: 40, height_m: 0.05, footprint_r: 0.02 }, k = Number(p.scale || 1);
      return { id: p.id, assetId: p.assetId, pos: [p.pos[0], p.pos[1], p.pos[2] || 0], rotDeg: Number(p.rotDeg || 0), scale: k, static: !!p.static,
        width: s.width_mm * k, height: s.height_m * k, foot: s.footprint_r * k, heightmap: s.heightmap || null,
        heldBy: null, rel: null, vz: 0, touching: false, supported: true, collision: false, weak: false };
    }
    add(p) { const o = this._make(p); this.objects.push(o); return o; }
    remove(id) { this.objects = this.objects.filter((o) => o.id !== id); }
    get(id) { return this.objects.find((o) => o.id === id) || null; }
    resize(id, scale) { const o = this.get(id); if (o) Object.assign(o, { ...this._make({ ...o, scale }), pos: o.pos, heldBy: o.heldBy, rel: o.rel }); }

    /** Resting height for an object whose base is centred at (x, y): the highest point under its base. */
    supportAt(o, x, y) {
      let z = 0;
      const r = o.foot * 0.92;
      for (const c of this.objects) {
        if (!c.static || c === o || !c.heightmap) continue;
        z = Math.max(z, heightAt(c, x, y));
        for (let k = 0; k < 12; k++) z = Math.max(z, heightAt(c, x + r * Math.cos((k * Math.PI) / 6), y + r * Math.sin((k * Math.PI) / 6)));
      }
      return z;
    }

    _between(o, h) {
      const dy = Math.abs(o.pos[1] - h.tcp[1]), dx = Math.abs(o.pos[0] - h.tcp[0]);
      const overlap = Math.min(o.pos[2] + o.height, h.tcp[2] + PAD_HIGH) - Math.max(o.pos[2], h.tcp[2] + PAD_LOW);
      return dy <= PAD_DEPTH + 0.3 * o.width / 1000 && dx <= Math.max(gapMm(h.prevOpen), o.width) / 2000 && overlap >= RULES.min_overlap_m;
    }
    /** Where the pads leave an object that stands between them: untouched, pushed along, or null if a wall is in the way. */
    _pushedTo(o, h) {
      const slack = Math.max(0, (gapMm(h.openDeg) - o.width) / 2000), dx = o.pos[0] - h.tcp[0];
      if (Math.abs(dx) <= slack) return o.pos[0];
      const nx = h.tcp[0] + Math.sign(dx) * slack;
      return this.supportAt(o, nx, o.pos[1]) <= o.pos[2] + RULES.max_step_up_m ? nx : null;
    }
    /** True if the object stands between the pads and gives way to them. */
    yields(o, h) { return this._between(o, h) && this._pushedTo(o, h) != null; }

    /** hands: { L: {tcp:[x,y,z], openDeg}, R: {...} }. Returns the jaw angles after stalling on objects. */
    step(dt, hands) {
      this.t += dt;
      const out = {};
      for (const id of Object.keys(hands)) {
        const h = hands[id];
        const mem = (this._mem = this._mem || {})[id] || { open: h.openDeg, tcp: h.tcp.slice() };
        h.prevOpen = mem.open;
        h.speed = dt > 0 ? Math.hypot(h.tcp[0] - mem.tcp[0], h.tcp[1] - mem.tcp[1]) / dt : 0;
        out[id] = h.openDeg;
      }
      for (const o of this.objects) if (!o.static) this._stepObject(o, dt, hands, out);
      for (const id of Object.keys(hands)) this._mem[id] = { open: out[id], tcp: hands[id].tcp.slice() };
      for (const task of this.tasks) this._stepTask(task, hands, out);
      return out;
    }

    _stepObject(o, dt, hands, out) {
      o.touching = false; o.collision = false; o.weak = false;
      if (o.heldBy) {
        const h = hands[o.heldBy], want = [h.tcp[0] + o.rel[0], h.tcp[1] + o.rel[1], h.tcp[2] + o.rel[2]];
        const cmd = gapMm(h.openDeg);
        o.weak = cmd > o.width - RULES.firm_squeeze_mm;
        const sup = this.supportAt(o, want[0], want[1]);
        if (o.weak && want[2] > sup + 0.001) { o.rel[2] -= RULES.weak_slide_mps * dt; want[2] -= RULES.weak_slide_mps * dt; }
        o.collision = want[2] < sup - 0.003 && h.speed > 0.05;
        o.pos = [want[0], want[1], Math.max(want[2], sup)];
        o.supported = o.pos[2] <= sup + 0.001;
        const overlap = o.pos[2] + o.height - (h.tcp[2] + PAD_LOW);
        if (cmd > o.width + RULES.contact_mm || overlap < RULES.min_overlap_m) { o.heldBy = null; o.rel = null; o.vz = 0; }
        else { o.touching = true; out[o.heldBy] = Math.max(h.openDeg, openForGap(o.width)); return; }
      }
      const sup = this.supportAt(o, o.pos[0], o.pos[1]);
      if (o.pos[2] > sup + 1e-6) {
        o.vz -= RULES.gravity * dt;
        o.pos[2] = Math.max(sup, o.pos[2] + o.vz * dt);
      } else o.pos[2] = sup;
      o.supported = o.pos[2] <= sup + 1e-6;
      if (o.supported) o.vz = 0;
      for (const id of Object.keys(hands)) {
        const h = hands[id], cmd = gapMm(h.openDeg);
        if (!this._between(o, h)) continue;
        const x = this._pushedTo(o, h);
        if (x !== o.pos[0]) { o.touching = true; if (x != null) o.pos[0] = x; }   // the first pad to arrive pushes the object to the middle
        if (cmd <= o.width + RULES.contact_mm) {
          o.heldBy = id; o.touching = true; o.vz = 0;
          o.rel = [o.pos[0] - h.tcp[0], o.pos[1] - h.tcp[1], o.pos[2] - h.tcp[2]];
          out[id] = Math.max(h.openDeg, openForGap(o.width));
          break;
        }
      }
    }

    _stepTask(task, hands, out) {
      const o = this.get(task.def.propId), [tx, ty] = task.def.target;
      if (!o) { task.distMm = null; task.inTarget = false; return; }
      task.distMm = Math.hypot(o.pos[0] - tx, o.pos[1] - ty) * 1000;
      if (o.static) { task.inTarget = task.distMm <= task.def.radiusMm; return; }
      // On the container floor at the target, not hovering above it and not perched on a rim.
      task.inTarget = task.distMm <= task.def.radiusMm && o.pos[2] <= this.supportAt(o, tx, ty) + 0.006;
      let id = o.heldBy;
      if (!id) id = Object.keys(hands).reduce((a, b) => (this._distXY(o, hands[a]) <= this._distXY(o, hands[b]) ? a : b));
      const h = hands[id], near = this._distXY(o, h) < RULES.near_xy_m && h.tcp[2] + PAD_LOW < o.pos[2] + o.height;
      task.hand = id;
      task.fsm.step({ t: this.t, gapMm: near ? gapMm(out[id]) : 999, widthMm: o.width, tcp: h.tcp, obj: o.pos,
        touching: o.touching, holding: !!o.heldBy, supported: o.supported, inTarget: task.inTarget, collision: o.collision });
    }
    _distXY(o, h) { return Math.hypot(o.pos[0] - h.tcp[0], o.pos[1] - h.tcp[1]); }
  }

  /** Hand that cannot teleport: critically damped follow with a speed cap. */
  class HandFollower {
    constructor(p) { this.p = p.slice(); this.v = [0, 0, 0]; }
    step(target, dt, w = 14, vmax = 0.7) {
      const n = Math.max(1, Math.ceil(dt / 0.004)), h = dt / n;
      for (let k = 0; k < n; k++) {
        for (let i = 0; i < 3; i++) this.v[i] += (w * w * (target[i] - this.p[i]) - 2 * w * this.v[i]) * h;
        const s = Math.hypot(...this.v);
        if (s > vmax) this.v = this.v.map((x) => (x * vmax) / s);
        for (let i = 0; i < 3; i++) this.p[i] += this.v[i] * h;
      }
      return this.p;
    }
  }
  return { KinematicWorld, HandFollower, gapMm, openForGap, heightAt, RULES };
});
