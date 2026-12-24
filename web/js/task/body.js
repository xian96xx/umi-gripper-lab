/* Skeleton maths for the generated human: forward kinematics, two-bone IK and skinning matrices.
 * x forward, y left, z up, metres. The bind pose comes from human_data.js. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).body = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.hypot(a[0], a[1], a[2]), lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  /** Component of v at right angles to the unit vector u, normalised. */
  const perp = (v, u) => norm(sub(v, mul(u, dot(v, u))));

  /* 3x3 matrices, row-major */
  const mm = (A, B) => { const C = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[3 * i + j] = A[3 * i] * B[j] + A[3 * i + 1] * B[3 + j] + A[3 * i + 2] * B[6 + j]; return C; };
  const mv = (A, v) => [A[0] * v[0] + A[1] * v[1] + A[2] * v[2], A[3] * v[0] + A[4] * v[1] + A[5] * v[2], A[6] * v[0] + A[7] * v[1] + A[8] * v[2]];
  const tr = (A) => [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];
  const rx = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
  const ry = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };   // positive leans +z towards +x
  const rz = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
  function about(u, a) {
    const c = Math.cos(a), s = Math.sin(a), t = 1 - c, [x, y, z] = u;
    return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
  }
  /** Columns: a, the part of b at right angles to a, and their cross product. */
  function frame(a, b) { const u = norm(a), v = perp(b, u), w = cross(u, v); return [u[0], v[0], w[0], u[1], v[1], w[1], u[2], v[2], w[2]]; }
  /** Rotation that carries the pair (a0, b0) onto (a1, b1). */
  const carry = (a0, b0, a1, b1) => mm(frame(a1, b1), tr(frame(a0, b0)));

  /** Two-bone IK. Returns the middle joint, the reached end and the bend axis. */
  function twoBone(s, target, l1, l2, pole) {
    let d = sub(target, s), L = len(d);
    const u = L > 1e-6 ? mul(d, 1 / L) : [0, 0, -1], max = (l1 + l2) * 0.9995, min = Math.abs(l1 - l2) + 0.02;
    const reach = clamp(L, min, max), c = clamp((l1 * l1 + reach * reach - l2 * l2) / (2 * l1 * reach), -1, 1), v = perp(pole, u);
    const mid = add(s, add(mul(u, l1 * c), mul(v, l1 * Math.sqrt(1 - c * c))));
    return { mid, end: add(s, mul(u, reach)), axis: cross(u, v), short: Math.max(0, L - max) };
  }

  function createBody(model, stature) {
    const J = model.joints, n = J.length, k = (stature || model.stature_m) / model.stature_m;
    const id = Object.fromEntries(J.map((j, i) => [j.name, i])), off = J.map((j) => (j.parent < 0 ? mul(j.p, k) : mul(sub(j.p, J[j.parent].p), k)));
    const dist = (a, b) => k * len(sub(J[id[a]].p, J[id[b]].p)), mir = (v, s) => [v[0], v[1] * s, v[2]];
    const L = { thigh: dist("thigh_l", "shank_l"), shank: dist("shank_l", "foot_l"), upper: dist("upperarm_l", "forearm_l"), fore: dist("forearm_l", "hand_l") };
    const SIDES = [["l", 1], ["r", -1]];
    // Bind directions of each limb, and the axis it bends about.
    const bind = {};
    for (const [t, s] of SIDES) {
      const p = (x) => J[id[`${x}_${t}`]].p, dir = (a, b) => norm(sub(p(b), p(a)));
      const leg = norm(sub(p("foot"), p("thigh"))), arm = norm(sub(p("hand"), p("upperarm")));
      bind[t] = {
        thigh: dir("thigh", "shank"), shank: dir("shank", "foot"), knee: cross(leg, perp([1, 0, 0], leg)),
        upper: dir("upperarm", "forearm"), fore: dir("forearm", "hand"), elbow: cross(arm, perp([-1, 0, 0], arm)),
        f: mir(model.bind.fore, s), n: mir(model.bind.palm, s), across: mir(model.bind.across, s),
      };
    }
    const R = Array.from({ length: n }, () => [1, 0, 0, 0, 1, 0, 0, 0, 1]), P = Array.from({ length: n }, () => [0, 0, 0]);
    /** Skinning matrices, 12 numbers per bone (3x4, row-major): world = M * bind point. */
    const M = new Float32Array(n * 12);
    const joint = (i) => { const p = J[i].parent; P[i] = add(P[p], mv(R[p], off[i])); };
    const PALM = { f: 0.078 * k, n: 0.020 * k };          // palm centre as seen from the wrist
    const wristFor = (palm, f, nrm) => sub(sub(palm, mul(f, PALM.f)), mul(nrm, PALM.n));

    /** pose: { root: {x, y, z, yaw, pitch, roll}, lumbar/chest: {yaw, pitch, roll}, head: {yaw, pitch},
     *          feet: {l, r: {p: ankle, yaw, up, toe}}, hands: {l, r: {free: {swing, out, elbow, curl}, goal, mix}} } */
    function solve(pose) {
      const r = pose.root, turn = (o) => mm(mm(rz(o.yaw || 0), ry(o.pitch || 0)), rx(o.roll || 0));
      P[id.pelvis] = [r.x, r.y, r.z]; R[id.pelvis] = turn(r);
      joint(id.lumbar); R[id.lumbar] = mm(R[id.pelvis], turn(pose.lumbar));
      joint(id.chest); R[id.chest] = mm(R[id.lumbar], turn(pose.chest));
      joint(id.neck);
      const h = pose.head, half = mm(rz(h.yaw / 2), ry(h.pitch / 2));
      R[id.neck] = mm(R[id.chest], half); joint(id.head); R[id.head] = mm(R[id.neck], half);
      const facing = Math.atan2(R[id.chest][3], R[id.chest][0]), level = rz(facing);
      const out = { short: 0, hands: {} };
      for (const [t, s] of SIDES) {
        const b = bind[t], hand = pose.hands[t], g = hand.goal, mix = g ? hand.mix : 0;
        const ci = id[`clav_${t}`], ui = id[`upperarm_${t}`], fi = id[`forearm_${t}`], hi = id[`hand_${t}`];
        joint(ci); R[ci] = R[id.chest]; joint(ui);
        // Arm at rest: hangs with gravity, whatever the trunk does.
        const q = hand.free, sw = q.swing, o = q.out, sf = sw + q.elbow, of = o * 0.35;
        const du = mv(level, [Math.sin(sw) * Math.cos(o), s * Math.sin(o), -Math.cos(sw) * Math.cos(o)]), df = mv(level, [Math.sin(sf) * Math.cos(of), s * Math.sin(of), -Math.cos(sf) * Math.cos(of)]);
        const inward = mv(level, [0.12, -s, 0]);
        let wrist = add(P[ui], add(mul(du, L.upper), mul(df, L.fore))), f = df, nrm = perp(inward, df), pole = mv(level, [-1, s * 0.25, -0.15]), curl = q.curl;
        if (mix > 0) {
          const goalWrist = g.palm ? wristFor(g.palm, g.f, g.n) : g.wrist;
          // Towards something higher the hand rises first and then goes forward, and comes back the same way, so it clears table edges.
          const over = goalWrist[2] > wrist[2], a = over ? mix * mix : mix, c = over ? mix * (2 - mix) : mix;
          wrist = [wrist[0] + (goalWrist[0] - wrist[0]) * a, wrist[1] + (goalWrist[1] - wrist[1]) * a, wrist[2] + (goalWrist[2] - wrist[2]) * c]; f = norm(lerp(f, g.f, mix)); nrm = perp(lerp(nrm, g.n, mix), f);
          pole = lerp(pole, mv(level, g.pole ? [g.pole[0], s * g.pole[1], g.pole[2]] : [-0.35, s * 0.55, -0.8]), mix); curl += (g.curl - curl) * mix;
        }
        // The shoulder girdle follows the hand a little.
        const want = mv(tr(R[id.chest]), sub(wrist, P[ui])), wl = len(want) || 1;
        const up = clamp((want[2] / wl + 0.35) * 0.32, -0.04, 0.42), fwd = clamp((want[0] / wl) * 0.24 * Math.min(1, wl / (L.upper + L.fore)), -0.08, 0.26);
        R[ci] = mm(R[id.chest], mm(rz(-s * fwd), rx(s * up))); joint(ui);
        const ik = twoBone(P[ui], wrist, L.upper, L.fore, pole);
        if (mix > 0.98) out.short = Math.max(out.short, ik.short);
        const d1 = norm(sub(ik.mid, P[ui])), d2 = norm(sub(ik.end, ik.mid));
        R[ui] = carry(b.upper, b.elbow, d1, ik.axis); P[fi] = ik.mid;
        const straight = carry(b.fore, b.elbow, d2, ik.axis), Rh = carry(b.f, b.n, f, nrm);
        // Spread half of the wrist twist over the forearm, as real forearms do.
        const a = perp(mv(straight, b.n), d2), c = perp(mv(Rh, b.n), d2), twist = Math.atan2(dot(cross(a, c), d2), dot(a, c));
        R[fi] = mm(about(d2, twist * 0.5), straight); P[hi] = ik.end; R[hi] = Rh;
        const axis = norm(cross(b.f, b.n));
        for (const [name, amount] of [["finger1", 1.15], ["finger2", 1.45]]) { const i = id[`${name}_${t}`]; joint(i); R[i] = mm(R[J[i].parent], about(axis, curl * amount)); }
        const ti = id[`thumb_${t}`]; joint(ti); R[ti] = mm(Rh, about(norm(cross(b.across, b.n)), curl * 0.55));
        out.hands[t] = { palm: add(ik.end, add(mul(f, PALM.f), mul(nrm, PALM.n))), wrist: ik.end, f, n: nrm };
        const F = pose.feet[t], ti1 = id[`thigh_${t}`], si = id[`shank_${t}`], ai = id[`foot_${t}`], toe = id[`toe_${t}`];
        joint(ti1);
        const splay = s * (F.splay || 0), kneeDir = [Math.cos(F.yaw + splay) + Math.cos(r.yaw), Math.sin(F.yaw + splay) + Math.sin(r.yaw), 0];
        const lk = twoBone(P[ti1], F.p, L.thigh, L.shank, kneeDir);
        R[ti1] = carry(b.thigh, b.knee, sub(lk.mid, P[ti1]), lk.axis); P[si] = lk.mid;
        R[si] = carry(b.shank, b.knee, sub(lk.end, lk.mid), lk.axis); P[ai] = lk.end;
        R[ai] = mm(rz(F.yaw), ry(-F.up)); joint(toe); R[toe] = mm(R[ai], ry(-(F.toe || 0)));
        out.short = Math.max(out.short, 0); out[`leg_${t}`] = lk.short;
      }
      for (let i = 0; i < n; i++) {
        const m = R[i], q = J[i].p, p = P[i], j = 12 * i;
        for (let a = 0; a < 3; a++) {
          const x = k * m[3 * a], y = k * m[3 * a + 1], z = k * m[3 * a + 2];
          M[j + 4 * a] = x; M[j + 4 * a + 1] = y; M[j + 4 * a + 2] = z;
          M[j + 4 * a + 3] = p[a] - x * q[0] - y * q[1] - z * q[2];
        }
      }
      return out;
    }
    /** World position of a point given in the bind pose, rigidly attached to one bone. */
    function point(bone, p) { const j = 12 * bone; return [0, 1, 2].map((a) => M[j + 4 * a] * p[0] + M[j + 4 * a + 1] * p[1] + M[j + 4 * a + 2] * p[2] + M[j + 4 * a + 3]); }
    const heading = (bone, d) => mv(R[bone], d);
    return { model, k, id, n, L, M, R, P, solve, point, heading, wristFor, stand: k * J[id.pelvis].p[2], hipDrop: k * (J[id.pelvis].p[2] - J[id.thigh_l].p[2]), ankle: k * J[id.foot_l].p[2], hipSide: k * J[id.thigh_l].p[1] };
  }
  return { createBody, twoBone, v: { add, sub, mul, dot, cross, len, lerp, norm, perp, clamp }, m: { mm, mv, tr, rx, ry, rz, about, frame, carry } };
});
