/* What each camera really sees, computed from geometry: points on the posed body and on the handled object are
 * projected, tested against the picture border and then ray-cast against everything in the scene.
 * No random numbers: the same task and cameras always give the same result. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports, api = node ? factory(require("./camera_model.js")) : factory(root.EDL.camera);
  if (node) module.exports = api;
  else (root.EDL = root.EDL || {}).visibility = api;
})(typeof self !== "undefined" ? self : this, function (camera) {
  "use strict";
  const SEG = 15, OBJECT = 15, CONTACT = 16, T = 17, HAND_L = 7, HAND_R = 8, GRAZE = 0.09;   // samples seen flatter than 5 degrees are skipped

  /* ---------------- occluders ---------------- */
  /** Static primitives in a bounding volume tree. */
  function occluders(world) {
    const list = [], owners = [];
    for (const g of world.groups) {
      const co = Math.cos(g.yaw), si = Math.sin(g.yaw), who = owners.push({ id: g.id, label: g.label }) - 1;
      for (const b of g.parts) { const a = g.yaw + b.yaw; list.push([g.p[0] + co * b.p[0] - si * b.p[1], g.p[1] + si * b.p[0] + co * b.p[1], b.p[2], b.d[0] / 2, b.d[1] / 2, b.d[2] / 2, Math.cos(a), Math.sin(a), b.s === "cyl" ? 1 : 0, who]); }
    }
    const n = list.length, B = new Float64Array(n * 6), order = Array.from({ length: n }, (_, i) => i);
    list.forEach((q, i) => { const ex = q[8] ? q[3] : Math.abs(q[6]) * q[3] + Math.abs(q[7]) * q[4], ey = q[8] ? q[3] : Math.abs(q[7]) * q[3] + Math.abs(q[6]) * q[4]; B.set([q[0] - ex, q[1] - ey, q[2] - q[5], q[0] + ex, q[1] + ey, q[2] + q[5]], i * 6); });
    const nodes = [], links = [];                 // node: 6 bounds; link: [first, count] for a leaf or [left, right, -1]
    (function split(a, b) {
      const id = nodes.length / 6, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = a; i < b; i++) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], B[order[i] * 6 + k]); hi[k] = Math.max(hi[k], B[order[i] * 6 + 3 + k]); }
      nodes.push(...lo, ...hi); links.push(null);
      if (b - a <= 3) { links[id] = [a, b - a, 0]; return id; }
      const e = hi.map((h, k) => h - lo[k]), ax = e.indexOf(Math.max(...e)), mid = (a + b) >> 1, part = order.slice(a, b).sort((i, j) => list[i][ax] - list[j][ax] || i - j);
      for (let i = a; i < b; i++) order[i] = part[i - a];
      const l = split(a, mid), r = split(mid, b);
      links[id] = [l, r, 1];
      return id;
    })(0, n);
    const prim = new Float64Array(n * 10); order.forEach((j, i) => prim.set(list[j], i * 10));
    return { prim, node: Float64Array.from(nodes), link: Int32Array.from(links.flat()), owners, count: n };
  }

  /** Entry parameter of the ray o + t d into one box or upright cylinder, or Infinity. */
  function hitPrim(P, k, ox, oy, oz, dx, dy, dz) {
    const c = P[k + 6], s = P[k + 7], rx = ox - P[k], ry = oy - P[k + 1], rz = oz - P[k + 2], hz = P[k + 5];
    let t0 = -Infinity, t1 = Infinity;
    if (dz !== 0) { const a = (-hz - rz) / dz, b = (hz - rz) / dz; t0 = Math.min(a, b); t1 = Math.max(a, b); } else if (Math.abs(rz) > hz) return Infinity;
    if (P[k + 8]) {
      const A = dx * dx + dy * dy, r = P[k + 3], C = rx * rx + ry * ry - r * r;
      if (A < 1e-12) { if (C > 0) return Infinity; } else { const Bq = rx * dx + ry * dy, q = Bq * Bq - A * C; if (q < 0) return Infinity; const w = Math.sqrt(q); t0 = Math.max(t0, (-Bq - w) / A); t1 = Math.min(t1, (-Bq + w) / A); }
    } else {
      const lx = c * rx + s * ry, ly = -s * rx + c * ry, ex = c * dx + s * dy, ey = -s * dx + c * dy;
      if (ex !== 0) { const a = (-P[k + 3] - lx) / ex, b = (P[k + 3] - lx) / ex; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); } else if (Math.abs(lx) > P[k + 3]) return Infinity;
      if (ey !== 0) { const a = (-P[k + 4] - ly) / ey, b = (P[k + 4] - ly) / ey; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); } else if (Math.abs(ly) > P[k + 4]) return Infinity;
    }
    return t0 <= t1 && t1 > 0 ? Math.max(t0, 0) : Infinity;
  }
  const stack = new Int32Array(64);
  /** First static thing between o and o + d (t below limit). Returns the owner index or -1. */
  function castStatic(S, ox, oy, oz, dx, dy, dz, limit) {
    if (!S.count) return -1;
    const { node, link, prim } = S, ix = 1 / (dx || 1e-12), iy = 1 / (dy || 1e-12), iz = 1 / (dz || 1e-12);
    let best = limit, who = -1, top = 0;
    stack[top++] = 0;
    while (top) {
      const i = stack[--top], b = i * 6;
      const ax = (node[b] - ox) * ix, bx = (node[b + 3] - ox) * ix, ay = (node[b + 1] - oy) * iy, by = (node[b + 4] - oy) * iy, az = (node[b + 2] - oz) * iz, bz = (node[b + 5] - oz) * iz;
      const t0 = Math.max(Math.min(ax, bx), Math.min(ay, by), Math.min(az, bz)), t1 = Math.min(Math.max(ax, bx), Math.max(ay, by), Math.max(az, bz));
      if (t0 > t1 || t1 < 0 || t0 >= best) continue;
      if (link[3 * i + 2]) { stack[top++] = link[3 * i]; stack[top++] = link[3 * i + 1]; continue; }
      for (let j = link[3 * i], e = j + link[3 * i + 1]; j < e; j++) { const t = hitPrim(prim, j * 10, ox, oy, oz, dx, dy, dz); if (t < best) { best = t; who = prim[j * 10 + 9]; } }
    }
    return who;
  }
  /** Entry parameter into the capsule a-b with radius r (at C[k]), or Infinity. */
  function hitCapsule(C, k, ox, oy, oz, dx, dy, dz, dd) {
    const ax = C[k], ay = C[k + 1], az = C[k + 2], bx = C[k + 3] - ax, by = C[k + 4] - ay, bz = C[k + 5] - az, r = C[k + 6];
    // Quick reject: distance from the middle of the capsule to the ray.
    const mx = ax + bx / 2 - ox, my = ay + by / 2 - oy, mz = az + bz / 2 - oz, R = C[k + 7], md = (mx * dx + my * dy + mz * dz) / dd, qx = mx - md * dx, qy = my - md * dy, qz = mz - md * dz;
    if (qx * qx + qy * qy + qz * qz > R * R) return Infinity;
    const oax = ox - ax, oay = oy - ay, oaz = oz - az, baba = bx * bx + by * by + bz * bz, bard = bx * dx + by * dy + bz * dz, baoa = bx * oax + by * oay + bz * oaz, rdoa = dx * oax + dy * oay + dz * oaz, oaoa = oax * oax + oay * oay + oaz * oaz;
    const a = baba * dd - bard * bard, b = baba * rdoa - baoa * bard, c = baba * oaoa - baoa * baoa - r * r * baba;
    let h = b * b - a * c;
    if (h < 0) return Infinity;
    if (a > 1e-12) { const t = (-b - Math.sqrt(h)) / a, y = baoa + t * bard; if (y > 0 && y < baba) return t > 0 ? t : Infinity; }
    let best = Infinity;
    for (const [px, py, pz] of [[oax, oay, oaz], [oax - bx, oay - by, oaz - bz]]) { const bq = dx * px + dy * py + dz * pz, cq = px * px + py * py + pz * pz - r * r; h = bq * bq - dd * cq; if (h > 0) { const t = (-bq - Math.sqrt(h)) / dd; if (t > 0 && t < best) best = t; } }
    return best;
  }

  /* ---------------- the task, sampled ---------------- */
  /** Points on the surface of boxes and cylinders, local frame: [x, y, z, nx, ny, nz, area]. */
  function surface(parts, step, max) {
    const out = [];
    for (const b of parts) {
      const [dx, dy, dz] = b.d, c = Math.cos(b.yaw || 0), s = Math.sin(b.yaw || 0), put = (l, n, a) => out.push([b.p[0] + c * l[0] - s * l[1], b.p[1] + s * l[0] + c * l[1], b.p[2] + l[2], c * n[0] - s * n[1], s * n[0] + c * n[1], n[2], a]);
      const grid = (u, v, fn) => { const nu = Math.min(max, Math.max(1, Math.round(u / step))), nv = Math.min(max, Math.max(1, Math.round(v / step))); for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) fn(((i + 0.5) / nu - 0.5) * u, ((j + 0.5) / nv - 0.5) * v, (u * v) / nu / nv); };
      if (b.s === "cyl") {
        const r = dx / 2, na = 8;
        grid(1, dz, (_, z, a) => { for (let i = 0; i < na; i++) { const w = (2 * Math.PI * (i + 0.5)) / na, n = [Math.cos(w), Math.sin(w), 0]; put([r * n[0], r * n[1], z], n, (a * 2 * Math.PI * r) / na); } });
        for (const q of [1, -1]) for (let i = 0; i < 4; i++) { const w = (Math.PI * (i + 0.5)) / 2; put([r * 0.6 * Math.cos(w), r * 0.6 * Math.sin(w), (q * dz) / 2], [0, 0, q], (Math.PI * r * r) / 4); }
      } else for (const q of [1, -1]) {
        grid(dy, dz, (y, z, a) => put([(q * dx) / 2, y, z], [q, 0, 0], a)); grid(dx, dz, (x, z, a) => put([x, (q * dy) / 2, z], [0, q, 0], a)); grid(dx, dy, (x, y, a) => put([x, y, (q * dz) / 2], [0, 0, q], a));
      }
    }
    return out;
  }

  /** Pose everything at every sampling time once. Cameras can then move without touching the motion again. */
  function bake(motion, world, hz, offsetMs) {
    const body = motion.body, model = body.model, sm = model.samples, S = sm.vertex.length, V = decode(model), n = Math.floor(motion.duration * hz) + 1, shift = (offsetMs || 0) / 1000;
    const things = [...world.objects.map((o) => ({ id: o.id, label: o.label, parts: o.parts, size: o.size, cart: false })), ...world.carts.map((c) => ({ id: c.id, label: c.label, parts: c.parts, cart: true }))];
    for (const o of things) { o.pts = surface(o.parts, o.cart ? 0.12 : 0.06, 4); o.near = surface(o.cart ? o.parts.filter((p) => p.grip) : o.parts, 0.035, 14); }
    const caps = model.capsules, C = caps.length, F = {
      n, hz, dt: 1 / hz, S, C, things, offset: shift, t: new Float32Array(n), pos: new Float32Array(n * S * 3), nor: new Float32Array(n * S * 3), caps: new Float64Array(n * C * 8), capSeg: Uint8Array.from(caps, (c) => c.seg),
      seg: Uint8Array.from(sm.segment), area: Float32Array.from(sm.area_cm2), mounts: { head: new Float64Array(n * 12), hand_l: new Float64Array(n * 12), hand_r: new Float64Array(n * 12), umi_l: new Float64Array(n * 12), umi_r: new Float64Array(n * 12) },
      thing: new Float32Array(n * things.length * 4), focus: new Int8Array(n).fill(-1), hold: new Int8Array(n * 2).fill(-1), palm: new Float32Array(n * 6), root: new Float32Array(n * 3),
    };
    const share = new Float64Array(SEG); for (let i = 0; i < S; i++) share[F.seg[i]] += F.area[i];
    const total = share.reduce((a, b) => a + b, 0); F.share = share.map((a) => a / total);
    const index = Object.fromEntries(things.map((o, i) => [o.id, i])), M = body.M, k = body.k;
    for (let f = 0; f < n; f++) {
      const t = f / hz, a = motion.solve(Math.min(motion.duration, Math.max(0, t + shift)));
      F.t[f] = t; F.root.set([a.root.x, a.root.y, a.root.yaw], 3 * f);
      for (let i = 0; i < S; i++) {
        const v = V[i], q = (f * S + i) * 3; let x = 0, y = 0, z = 0, nx = 0, ny = 0, nz = 0;
        for (let b = 0; b < 4; b++) { const w = v.w[b]; if (!w) continue; const j = 12 * v.b[b], [px, py, pz] = v.p, [mx, my, mz] = v.n; x += w * (M[j] * px + M[j + 1] * py + M[j + 2] * pz + M[j + 3]); y += w * (M[j + 4] * px + M[j + 5] * py + M[j + 6] * pz + M[j + 7]); z += w * (M[j + 8] * px + M[j + 9] * py + M[j + 10] * pz + M[j + 11]); nx += w * (M[j] * mx + M[j + 1] * my + M[j + 2] * mz); ny += w * (M[j + 4] * mx + M[j + 5] * my + M[j + 6] * mz); nz += w * (M[j + 8] * mx + M[j + 9] * my + M[j + 10] * mz); }
        const l = Math.hypot(nx, ny, nz) || 1; F.pos[q] = x; F.pos[q + 1] = y; F.pos[q + 2] = z; F.nor[q] = nx / l; F.nor[q + 1] = ny / l; F.nor[q + 2] = nz / l;
      }
      caps.forEach((c, i) => { const A = body.point(c.bone, c.a), Bq = body.point(c.bone, c.b), r = c.r * k; F.caps.set([...A, ...Bq, r, Math.hypot(Bq[0] - A[0], Bq[1] - A[1], Bq[2] - A[2]) / 2 + r], (f * C + i) * 8); });
      for (const m in F.mounts) F.mounts[m].set(mountFrame(body, m, a.reach), f * 12);
      things.forEach((o, i) => { const p = o.cart ? motion.cartAt(o.id, t + shift) : motion.objectAt(o.id, t + shift); F.thing.set([p.p[0], p.p[1], p.p[2], p.yaw], (f * things.length + i) * 4); });
      const now = motion.touching(t + shift);
      for (const c of now) { const s = c.side === "l" ? 0 : 1; F.hold[2 * f + s] = index[c.id] == null ? -2 : index[c.id]; F.palm.set(a.reach.hands[c.side].palm, 6 * f + 3 * s); }
      // The target is what the hands touch, else what the current or next step is about.
      const held = now.map((c) => index[c.id]).find((i) => i != null), at = motion.phaseAt(t + shift), later = motion.phases.slice(at).find((p) => index[p.object] != null);
      F.focus[f] = held != null ? held : later ? index[later.object] : -1;
    }
    return F;
  }
  let cached = null;
  function decode(model) {
    if (cached && cached.model === model) return cached.list;
    const raw = (s) => { if (typeof Buffer !== "undefined") { const b = Buffer.from(s, "base64"); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); } const b = atob(s), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a.buffer; };
    const m = model.mesh, P = new Int16Array(raw(m.position)), N = new Int8Array(raw(m.normal)), B = new Uint8Array(raw(m.bone)), W = new Uint8Array(raw(m.weight));
    const list = model.samples.vertex.map((i) => ({ p: [0, 1, 2].map((a) => P[3 * i + a] * m.position_unit_m), n: [0, 1, 2].map((a) => N[3 * i + a] / 127), b: [0, 1, 2, 3].map((a) => B[4 * i + a]), w: [0, 1, 2, 3].map((a) => W[4 * i + a] / 255) }));
    cached = { model, list };
    return list;
  }
  /** Where a body-mounted camera sits: x along the view, z up. Twelve numbers, rotation (row-major) then position. */
  function mountFrame(body, mount, reach) {
    if (mount === "head") return [...body.R[body.id.head], ...body.P[body.id.head]];
    const s = mount.slice(-1), h = reach.hands[s], f = h.f, wrist = mount.startsWith("hand");
    const up = wrist ? h.n.map((x) => -x) : body.heading(body.id[`hand_${s}`], s === "l" ? body.model.bind.across : [body.model.bind.across[0], -body.model.bind.across[1], body.model.bind.across[2]]);
    const d = up[0] * f[0] + up[1] * f[1] + up[2] * f[2], z0 = up.map((x, i) => x - d * f[i]), l = Math.hypot(...z0), z = z0.map((x) => x / l), y = [z[1] * f[2] - z[2] * f[1], z[2] * f[0] - z[0] * f[2], z[0] * f[1] - z[1] * f[0]];
    const o = wrist ? h.wrist : h.palm;
    return [f[0], y[0], z[0], f[1], y[1], z[1], f[2], y[2], z[2], ...o];
  }

  /* ---------------- one camera ---------------- */
  const framePose = (cam, F, f) => camera.pose(cam, cam.mount === "world" ? null : F.mounts[cam.mount].subarray(12 * f, 12 * f + 12));
  /** Generator, so the page stays responsive. Result: per frame and target the shares visible / blocked by the scene /
   *  blocked by the person or the load / outside the picture (they add up to 1), pixel sizes and the main blocker.
   *  clash names what the lens itself is inside of. raw estimates how many pixels of the body are visible, behind the scene, behind the load and behind the body itself. */
  function* analyse(cam, F, S, every) {
    const { n, C, things } = F, N = things.length, R = { n, share: new Float32Array(n * T * 4), px: new Float32Array(n * 4), blame: new Int16Array(n * T).fill(-1), raw: new Float32Array(n * 4), clash: new Int16Array(n).fill(-1), rays: 0 };
    const tanH = Math.tan((cam.hfov * Math.PI) / 360), tanV = (tanH * cam.resolution[1]) / cam.resolution[0], fpx = camera.focalPx(cam), stat = S.owners.length, V = stat + N + 1, votes = new Float64Array(V * 4), dyn = [], lane = (g) => (g === HAND_L ? 1 : g === HAND_R ? 2 : g === OBJECT ? 3 : 0), still = cam.mount === "world" ? camera.pose(cam) : null;
    // Moving boxes: one list per thing, placed per frame.
    const local = things.map((o) => o.parts), prim = new Float64Array(local.reduce((s, p) => s + p.length, 0) * 10), boxes = [];
    let at = 0; local.forEach((parts, i) => parts.forEach((b) => { boxes.push({ b, i, k: at }); at += 10; }));
    const bounds = new Float64Array(4);
    for (let f = 0; f < n; f++) {
      const { o, f: fw, l: lf, u: up } = still || framePose(cam, F, f), [ox, oy, oz] = o;
      for (const { b, i, k } of boxes) { const q = (f * N + i) * 4, yaw = F.thing[q + 3], c = Math.cos(yaw), s = Math.sin(yaw), a = yaw + b.yaw; prim[k] = F.thing[q] + c * b.p[0] - s * b.p[1]; prim[k + 1] = F.thing[q + 1] + s * b.p[0] + c * b.p[1]; prim[k + 2] = F.thing[q + 2] + b.p[2]; prim[k + 3] = b.d[0] / 2; prim[k + 4] = b.d[1] / 2; prim[k + 5] = b.d[2] / 2; prim[k + 6] = Math.cos(a); prim[k + 7] = Math.sin(a); prim[k + 8] = b.s === "cyl" ? 1 : 0; }
      dyn.length = 0; for (const e of boxes) dyn.push(e);
      let inside = castStatic(S, ox, oy, oz, 1, 0, 0, 1e-9); if (inside < 0) for (const e of boxes) if (hitPrim(prim, e.k, ox, oy, oz, 1, 0, 0) === 0) { inside = stat + e.i; break; }
      R.clash[f] = inside;
      const W = new Float64Array(T * 5), size = (slot) => { R.px[4 * f + slot] = bounds[2] > bounds[0] ? Math.sqrt((bounds[2] - bounds[0]) * (bounds[3] - bounds[1])) : 0; };
      /** Who blocks: the body as a whole, each hand and the object are counted apart. */
      const vote = (g, who, w, own) => { if (g === CONTACT) return; if (g < SEG && !own) votes[who] += w; const q = lane(g); if (q) votes[q * V + who] += w; };
      /** Classify one surface point: 0 visible, 1 scene, 2 person or load, 3 out of the picture. own = body segment (-1 for things), thing = its index or -1. */
      const look = (x, y, z, nx, ny, nz, weight, target, own, thing, measure) => {
        const dx = x - ox, dy = y - oy, dz = z - oz, depth = dx * fw[0] + dy * fw[1] + dz * fw[2], a = dx * lf[0] + dy * lf[1] + dz * lf[2], b = dx * up[0] + dy * up[1] + dz * up[2];
        const inside = depth >= cam.near && depth <= cam.far && Math.abs(a) <= depth * tanH && Math.abs(b) <= depth * tanV;
        if (measure && inside) { const u = (-fpx * a) / depth, v = (-fpx * b) / depth; if (u < bounds[0]) bounds[0] = u; if (v < bounds[1]) bounds[1] = v; if (u > bounds[2]) bounds[2] = u; if (v > bounds[3]) bounds[3] = v; }
        const dd = dx * dx + dy * dy + dz * dz, len = Math.sqrt(dd), facing = -(nx * dx + ny * dy + nz * dz) / len;
        if (facing < GRAZE) return;
        const w = weight * facing, row = target * 5;
        W[row + 4] += w;
        if (!inside) { W[row + 3] += w; return; }
        const sum = (j) => { if (target < SEG) R.raw[4 * f + j] += (w * 1e-4 * fpx * fpx * len) / (depth * depth * depth); };
        R.rays++;
        let who = castStatic(S, ox, oy, oz, dx, dy, dz, 1 - 0.012 / len);
        if (who >= 0) { W[row + 1] += w; vote(target, who, w); sum(1); return; }
        const lim = 1 - 0.012 / len;
        for (const e of dyn) if (hitPrim(prim, e.k, ox, oy, oz, dx, dy, dz) < (e.i === thing ? 1 - 0.03 / len : lim)) { W[row + 2] += w; vote(target, stat + e.i, w); sum(2); return; }
        for (let c = 0, k = f * C * 8; c < C; c++, k += 8) if (hitCapsule(F.caps, k, ox, oy, oz, dx, dy, dz, dd) < 1 - (F.capSeg[c] === own ? 0.07 : 0.022) / len) { W[row + 2] += w; if (target >= SEG || lane(target)) vote(target, stat + N, w, true); sum(3); return; }
        W[row] += w; sum(0);
      };
      const open = () => { bounds[0] = bounds[1] = Infinity; bounds[2] = bounds[3] = -Infinity; };
      votes.fill(0);
      // Body, segment by segment. Hands are measured on their own, the whole body over everything.
      let lo0 = Infinity, lo1 = Infinity, hi0 = -Infinity, hi1 = -Infinity;
      for (let i = 0, q = f * F.S * 3, g = -1; i <= F.S; i++, q += 3) {
        const s = i < F.S ? F.seg[i] : 99;
        if (s !== g) { if (g === HAND_L) size(0); if (g === HAND_R) size(1); lo0 = Math.min(lo0, bounds[0]); lo1 = Math.min(lo1, bounds[1]); hi0 = Math.max(hi0, bounds[2]); hi1 = Math.max(hi1, bounds[3]); open(); g = s; if (i === F.S) break; }
        look(F.pos[q], F.pos[q + 1], F.pos[q + 2], F.nor[q], F.nor[q + 1], F.nor[q + 2], F.area[i], s, s, -1, true);
      }
      R.px[4 * f + 3] = hi0 > lo0 ? Math.max(hi0 - lo0, hi1 - lo1) : 0;
      const each = (i, pts, target, measure, center) => { const q = (f * N + i) * 4, c = Math.cos(F.thing[q + 3]), s = Math.sin(F.thing[q + 3]); for (const p of pts) { const x = F.thing[q] + c * p[0] - s * p[1], y = F.thing[q + 1] + s * p[0] + c * p[1], z = F.thing[q + 2] + p[2]; if (center && (x - center[0]) ** 2 + (y - center[1]) ** 2 + (z - center[2]) ** 2 > 0.0169) continue; look(x, y, z, c * p[3] - s * p[4], s * p[3] + c * p[4], p[5], p[6] * 1e4, target, -1, i, measure); } };
      open(); if (F.focus[f] >= 0) { each(F.focus[f], things[F.focus[f]].pts, OBJECT, true); size(2); }
      // Contact zone: hand surface plus object surface within 13 cm of the palm.
      for (const side of [0, 1]) {
        const h = F.hold[2 * f + side]; if (h === -1) continue;
        const seg = side ? HAND_R : HAND_L, palm = [F.palm[6 * f + 3 * side], F.palm[6 * f + 3 * side + 1], F.palm[6 * f + 3 * side + 2]];
        for (let i = 0, q = f * F.S * 3; i < F.S; i++, q += 3) if (F.seg[i] === seg) look(F.pos[q], F.pos[q + 1], F.pos[q + 2], F.nor[q], F.nor[q + 1], F.nor[q + 2], F.area[i], CONTACT, seg, -1, false);
        if (h >= 0) each(h, things[h].near, CONTACT, false, palm);
      }
      [0, HAND_L, HAND_R, OBJECT].forEach((g, q) => { let top = 0, by = -1; for (let i = 0; i < V; i++) if (votes[q * V + i] > top) { top = votes[q * V + i]; by = i; } R.blame[f * T + g] = by; });
      for (let g = 0; g < T; g++) { const w = W[5 * g + 4], q = (f * T + g) * 4; if (w > 0) for (let j = 0; j < 4; j++) R.share[q + j] = W[5 * g + j] / w; else R.share[q + 2] = 1; }
      if (every && f % every === every - 1) yield f / n;
    }
    return R;
  }
  /** The same frames with nobody and nothing around, to tell self-occlusion apart. */
  const NOTHING = { prim: new Float64Array(0), node: new Float64Array(0), link: new Int32Array(0), owners: [], count: 0 };
  const bareFrames = (F) => ({ ...F, things: [], thing: new Float32Array(0), focus: new Int8Array(F.n).fill(-1), hold: new Int8Array(2 * F.n).fill(-1) });
  /** Name behind a blocker index: furniture, load, or the person. */
  const nameOf = (i, F, S) => (i < 0 ? "" : i < S.owners.length ? S.owners[i].label : i < S.owners.length + F.things.length ? F.things[i - S.owners.length].label : "人体自身");
  /** How long the lens of one camera is inside something: [{ label, s }]. On site the mount would hit it there. */
  function clashes(r, F, S) { const sum = {}; for (const i of r.clash) if (i >= 0) sum[i] = (sum[i] || 0) + F.dt; return Object.entries(sum).sort((a, b) => b[1] - a[1]).map(([i, s]) => ({ label: nameOf(Number(i), F, S), s })); }
  /** Run a generator to its end. */
  const finish = (g) => { let r = g.next(); while (!r.done) r = g.next(); return r.value; };

  /* ---------------- a whole plan ---------------- */
  const TARGETS = { body: "人体", hand_l: "左手", hand_r: "右手", object: "目标物体" };
  /** Join the cameras of a plan. Every body segment counts with its best camera, so adding one never lowers the result.
   *  What no camera sees is "out" as far as it lies outside every picture, and "occluded" when some picture has it but something is in front. */
  function combine(results, F, gates, S) {
    const { n, dt } = F, e = gates.effective, C = results.length, series = {}, mean = {}, names = ["body", "hand_l", "hand_r", "object", "contact"];
    const make = () => new Float32Array(n).fill(NaN);
    for (const k of names) series[k] = { vis: make(), occ: make(), out: make(), small: make(), cams: make() };
    const blame = Object.fromEntries(names.map((k) => [k, new Int16Array(n).fill(-1)])), pxHand = [], pxObj = [], pxBody = [];
    const unit = [0, 0, 0, 0, 0, 0];
    /** Target g in frame f over all cameras: [visible, occluded, out, too small, number of cameras that see it well, best camera]. */
    function best(f, g, slot, minPx) {
      let see = 0, raw = 0, hid = -1, out = 1, many = 0, who = -1, most = 0;
      for (let c = 0; c < C; c++) {
        const r = results[c], q = (f * T + g) * 4, vis = r.share[q], hidden = r.share[q + 1] + r.share[q + 2], eff = r.px[4 * f + slot] >= minPx ? vis : 0;
        if (eff >= e.segment_visible_min) many++;
        if (who < 0 || eff > see || (eff === see && (vis > raw || (vis === raw && hidden > hid)))) { see = eff; raw = vis; hid = hidden; who = c; }
        most = Math.max(most, vis); out = Math.min(out, r.share[q + 3]);
      }
      unit[0] = see; unit[3] = most - see; unit[2] = Math.min(out, 1 - most); unit[1] = Math.max(0, 1 - most - unit[2]); unit[4] = many; unit[5] = who;
    }
    const put = (k, f) => { const s = series[k]; s.vis[f] = unit[0]; s.occ[f] = unit[1]; s.out[f] = unit[2]; s.small[f] = unit[3]; s.cams[f] = unit[4] >= 2 ? 1 : 0; };
    let touch = 0, good = 0;
    for (let f = 0; f < n; f++) {
      let v = 0, o = 0, u = 0, s = 0, m = 0, lead = -1, leadV = -1, leadO = -1;
      for (let g = 0; g < SEG; g++) { best(f, g, 3, e.body_px_min); const w = F.share[g]; v += w * unit[0]; o += w * unit[1]; u += w * unit[2]; s += w * unit[3]; m += w * (unit[4] >= 2 ? 1 : 0); }
      for (let c = 0; c < C; c++) { let a = 0, h = 0; for (let g = 0; g < SEG; g++) { const q = (f * T + g) * 4, x = results[c].share; a += F.share[g] * x[q]; h += F.share[g] * (x[q + 1] + x[q + 2]); } if (a > leadV || (a === leadV && h > leadO)) { leadV = a; leadO = h; lead = c; } }
      const B = series.body; B.vis[f] = v; B.occ[f] = o; B.out[f] = u; B.small[f] = s; B.cams[f] = m;
      blame.body[f] = lead < 0 ? -1 : results[lead].blame[f * T];
      best(f, HAND_L, 0, e.hand_px_min); put("hand_l", f); if (unit[5] >= 0) { pxHand.push(results[unit[5]].px[4 * f]); blame.hand_l[f] = results[unit[5]].blame[f * T + HAND_L]; }
      best(f, HAND_R, 1, e.hand_px_min); put("hand_r", f); if (unit[5] >= 0) { pxHand.push(results[unit[5]].px[4 * f + 1]); blame.hand_r[f] = results[unit[5]].blame[f * T + HAND_R]; }
      if (lead >= 0) pxBody.push(results[lead].px[4 * f + 3]);
      if (F.focus[f] >= 0) { best(f, OBJECT, 2, e.object_px_min); put("object", f); if (unit[5] >= 0) { pxObj.push(results[unit[5]].px[4 * f + 2]); blame.object[f] = results[unit[5]].blame[f * T + OBJECT]; } }
      const l = F.hold[2 * f] !== -1, r = F.hold[2 * f + 1] !== -1;
      if (l || r) { touch++; best(f, CONTACT, l ? 0 : 1, e.hand_px_min); put("contact", f); if (unit[0] >= e.interaction_visible_min) good++; }
    }
    for (const k of names) { mean[k] = {}; for (const j of ["vis", "occ", "out", "small", "cams"]) { let a = 0, c = 0; for (const x of series[k][j]) if (x === x) { a += x; c++; } mean[k][j] = c ? a / c : null; } }
    const pct = (a, q) => (a.length ? a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))] : null);
    const events = findEvents(series, blame, F, gates, S), seconds = (kind) => events.filter((x) => x.kind === kind && x.target === "body").reduce((a, x) => a + x.t1 - x.t0, 0);
    return {
      cameras: C, body: mean.body, hand_l: mean.hand_l, hand_r: mean.hand_r, object: mean.object, contact: mean.contact, hands: (mean.hand_l.vis + mean.hand_r.vis) / 2, multi_view: mean.body.cams,
      occluded_s: seconds("occlusion"), out_s: seconds("out"), touch_s: touch * dt, touch_ok_s: good * dt, px: { hand: pct(pxHand, 0.5), hand_low: pct(pxHand, 0.1), object: pct(pxObj, 0.5), object_low: pct(pxObj, 0.1), body: pct(pxBody, 0.5) }, series, events, hz: F.hz, frames: n,
    };
  }
  /** Stretches in which a target is blocked or outside the picture in every camera of the plan. */
  function findEvents(series, blame, F, gates, S) {
    const out = [], g = gates.events, label = (i) => (S ? nameOf(i, F, S) || null : null);
    for (const target of Object.keys(TARGETS)) for (const [kind, key] of [["occlusion", "occ"], ["out", "out"]]) {
      const x = series[target][key];
      for (let f = 0, a = -1, peak = 0, votes = {}; f <= F.n; f++) {
        const on = f < F.n && x[f] >= g.ratio_min;
        if (on) { if (a < 0) { a = f; peak = 0; votes = {}; } peak = Math.max(peak, x[f]); const b = blame[target][f]; if (b >= 0) votes[b] = (votes[b] || 0) + 1; } else if (a >= 0) {
          const t0 = F.t[a], t1 = f < F.n ? F.t[f] : F.t[F.n - 1] + F.dt;
          if (t1 - t0 >= g.duration_min_s - 1e-6) { const top = Object.entries(votes).sort((p, q) => q[1] - p[1] || p[0] - q[0])[0]; out.push({ kind, target, t0, t1, peak, by: kind === "occlusion" && top ? label(Number(top[0])) : null }); }
          a = -1;
        }
      }
    }
    return out.sort((p, q) => p.t0 - q.t0 || p.t1 - q.t1);
  }

  /* ---------------- ground coverage ---------------- */
  const RING = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]), HEIGHTS = [[0.12, 0.09], [0.45, 0.10], [0.80, 0.15], [1.10, 0.17], [1.35, 0.17], [1.60, 0.10]];
  /** Share of a standing stand-in (six rings of eight points) that a fixed camera sees at (x, y). */
  function standing(cam, P, S, x, y) {
    const tanH = Math.tan((cam.hfov * Math.PI) / 360), tanV = (tanH * cam.resolution[1]) / cam.resolution[0], [ox, oy, oz] = P.o; let see = 0, all = 0;
    for (const [z, r] of HEIGHTS) for (const [c, s] of RING) {
      const dx = x + r * c - ox, dy = y + r * s - oy, dz = z - oz, len = Math.hypot(dx, dy, dz), facing = -(c * dx + s * dy) / len; if (facing < GRAZE) continue;
      const w = facing, d = dx * P.f[0] + dy * P.f[1] + dz * P.f[2]; all += w;
      if (d < cam.near || d > cam.far || Math.abs(dx * P.l[0] + dy * P.l[1] + dz * P.l[2]) > d * tanH || Math.abs(dx * P.u[0] + dy * P.u[1] + dz * P.u[2]) > d * tanV) continue;
      if (castStatic(S, ox, oy, oz, dx, dy, dz, 1 - 0.01 / len) < 0) see += w;
    }
    return all ? see / all : 0;
  }
  const gridOf = (world, g) => { const [x0, y0, x1, y1] = world.size; return { x0, y0, cell: g.cell_m, nx: Math.round((x1 - x0) / g.cell_m), ny: Math.round((y1 - y0) / g.cell_m) }; };
  /** One fixed camera over the whole floor: visible share per cell, NaN where furniture stands. */
  function* groundShare(cam, world, S, gates) {
    const G = gridOf(world, gates.coverage_map), P = camera.pose(cam), out = new Float32Array(G.nx * G.ny).fill(NaN);
    for (let j = 0; j < G.ny; j++) {
      for (let i = 0; i < G.nx; i++) { const x = G.x0 + (i + 0.5) * G.cell, y = G.y0 + (j + 0.5) * G.cell; if (!world.blocked(x, y, 0.02)) out[j * G.nx + i] = standing(cam, P, S, x, y); }
      if (j % 4 === 3) yield j / G.ny;
    }
    return out;
  }
  /** Coverage class per floor cell: 2 good from two cameras, 1 partial or one camera, 0 blocked or outside, 255 furniture. */
  function groundMap(shares, world, gates) {
    const G = gridOf(world, gates.coverage_map), cls = new Uint8Array(G.nx * G.ny).fill(255), count = [0, 0, 0];
    for (let k = 0; k < cls.length; k++) {
      if (shares.length ? shares[0][k] !== shares[0][k] : world.blocked(G.x0 + ((k % G.nx) + 0.5) * G.cell, G.y0 + (Math.floor(k / G.nx) + 0.5) * G.cell, 0.02)) continue;
      cls[k] = classify(shares.map((s) => s[k]), gates.coverage_map); count[cls[k]]++;
    }
    return { ...G, cls, count };
  }
  const classify = (v, g) => (v.filter((x) => x >= g.good_min).length >= 2 ? 2 : v.some((x) => x >= g.partial_min) ? 1 : 0);
  /** The same three classes along the real task, from the body visibility of the fixed cameras. */
  function pathClasses(results, cams, F, gates) {
    const out = new Uint8Array(F.n), keep = results.filter((_, i) => cams[i].mount === "world");
    for (let f = 0; f < F.n; f++) out[f] = classify(keep.map((r) => { let a = 0; for (let g = 0; g < SEG; g++) a += F.share[g] * r.share[(f * T + g) * 4]; return a; }), gates.coverage_map);
    return out;
  }
  /** One-line verdicts against the customer's limits. */
  function accept(m, gates) {
    const a = gates.acceptance, row = (id, label, value, limit, ok) => ({ id, label, value, limit, ok: value != null && ok });
    const items = [row("body", "全身可见率", m.body.vis, a.body_min, m.body.vis >= a.body_min), row("hands", "双手有效可见率", m.hands, a.hands_min, m.hands >= a.hands_min), row("contact", "手物交互可见率", m.contact.vis, a.interaction_min, m.contact.vis >= a.interaction_min), row("multi_view", "多机位覆盖率", m.multi_view, a.multi_view_min, m.multi_view >= a.multi_view_min), row("out", "人体出画时间", m.out_s, a.out_of_frame_s_max, m.out_s <= a.out_of_frame_s_max)];
    return { items, ok: items.every((x) => x.ok) };
  }
  return { NOTHING, bareFrames, occluders, castStatic, hitPrim, hitCapsule, surface, bake, analyse, finish, combine, clashes, nameOf, groundShare, groundMap, standing, classify, pathClasses, accept, framePose, mountFrame, SEG, OBJECT, CONTACT, T, HAND_L, HAND_R, TARGETS };
});
