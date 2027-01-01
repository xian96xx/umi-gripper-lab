/* What the gripper runs into. Works on the shapes that are drawn: geometry only, no forces, no contact solver.
 * A shape becomes cells of 1 mm, material or empty, so a finger can reach into a cup but not through its wall.
 * Manual mode uses it to stop the hand, the demos to report a hit, the tests to check every frame.
 * Units: metres, degrees of full jaw opening. Z is up. */
(function (root, factory) {
  const K = typeof module === "object" && module.exports ? require("./kinematics.js") : root.EDL.kinematics;
  const api = factory(K);
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).collisions = api;
})(typeof self !== "undefined" ? self : this, function (K) {
  "use strict";
  const CELL = 0.001, CONTACT_Z = -0.093;      // size of a cell; the pads touch below this height, seen from the hinge
  const STEP_M = 0.004, STEP_DEG = 3;          // a move is tried in steps this small, so no wall is jumped over
  const PARTS = { base: ["part_sensor_pod", "part_camera_optics", "part_hinge_hub"], jawL: ["part_jaw_left", "part_strap_left"], jawR: ["part_jaw_right", "part_strap_right"], padL: ["part_pad_left"], padR: ["part_pad_right"] };
  const MM = 0.001, ROUND = {                  // the objects that viewer/objects.js builds from primitives: radius, height, material at (r, z)
    cup_obj: [34 * MM, 82 * MM, (r, z) => r <= (z > 78 * MM ? 34 : 30 + z / 40 / MM) * MM && (z < 5 * MM || r > (27 + z / 40 / MM) * MM)],
    peg_obj: [10 * MM, 78 * MM, (r) => r <= 10 * MM],
    socket_block: [42 * MM, 44 * MM, (r, z) => r <= 42 * MM && (z < 4 * MM || r >= 13 * MM)],
  };

  function grid(lo, hi) {
    const o = [lo[0] - 1.513 * CELL, lo[1] - 1.527 * CELL, lo[2] - 1.5 * CELL];   // off the round numbers, so no line runs along an edge
    const n = o.map((a, k) => Math.ceil((hi[k] - a) / CELL) + 2);
    return { lo, hi, o, n, full: new Uint8Array(n[0] * n[1] * n[2]), open: 0 };
  }
  /** Cells of closed meshes. A vertical line goes in and out at the surface; the turns are added up, so parts that overlap do not cancel. */
  function fromMeshes(list) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const { v } of list) for (let i = 0; i < v.length; i++) { const k = i % 3; if (v[i] < lo[k]) lo[k] = v[i]; if (v[i] > hi[k]) hi[k] = v[i]; }
    const g = grid(lo, hi), { o, full } = g, [, ny, nz] = g.n, turn = new Int8Array(full.length);
    for (const { v, f } of list) for (let t = 0; t < f.length; t += 3) {
      const a = 3 * f[t], b = 3 * f[t + 1], c = 3 * f[t + 2], ax = v[a], ay = v[a + 1], bx = v[b], by = v[b + 1], cx = v[c], cy = v[c + 1], d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(d) < 1e-14) continue;       // a vertical face
      const i1 = Math.floor((Math.max(ax, bx, cx) - o[0]) / CELL), j0 = Math.ceil((Math.min(ay, by, cy) - o[1]) / CELL), j1 = Math.floor((Math.max(ay, by, cy) - o[1]) / CELL);
      for (let i = Math.ceil((Math.min(ax, bx, cx) - o[0]) / CELL); i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const x = o[0] + i * CELL, y = o[1] + j * CELL, p = ((bx - x) * (cy - y) - (by - y) * (cx - x)) / d, q = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / d;
        if (p < 0 || q < 0 || p + q > 1) continue;
        turn[(i * ny + j) * nz + Math.ceil((p * v[a + 2] + q * v[b + 2] + (1 - p - q) * v[c + 2] - o[2]) / CELL)] -= Math.sign(d);
      }
    }
    for (let l = 0; l < full.length; l += nz) {
      let s = 0;
      for (let k = 0; k < nz; k++) { s += turn[l + k]; full[l + k] = s ? 1 : 0; }
      if (s) g.open++;                         // a line that never comes out again: the mesh has a hole
    }
    return withPoints(g);
  }
  function fromProfile([radius, height, material]) {
    const g = grid([-radius, -radius, 0], [radius, radius, height]), { o, n, full } = g;
    for (let i = 0, at = 0; i < n[0]; i++) for (let j = 0; j < n[1]; j++) for (let k = 0; k < n[2]; k++, at++) {
      const z = o[2] + k * CELL;
      if (z >= 0 && z <= height && material(Math.hypot(o[0] + i * CELL, o[1] + j * CELL), z)) full[at] = 1;
    }
    return withPoints(g);
  }
  /** Points 1 to 2 mm below the surface and about 3 mm apart: shapes that only touch do not count. Where a shape is thinner than that, its surface. */
  function withPoints(g) {
    const { o, n, full } = g, [nx, ny, nz] = n, kind = new Uint8Array(full.length), out = [], dx = ny * nz, dy = nz;
    for (let at = dx; at < full.length - dx; at++) if (full[at]) kind[at] = full[at - 1] && full[at + 1] && full[at - dy] && full[at + dy] && full[at - dx] && full[at + dx] ? 2 : 1;
    for (let i = 1; i < nx - 1; i++) for (let j = 1; j < ny - 1; j++) for (let k = 1 + ((9 * 9 + 5 * (i + 2 * j)) - 1) % 9; k < nz - 1; k += 9) {   // every ninth cell, evenly spread in each plane
      const at = (i * ny + j) * nz + k;
      if (!kind[at]) continue;
      let keep = false;
      if (kind[at] === 2) keep = kind[at - 1] === 1 || kind[at + 1] === 1 || kind[at - dy] === 1 || kind[at + dy] === 1 || kind[at - dx] === 1 || kind[at + dx] === 1;
      else { keep = true; for (let a = -1; a < 2 && keep; a++) for (let b = -1; b < 2 && keep; b++) for (let c = -1; c < 2; c++) if (kind[at + a * dx + b * dy + c] === 2) { keep = false; break; } }
      if (keep) out.push(o[0] + i * CELL, o[1] + j * CELL, o[2] + k * CELL);
    }
    g.points = Float32Array.from(out);
    return g;
  }

  const turnY = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
  const turnZ = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
  /** How many points of shape a lie in the material of shape b. A pose is { m: rotation, t: position, s: scale }. */
  function count(a, A, b, B) {
    const M = [], T = [], d = [A.t[0] - B.t[0], A.t[1] - B.t[1], A.t[2] - B.t[2]];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) M.push(((B.m[r] * A.m[c] + B.m[3 + r] * A.m[3 + c] + B.m[6 + r] * A.m[6 + c]) * A.s) / B.s);
      T.push((B.m[r] * d[0] + B.m[3 + r] * d[1] + B.m[6 + r] * d[2]) / B.s);
    }
    for (let r = 0; r < 3; r++) {              // boxes around both, seen from b
      let mid = T[r], half = 0;
      for (let c = 0; c < 3; c++) { mid += (M[3 * r + c] * (a.lo[c] + a.hi[c])) / 2; half += (Math.abs(M[3 * r + c]) * (a.hi[c] - a.lo[c])) / 2; }
      if (mid - half > b.hi[r] || mid + half < b.lo[r]) return 0;
    }
    const p = a.points, { o, n, full } = b, x0 = (T[0] - o[0]) / CELL + 0.5, y0 = (T[1] - o[1]) / CELL + 0.5, z0 = (T[2] - o[2]) / CELL + 0.5, k = M.map((v) => v / CELL);
    let hits = 0;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], y = p[i + 1], z = p[i + 2], ix = Math.floor(k[0] * x + k[1] * y + k[2] * z + x0);
      if (ix < 0 || ix >= n[0]) continue;
      const iy = Math.floor(k[3] * x + k[4] * y + k[5] * z + y0), iz = Math.floor(k[6] * x + k[7] * y + k[8] * z + z0);
      if (iy >= 0 && iz >= 0 && iy < n[1] && iz < n[2]) hits += full[(ix * n[1] + iy) * n[2] + iz];
    }
    return hits;
  }

  class Collisions {
    constructor(a3d) {
      this.a3d = a3d; this.shapes = new Map();
      const { tcp_local: t, hinge_local: h } = a3d.geom;
      this.tcp = t; this.hinge = h.map((v, k) => v - t[k]);
      this.pad = [];                           // the part of the left pad that touches, in the hinge frame
      const v = a3d.parts.part_pad_left.vertices;
      for (let i = 0; i < v.length; i += 3) if (v[i + 2] <= CONTACT_Z) this.pad.push([-v[i], -v[i + 2]]);
      this.table = Array.from({ length: 141 }, (_, deg) => this._fit(deg));
    }
    /** The pads are curved, the contact rule and the physics model use a flat face. Opening at which the drawn pads leave the gap that the rule gives for this opening. */
    fingerDeg(deg) { const x = Math.min(139.99, Math.max(0, deg)), i = Math.floor(x); return this.table[i] + (this.table[i + 1] - this.table[i]) * (x - i); }
    _fit(deg) {
      const half = K.gapMm(deg) / 2000, gap = (a) => { const c = Math.cos(a), s = Math.sin(a); let g = Infinity; for (const [x, z] of this.pad) g = Math.min(g, x * c + z * s); return g; };
      let lo = 0, hi = (deg * Math.PI) / 360;
      for (let k = 0; k < 14; k++) { const m = (lo + hi) / 2; if (gap(m) < half) lo = m; else hi = m; }
      return ((lo + hi) * 180) / Math.PI;
    }
    shape(id) {
      if (!this.shapes.has(id)) {
        const mesh = (p) => ({ v: p.vertices, f: p.faces }), s = this.a3d.scene_objects[id];
        this.shapes.set(id, PARTS[id] ? fromMeshes(PARTS[id].map((n) => mesh(this.a3d.parts[n]))) : s ? fromMeshes([mesh(s)]) : ROUND[id] ? fromProfile(ROUND[id]) : null);
      }
      return this.shapes.get(id);
    }
    /** Where the five groups of parts of a gripper are. */
    _gripper({ tcp, deg }) {
      const a = (this.fingerDeg(deg) * Math.PI) / 360, at = (d) => tcp.map((v, k) => v + d[k]), L = { m: turnY(a), t: at(this.hinge), s: 1 }, R = { m: turnY(-a), t: L.t, s: 1 };
      return { base: { m: turnY(0), t: at(this.tcp.map((v) => -v)), s: 1 }, jawL: L, jawR: R, padL: L, padR: R };
    }
    _object(o, pos) { return { m: turnZ((o.rotDeg * Math.PI) / 180), t: pos || o.pos, s: o.scale }; }

    /** The jaws of a hand that holds something stop at the object, whatever the command says. */
    _stalled(world, id, hand) { const o = world.objects.find((x) => x.heldBy === id); return o ? { tcp: hand.tcp, deg: Math.max(hand.deg, K.openForGap(o.width)) } : hand; }

    /** What a hand overlaps: { id: number of points }, id being an object or the other hand, "+id" if it is the carried object that hits. hand and other: { tcp, deg }. */
    hits(world, id, hand, other, before) {
      const G = this._gripper(this._stalled(world, id, hand)), held = world.objects.find((o) => o.heldBy === id), out = {}, add = (k, n) => { if (n) out[k] = (out[k] || 0) + n; };
      const carried = held && this.shape(held.assetId) && [this.shape(held.assetId), this._object(held, held.rel.map((v, k) => v + hand.tcp[k]))];
      for (const o of world.objects) {
        const s = this.shape(o.assetId);
        if (!s) continue;
        const O = this._object(o, o === held ? carried[1].t : null), gives = o === held || (!o.static && world.yields(o, { tcp: hand.tcp, openDeg: hand.deg, prevOpen: (before || hand).deg }));
        for (const k of Object.keys(PARTS)) if (!gives || !k.startsWith("pad")) add(o.id, count(this.shape(k), G[k], s, O));    // the pads themselves follow the contact rule
        if (carried && o !== held) add(`+${o.id}`, count(...carried, s, O));
      }
      if (other && Math.hypot(...hand.tcp.map((v, k) => v - other.tcp[k])) < 0.4) {
        const name = id === "L" ? "R" : "L", H = this._gripper(this._stalled(world, name, other));
        for (const a of Object.keys(PARTS)) for (const b of Object.keys(PARTS)) add(name, count(this.shape(a), G[a], this.shape(b), H[b]) + count(this.shape(b), H[b], this.shape(a), G[a]));
        if (carried) for (const b of Object.keys(PARTS)) add(`+${name}`, count(...carried, this.shape(b), H[b]));
      }
      return out;
    }

    /** Moves a hand from one pose towards another until something is in the way. Each direction is stopped on its own, so the hand slides along a wall.
     *  Returns { tcp, deg, stuck: [x, y, z, jaw], by }. A hand that already overlaps something may only move out of it. */
    move(world, id, from, to, other) {
      const a = [...from.tcp, from.deg], b = [...to.tcp, to.deg], stuck = [false, false, false, false], pose = (v) => ({ tcp: v.slice(0, 3), deg: v[3] });
      const n = Math.max(1, Math.ceil(Math.max(...[0, 1, 2].map((k) => Math.abs(b[k] - a[k]) / STEP_M), Math.abs(b[3] - a[3]) / STEP_DEG)));
      let at = a.slice(), now = null, by = null;
      const blocks = (v) => {
        const h = this.hits(world, id, pose(v), other, pose(at)), names = Object.keys(h);
        if (!names.length) return null;
        now = now || this.hits(world, id, pose(at), other);
        return names.find((k) => h[k] > (now[k] || 0)) || null;
      };
      const go = (v) => { at = v; now = null; };
      for (let i = 1; i <= n; i++) {
        const next = a.map((v, k) => (stuck[k] ? at[k] : v + ((b[k] - v) * i) / n));
        if (!blocks(next)) { go(next); continue; }
        for (const k of [0, 1, 2, 3]) {
          if (next[k] === at[k]) continue;
          const only = (x) => at.map((v, c) => (c === k ? x : v)), hit = blocks(only(next[k]));
          if (!hit) { go(only(next[k])); continue; }
          stuck[k] = true; by = hit;
          for (let q = 0, lo = at[k], hi = next[k]; q < 3; q++) { const m = (lo + hi) / 2; if (blocks(only(m))) hi = m; else { lo = m; go(only(m)); } }
        }
      }
      return { ...pose(at), stuck, by };
    }

    /** First moment of a finished demo at which a gripper overlaps something, for each pair: [{ t, hand, id }]. */
    scan(track, props, specs, every = 4) {
      const world = new K.KinematicWorld(specs), out = [], seen = new Set();
      world.load(props, []);
      for (let k = 0; k < track.n; k += every) {
        const hand = (h) => ({ tcp: Array.from(h.tcp.subarray(3 * k, 3 * k + 3)), deg: h.jaw[k] }), at = { L: hand(track.L), R: hand(track.R) };
        world.objects.forEach((o, i) => { o.pos = Array.from(track.objects[i].pos.subarray(3 * k, 3 * k + 3)); });
        for (const id of ["L", "R"]) for (const [what, n] of Object.entries(this.hits(world, id, at[id], id === "L" ? at.R : null))) {
          if (!seen.has(id + what)) { seen.add(id + what); out.push({ t: k / track.hz, hand: id, id: what, points: n }); }
        }
      }
      return out;
    }
  }
  const made = new WeakMap();
  /** One set of shapes for all scenes. Cells are made when they are needed. */
  const of = (a3d) => { if (!made.has(a3d)) made.set(a3d, new Collisions(a3d)); return made.get(a3d); };
  return { of, fromMeshes, fromProfile, count, turnY, turnZ, PARTS, CELL };
});
