/* Manual mode: two hands that follow their targets at a limited speed and stop where something is in the way.
 * Units: metres, seconds, degrees of full jaw opening. */
(function (root, factory) {
  const K = typeof module === "object" && module.exports ? require("./kinematics.js") : root.EDL.kinematics;
  const api = factory(K);
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).manualHands = api;
})(typeof self !== "undefined" ? self : this, function (K) {
  "use strict";
  const LIMITS = { x: [-0.36, 0.36], y: [-0.2, 0.24], z: [0.025, 0.28], open: [0, 110] }, AXES = ["x", "y", "z"];
  const JAW_DPS = 240, KEY_MPS = 0.24, LEAD_M = 0.04, SAY_S = 0.6;   // LEAD_M: a key moves the target this far ahead of the hand at most, so it turns back at once
  const clamp = (v, [a, b]) => Math.min(b, Math.max(a, v));

  class ManualHands {
    /** start: { L: { pos, open }, R: { pos, open } } */
    constructor(world, solids, start) {
      this.world = world; this.solids = solids;
      for (const id of ["L", "R"]) this[id] = { target: start[id].pos.slice(), open: start[id].open, jaw: start[id].open, follower: new K.HandFollower(start[id].pos), stop: null };
    }
    state(id) { const h = this[id]; return { x: h.target[0], y: h.target[1], z: h.target[2], open: h.open }; }
    set(id, p) {
      AXES.forEach((k, i) => { if (p[k] != null) this[id].target[i] = clamp(p[k], LIMITS[k]); });
      if (p.open != null) this[id].open = clamp(p.open, LIMITS.open);
    }
    nudge(id, axis, sign, dt) {
      const h = this[id], p = h.follower.p[axis];
      h.target[axis] = clamp(clamp(h.target[axis] + sign * KEY_MPS * dt, [p - LEAD_M, p + LEAD_M]), LIMITS[AXES[axis]]);
    }
    /** Moves both hands and the world on by dt. Returns where they are and how far the jaws got. */
    step(dt) {
      const hands = {}, turn = JAW_DPS * dt;
      for (const id of ["L", "R"]) {
        const h = this[id], o = this[id === "L" ? "R" : "L"], from = { tcp: h.follower.p.slice(), deg: h.jaw };
        const to = { tcp: h.follower.step(h.target, dt).slice(), deg: h.jaw + clamp(h.open - h.jaw, [-turn, turn]) };
        const got = this.solids.move(this.world, id, from, to, { tcp: o.follower.p, deg: o.jaw });
        h.follower.p = got.tcp.slice(); h.jaw = got.deg;
        got.stuck.forEach((s, k) => { if (s && k < 3) h.follower.v[k] = 0; });
        if (got.by) h.stop = { hand: id, id: got.by, t: this.world.t };
        hands[id] = { tcp: got.tcp, openDeg: h.jaw };
      }
      const jaw = this.world.step(dt, hands);
      return { L: { tcp: hands.L.tcp, jaw: jaw.L }, R: { tcp: hands.R.tcp, jaw: jaw.R } };
    }
    /** What stopped the hands a moment ago: [{ hand, id }], id as in Collisions.hits(). */
    get stops() { return [this.L.stop, this.R.stop].filter((s) => s && this.world.t - s.t < SAY_S); }
  }
  return { ManualHands, LIMITS };
});
