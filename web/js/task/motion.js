/* Task -> motion. compile() turns a list of steps into a timeline, at(t) returns the pose for any time.
 * Kinematic and deterministic: feet are planted first and never slide, legs and arms follow by inverse kinematics,
 * and carried objects drive the hands. No motion capture and no physics. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports, api = node ? factory(require("./body.js"), require("./route.js")) : factory(root.EDL.body, root.EDL.route);
  if (node) module.exports = api;
  else (root.EDL = root.EDL || {}).taskMotion = api;
})(typeof self !== "undefined" ? self : this, function (body3, router) {
  "use strict";
  const { v, m } = body3, DEG = Math.PI / 180, { clamp, lerp } = v;
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), ease = (u) => { u = clamp(u, 0, 1); return u * u * u * (10 + u * (6 * u - 15)); };
  const ramp = (a, b, x) => { const u = clamp((x - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
  const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
  const turn = (p, a) => { const c = Math.cos(a), s = Math.sin(a); return [c * p[0] - s * p[1], s * p[0] + c * p[1], p[2] || 0]; };
  /** Pose (p, yaw) followed by a local pose. */
  const chain = (A, b) => ({ p: v.add(A.p, turn(b.p, A.yaw)), yaw: A.yaw + (b.yaw || 0) });
  const inside = (A, w) => ({ p: turn(v.sub(w.p, A.p), -A.yaw), yaw: w.yaw - A.yaw });

  const LABEL = { walk: "行走", turn: "转身", pick: "取物", place: "放下", work: "操作", hold: "抓住推车", release: "松开推车", squat: "蹲下", bend: "弯腰", stand: "起身", reach: "伸手", wait: "等待" };
  const SPEED = { free: 1.15, carry: 0.95, push: 0.85 };          // m/s
  const STEP_TIME = 0.38;                                          // one step while turning or shifting on the spot, s

  /** A value that holds between keys and blends from one key to the next. */
  class Track {
    constructor(value) { this.keys = [{ t: -1, until: 0, value }]; }
    get last() { return this.keys[this.keys.length - 1]; }
    to(value, t0, t1, via) { const l = this.last; l.until = Math.max(t0, l.t); this.keys.push({ t: Math.max(t1, l.until + 1e-3), until: Infinity, value, via }); }
    at(t) {
      let a = 0, b = this.keys.length - 1;
      while (a < b) { const c = (a + b + 1) >> 1; if (this.keys[c].t <= t) a = c; else b = c - 1; }
      const k = this.keys[a], n = this.keys[a + 1];
      return !n || t <= k.until ? { a: k.value, u: 0 } : { a: k.value, b: n.value, u: ease((t - k.until) / (n.t - k.until)), via: n.via };
    }
  }

  function compile({ body, task, scene, tools }) {
    const K = body.k, HIPW = 0.100 * K, WALKW = 0.062 * K, SOLE = body.ankle, warnings = [], warn = (text) => warnings.push({ step: phases.length - 1, text });
    const start = task.start || { x: 0, y: 0, yaw: 0 };
    const TOOL = { l: tools && tools.l ? 0.126 : 0, r: tools && tools.r ? 0.126 : 0 };      // palm to fingertip centre of a handheld gripper, m
    const st = { x: start.x, y: start.y, yaw: start.yaw, t: 0, l: null, r: null, cart: null, last: "l" };
    const segs = [], plants = { l: [], r: [] }, sg = { l: 1, r: -1 }, other = { l: "r", r: "l" };
    const foot = (x, y, yaw, side, w, t0, amp) => { const o = turn([0, sg[side] * w, 0], yaw); return { x: x + o[0], y: y + o[1], yaw: yaw + sg[side] * 0.09, t0, t1: Infinity, amp }; };
    for (const s of ["l", "r"]) plants[s].push(foot(st.x, st.y, st.yaw, s, HIPW, -1, 0));

    const posture = new Track({ drop: 0, pitch: 0, shift: 0 }), look = new Track(null), hand = { l: new Track(null), r: new Track(null) };
    const objects = {}, carts = {}, contacts = [], phases = [], route = [[st.x, st.y, 0]];
    const cartAt = (id, t) => blend(carts[id].at(t), t), objectAt = (id, t) => blend(objects[id].track.at(t), t);
    function blend(k, t) {
      const A = k.a(t);
      if (!k.b) return A;
      const B = k.b(t), C = k.via && k.via(t), u = k.u, w = 1 - u;
      return { p: C ? [0, 1, 2].map((i) => w * w * A.p[i] + 2 * u * w * C[i] + u * u * B.p[i]) : lerp(A.p, B.p, u), yaw: A.yaw + wrap(B.yaw - A.yaw) * u };
    }
    for (const c of scene.carts || []) { const P = { p: [c.p[0], c.p[1], 0], yaw: c.yaw || 0 }; carts[c.id] = new Track(() => P); }
    /** World pose of a named place at time t; places on a cart move with it. */
    const placePose = (pl, t) => {
      if (pl.cart) return chain(cartAt(pl.cart, t), pl);
      if (pl.inside) { const w = objectAt(pl.inside, t); return chain({ p: [w.p[0], w.p[1], w.p[2] - objects[pl.inside].spec.size[2] / 2], yaw: w.yaw }, pl); }
      return { p: pl.p, yaw: pl.yaw || 0 };
    };
    const seat = (pl, o, yawOff) => (t) => { const P = placePose(pl, t); return { p: [P.p[0], P.p[1], P.p[2] + o.size[2] / 2], yaw: P.yaw + (yawOff || 0) }; };
    for (const o of scene.objects || []) {
      const pl = scene.places[o.place];
      objects[o.id] = { spec: o, place: o.place, track: new Track(seat(pl, o, 0)), off: 0 };
    }

    /* ---------------- obstacles ---------------- */
    const fixed = scene.blocked || (() => null);
    /** Name of what is in the way within r of (x, y): furniture, a parked cart, or something on the floor. */
    function obstacle(x, y, r, skip) {
      const hit = fixed(x, y, r);
      if (hit) return hit;
      const near = (P, hx, hy) => { const q = turn([x - P.p[0], y - P.p[1], 0], -P.yaw); return Math.hypot(Math.max(Math.abs(q[0]) - hx, 0), Math.max(Math.abs(q[1]) - hy, 0)) < r; };
      for (const c of scene.carts || []) if (c.id !== st.cart && c.id !== skip && near(cartAt(c.id, st.t), c.length / 2, (c.width || 0.6) / 2)) return c.label;
      for (const id in objects) { const o = objects[id], z = o.spec.size; if (o.place && id !== skip) { const P = objectAt(id, st.t); if (P.p[2] - z[2] / 2 < 0.10 && near(P, z[0] / 2, z[1] / 2)) return o.spec.label; } }
      return null;
    }
    /** Way points with detours around obstacles added. Standing close to furniture is fine at both ends. */
    function detour(points) {
      const out = [];
      let a = [st.x, st.y];
      for (const b of points) {
        const s = a, free = (x, y) => { const e = Math.min(Math.hypot(x - s[0], y - s[1]), Math.hypot(x - b[0], y - b[1])); return !obstacle(x, y, e < 0.45 ? 0.12 : 0.25); };
        out.push(...((scene.size && router.plan(a, b, scene.size, free)) || [b])); a = b;
      }
      return out;
    }

    /* ---------------- where the feet go ---------------- */
    function rootAt(t) {
      let a = 0, b = segs.length - 1;
      if (b < 0 || t < segs[0].t0) return { x: start.x, y: start.y, yaw: start.yaw, v: 0, g: 0, h: 0 };
      while (a < b) { const c = (a + b + 1) >> 1; if (segs[c].t0 <= t) a = c; else b = c - 1; }
      return segs[a].at(Math.min(t, segs[a].t1));
    }
    function step(side, p) { const list = plants[side], prev = list[list.length - 1]; prev.t1 = p.lift; list.push(p); st.last = side; }

    /** Shift and turn on the spot with short steps. */
    function shuffle(x, y, yaw) {
      const dYaw = wrap(yaw - st.yaw), dist = Math.hypot(x - st.x, y - st.y);
      if (Math.abs(dYaw) < 2 * DEG && dist < 0.02) return;
      const n = 1 + Math.max(Math.ceil(Math.abs(dYaw) / (46 * DEG)), Math.ceil(dist / 0.34)), A = { ...st }, t0 = st.t, t1 = t0 + n * STEP_TIME, to = st.yaw + dYaw;
      const lateral = turn([x - st.x, y - st.y, 0], -st.yaw)[1];
      let side = Math.abs(dYaw) > 0.2 ? (dYaw > 0 ? "l" : "r") : Math.abs(lateral) > 0.05 ? (lateral > 0 ? "l" : "r") : other[st.last];
      for (let j = 1; j <= n; j++) {
        const f = Math.min(1, j / (n - 1)), p = foot(A.x + (x - A.x) * f, A.y + (y - A.y) * f, A.yaw + dYaw * f, side, HIPW, t0 + j * STEP_TIME - 0.03, 0.30);
        p.lift = t0 + (j - 1) * STEP_TIME + 0.03; step(side, p); side = other[side];
      }
      const speed = dist / (t1 - t0);
      segs.push({ t0, t1, at(t) { const u = ease((t - t0) / (t1 - t0)), q = Math.PI * n * u; return { x: A.x + (x - A.x) * u, y: A.y + (y - A.y) * u, yaw: A.yaw + dYaw * u, v: speed * 0.5, g: 0.7 * Math.sin(q), h: 0 }; } });
      Object.assign(st, { x, y, yaw: to, t: t1 }); route.push([x, y, t1]);
    }

    /** Rounded path through way points, sampled every 2 cm. */
    function smoothPath(pts, radius) {
      const out = [pts[0]];
      const line = (a, b) => { const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.02)); for (let i = 1; i <= n; i++) out.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]); };
      let from = pts[0];
      for (let i = 1; i < pts.length - 1; i++) {
        const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]], la = Math.hypot(b[0] - a[0], b[1] - a[1]), lc = Math.hypot(c[0] - b[0], c[1] - b[1]);
        const r = Math.min(radius, la * 0.48, lc * 0.48), p = [b[0] + ((a[0] - b[0]) * r) / la, b[1] + ((a[1] - b[1]) * r) / la], q = [b[0] + ((c[0] - b[0]) * r) / lc, b[1] + ((c[1] - b[1]) * r) / lc];
        line(from, p);
        const n = Math.max(2, Math.round((r * 1.7) / 0.02));
        for (let j = 1; j <= n; j++) { const u = j / n, w = 1 - u; out.push([w * w * p[0] + 2 * u * w * b[0] + u * u * q[0], w * w * p[1] + 2 * u * w * b[1] + u * u * q[1]]); }
        from = q;
      }
      line(from, pts[pts.length - 1]);
      return out;
    }
    function walk(way, face) {
      const points = st.cart ? way : detour(way), pts = [[st.x, st.y]];
      for (const p of points) if (Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 0.12 || (p === points[points.length - 1] && pts.length > 1)) pts.push(p);
      const mode = st.cart ? "push" : st.l || st.r ? "carry" : "free", end = points[points.length - 1];
      const total = pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
      if (!end || total < 0.72) { if (end) shuffle(end[0], end[1], face == null ? st.yaw : face); else if (face != null) shuffle(st.x, st.y, face); return; }
      const first = Math.atan2(pts[1][1] - pts[0][1], pts[1][0] - pts[0][0]);
      if (Math.abs(wrap(first - st.yaw)) > 50 * DEG) shuffle(st.x, st.y, first);
      const P = smoothPath(pts, mode === "push" ? 0.95 : 0.50), n = P.length, S = [0], H = [], V = [], T = [0];
      for (let i = 1; i < n; i++) S.push(S[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
      for (let i = 0; i < n; i++) { const a = P[Math.max(0, i - 6)], b = P[Math.min(n - 1, i + 6)], h = Math.atan2(b[1] - a[1], b[0] - a[0]); H.push(i ? H[i - 1] + wrap(h - H[i - 1]) : st.yaw + wrap(h - st.yaw)); }
      const L = S[n - 1], e0 = st.yaw - H[0], e1 = face == null ? 0 : wrap(face - H[n - 1]), blendEnd = Math.abs(e1) < 50 * DEG ? e1 : 0, zone = Math.min(0.8, L / 2);
      const yawS = H.map((h, i) => h + e0 * (1 - ramp(0, zone, S[i])) + blendEnd * ramp(L - zone, L, S[i])), vmax = SPEED[mode], acc = 1.1;
      for (let i = 0; i < n; i++) { const a = Math.max(0, i - 5), b = Math.min(n - 1, i + 5), k = Math.abs(yawS[b] - yawS[a]) / Math.max(1e-6, S[b] - S[a]); V.push(Math.min(vmax, 1.75 / Math.max(k, 1e-6))); }
      V[0] = V[n - 1] = 0;
      for (let i = 1; i < n; i++) V[i] = Math.min(V[i], Math.sqrt(V[i - 1] ** 2 + 2 * acc * (S[i] - S[i - 1])));
      for (let i = n - 2; i >= 0; i--) V[i] = Math.min(V[i], Math.sqrt(V[i + 1] ** 2 + 2 * acc * (S[i + 1] - S[i])));
      for (let i = 1; i < n; i++) T.push(T[i - 1] + (2 * (S[i] - S[i - 1])) / Math.max(1e-4, V[i] + V[i - 1]));
      const find = (A, x) => { let a = 0, b = n - 2; while (a < b) { const c = (a + b + 1) >> 1; if (A[c] <= x) a = c; else b = c - 1; } return [a, clamp((x - A[a]) / Math.max(1e-9, A[a + 1] - A[a]), 0, 1)]; };
      const mix = (A, [i, u]) => A[i] + (A[i + 1] - A[i]) * u, onPath = (s) => { const k = find(S, clamp(s, 0, L)); return [P[k[0]][0] + (P[k[0] + 1][0] - P[k[0]][0]) * k[1], P[k[0]][1] + (P[k[0] + 1][1] - P[k[0]][1]) * k[1], mix(yawS, k)]; };
      const t0 = st.t, t1 = t0 + T[n - 1], when = (s) => t0 + mix(T, find(S, clamp(s, 0, L)));
      const N = Math.max(1, Math.round(L / (0.62 * K * Math.sqrt(vmax / 1.1)))), d = L / N, amp = clamp(d / (0.62 * K), 0.3, 1);
      let side = other[st.last];
      const s0 = -sg[side];
      for (let k = 1; k <= N + 1; k++) {
        const [x, y, yaw] = onPath(Math.min(L, k * d)), p = foot(x, y, yaw, side, k >= N ? HIPW : WALKW, k > N ? t1 + 0.10 : when((k - 0.6) * d), k > N ? 0.35 : amp);
        p.lift = Math.max(k === 1 ? t0 + 0.02 : 0, when((k - 1.4) * d)); step(side, p); side = other[side];
      }
      segs.push({
        t0, t1, at(t) {
          const k = find(T, t - t0), s = mix(S, k), [x, y, yaw] = onPath(s), q = Math.PI * (s / d);
          return { x, y, yaw, v: V[k[0]] + (V[k[0] + 1] - V[k[0]]) * k[1], g: s0 * Math.cos(q), h: s0 * Math.sin(q) };
        },
      });
      const ahead = (t) => { const [x, y] = onPath(mix(S, find(T, clamp(t - t0, 0, T[n - 1]))) + 1.8), r = rootAt(t), f = turn([1.6, 0, 0], r.yaw); return [x * 0.6 + (r.x + f[0]) * 0.4, y * 0.6 + (r.y + f[1]) * 0.4, 1.15]; };
      look.to(ahead, t0, t0 + 0.4);
      for (let i = 0; i < n; i += 12) route.push([P[i][0], P[i][1], t0 + T[i]]);
      Object.assign(st, { x: end[0], y: end[1], yaw: yawS[n - 1], t: t1 }); route.push([st.x, st.y, t1]);
      if (face != null && Math.abs(wrap(face - st.yaw)) > 3 * DEG) shuffle(st.x, st.y, face); else st.t += 0.10;
      for (let i = 0; i < n; i += 5) { const hit = obstacle(P[i][0], P[i][1], 0.10); if (hit) { warn(`路线穿过“${hit}”`); break; } }
    }

    /* ---------------- posture ---------------- */
    const off = (n) => { const J = body.model.joints, i = body.id[n]; return v.mul(v.sub(J[i].p, J[J[i].parent].p), K); };
    const trunk = [off("lumbar"), off("chest")], girdle = { l: v.add(off("clav_l"), off("upperarm_l")), r: v.add(off("clav_r"), off("upperarm_r")) }, ARM = body.L.upper + body.L.fore;
    const shiftFor = (drop, b) => -(0.17 * Math.sin(b) + 0.26 * drop);
    function shoulder(side, drop, b) {
      const a = [[0.5, trunk[0]], [0.8, trunk[1]], [1, girdle[side]]];
      let p = [shiftFor(drop, b), 0, body.stand * 0.985 - drop];
      for (const [share, o] of a) p = v.add(p, m.mv(m.ry(b * share), o));
      return p;
    }
    /** How far the face (or the peak of a hat) is in front of the standing point. */
    const neck = off("neck"), skull = v.add(off("head"), [0, 0, 0.10 * K]);
    function face(drop, b) {
      let x = shiftFor(drop, b) + 0.14 * K;
      for (const [share, o] of [[0.5, trunk[0]], [0.8, trunk[1]], [1, neck], [1, skull]]) x += m.mv(m.ry(b * share), o)[0];
      return x;
    }
    /** Pick knee bend and trunk pitch so that both hands arrive with bent elbows. wrists are in the standing frame;
     * edge: distance to a shelf front that the head has to stay clear of, or null. */
    function choose(wrists, prefer, edge) {
      let best = null;
      for (let i = 0; i <= 28; i++) for (let j = 0; j <= 27; j++) {
        const drop = i * 0.02 * K, b = j * 0.05;
        let c = 1.6 * drop * drop + 0.30 * b * b + 4 * Math.max(0, b - 0.95) ** 2 + (prefer === "squat" ? 6 * Math.max(0, 0.36 * K - drop) ** 2 : prefer === "bend" ? 8 * drop * drop : 0), far = 0;
        for (const s of ["l", "r"]) if (wrists[s]) { const r = v.len(v.sub(wrists[s], shoulder(s, drop, b))) / ARM; far = Math.max(far, r); c += 60 * Math.max(0, r - 0.88) ** 2 + 6 * Math.max(0, 0.52 - r) ** 2; }
        if (edge != null) c += 90 * Math.max(0, face(drop, b) - edge) ** 2;
        if (!best || c < best.c) best = { c, drop, pitch: b, shift: shiftFor(drop, b), far };
      }
      return best;
    }
    const local = (p, S) => turn(v.sub(p, [S.x, S.y, 0]), -S.yaw);
    const UP = { drop: 0, pitch: 0, shift: 0 };

    /* ---------------- hands on things ---------------- */
    const half = (o, d) => { const c = Math.abs(Math.cos(d)), s = Math.abs(Math.sin(d)); return [(c * o.size[0] + s * o.size[1]) / 2, (s * o.size[0] + c * o.size[1]) / 2, o.size[2] / 2]; };
    /** Grip in the frame "x = facing, origin = object centre". */
    function gripOf(o, d, side, both) {
      const h = half(o, d), s = sg[side];
      if (both) return { p: [-0.12 * h[0], s * h[1], -0.12 * h[2]], f: v.norm([0.90, -s * 0.10, -0.42]), n: [0, -s, 0], curl: 0.12, pole: [-0.35, 0.75, -0.75] };
      if (h[2] < 0.02) return { p: [0, s * 0.01, h[2]], f: v.norm([0.80, 0, -0.60]), n: v.norm([-0.60, 0, -0.80]), curl: 0.30, pole: [-0.4, 0.6, -0.7] };
      if (TOOL[side]) return { p: [-0.93 * TOOL[side], 0, 0.36 * TOOL[side]], f: v.norm([0.93, 0, -0.36]), n: [0, -s, 0], curl: 0.80, pole: [-0.4, 0.5, -0.8] };
      return { p: [0, s * h[1], 0.15 * h[2]], f: v.norm([0.94, -s * 0.30, -0.10]), n: [-0.30, -s * 0.94, 0], curl: clamp(1.05 - 9 * h[1], 0.35, 0.95), pole: [-0.4, 0.5, -0.8] };
    }
    /** The same grip fixed to the object, as a goal for the hand track. open moves the palm away from the surface. */
    function holdGoal(id, psi, side, both, open) {
      const o = objects[id], w0 = objectAt(id, st.t), d = w0.yaw - psi, g = gripOf(o.spec, d, side, both);
      const q = v.add(g.p, v.mul(!both && TOOL[side] ? g.f : v.norm(g.n), -(open || 0))), L = { p: turn(q, -d), f: turn(g.f, -d), n: turn(g.n, -d) };
      return (t) => { const w = objectAt(id, t); return { palm: v.add(w.p, turn(L.p, w.yaw)), f: turn(L.f, w.yaw), n: turn(L.n, w.yaw), curl: g.curl * (open ? 0.5 : 1), pole: g.pole }; };
    }
    /** Control point between rest and carry: lift out of containers, slide out of shelves, straight for low things. */
    const arc = (rest, held, pl) => (pl && pl.exit === "top" && rest[2] > 0.3 ? [rest[0], rest[1], Math.max(rest[2] + 0.12, held[2])] : rest[2] < 0.55 ? lerp(rest, held, 0.5) : [held[0], held[1], rest[2] + 0.05]);
    const wristOf = (g) => body.wristFor(g.palm, v.norm(g.f), v.perp(g.n, v.norm(g.f)));

    /** Standing point for reaching p from one of the allowed sides. */
    function stand(P, faces, ext, handSide) {
      const lateral = handSide ? sg[handSide] * 0.19 * K : 0, tool = handSide ? TOOL[handSide] * 0.8 : 0;
      let best = null;
      for (const f of faces) {
        const yaw = P.yaw + f[0], D = Math.max(ext + 0.25 * K + tool, f[1] + 0.21 * K), o = turn([-D, -lateral, 0], yaw), S = { x: P.p[0] + o[0], y: P.p[1] + o[1], yaw };
        let a = [st.x, st.y], way = 0; for (const p of faces.length > 1 ? detour([[S.x, S.y]]) : []) { way += Math.hypot(p[0] - a[0], p[1] - a[1]); a = p; }
        const cost = way + 0.25 * Math.abs(wrap(yaw - st.yaw)) + 12 * Math.max(0, D - 0.62 * K) + (obstacle(S.x, S.y, 0.14) ? 50 : 0);
        if (!best || cost < best.cost) best = { ...S, cost, edge: D - f[1] };
      }
      return best;
    }
    /** In front of a shelf with another level above it: step back until the head stays outside and the arms still reach. */
    function clear(S, pl, s, wrists) {
      if (!pl.roof || !S) return { ...S, edge: null };
      let best = null;
      for (let i = 0; i <= 8; i++) {
        const o = turn([-0.04 * i * K, 0, 0], S.yaw), Q = { ...S, x: S.x + o[0], y: S.y + o[1], edge: S.edge + 0.04 * i * K }, w = {}; for (const q in wrists) w[q] = local(wrists[q], Q);
        const P = choose(w, s.posture, Q.edge), cost = P.c + 0.4 * i * 0.04 + (obstacle(Q.x, Q.y, 0.14) ? 50 : 0); if (!best || cost < best.cost - 1e-6) best = { ...Q, cost };
      }
      return best;
    }
    const FREE_FACES = [[0, 0], [Math.PI / 2, 0], [Math.PI, 0], [-Math.PI / 2, 0]];
    /** What the person has to stand in front of for a step, or null when the step can be done anywhere. */
    function stanceFor(s) {
      const single = s.hand === "l" || s.hand === "r" ? s.hand : null;
      if (s.type === "pick" && objects[s.object]) { const o = objects[s.object], pl = scene.places[o.place]; if (!pl) return null; const w = objectAt(s.object, st.t), S = stand({ p: w.p, yaw: placePose(pl, st.t).yaw }, pl.faces || FREE_FACES, Math.max(...o.spec.size.slice(0, 2)) / 2, single), h = {}; for (const q of single ? [single] : ["l", "r"]) h[q] = wristOf(holdGoal(s.object, S.yaw, q, !single)(st.t)); return clear(S, pl, s, h); }
      if (s.type === "place" && scene.places[s.to]) { const pl = scene.places[s.to], o = objects[s.object]; const e = o ? Math.max(...o.spec.size.slice(0, 2)) / 2 : 0.1, P = placePose(pl, st.t), S = stand(P, pl.faces || FREE_FACES, e, st.l && st.r ? null : st.l ? "l" : "r"), h = {}; if (o && o.carry) for (const q of ["l", "r"]) if (st[q] === s.object) { const g = gripOf(o.spec, o.carry.dYaw, q, st.l === st.r); h[q] = wristOf({ palm: v.add(v.add(P.p, [0, 0, o.spec.size[2] / 2]), turn(g.p, S.yaw)), f: turn(g.f, S.yaw), n: turn(g.n, S.yaw) }); } return clear(S, pl, s, h); }
      if ((s.type === "work" || s.type === "reach") && (objects[s.object] || scene.places[s.at])) {
        const o = objects[s.object], pl = scene.places[o ? o.place : s.at]; if (!pl) return null;
        const P = o ? { p: objectAt(s.object, st.t).p, yaw: placePose(pl, st.t).yaw } : placePose(pl, st.t), S = stand(P, pl.faces || FREE_FACES, o ? Math.max(...o.spec.size.slice(0, 2)) / 2 : 0.05, null), f = turn([0.95, 0, -0.3], S.yaw), n = turn([0, 0, -1], S.yaw), h = {};
        for (const q of ["l", "r"]) h[q] = wristOf({ palm: v.add(P.p, turn([0, sg[q] * 0.1, 0.05], S.yaw)), f, n }); return clear(S, pl, s, h);
      }
      if (s.type === "hold" && carts[s.cart]) { const c = (scene.carts || []).find((q) => q.id === s.cart), P = cartAt(s.cart, st.t), o = turn([-c.length / 2 - 0.40 * K, 0, 0], P.yaw); return { x: P.p[0] + o[0], y: P.p[1] + o[1], yaw: P.yaw }; }
      if (s.type === "turn" && s.yaw != null) return { x: st.x, y: st.y, yaw: s.yaw };
      return null;
    }
    const approach = (S) => { if (S) walk([[S.x, S.y]], S.yaw); st.edge = S ? S.edge : null; phases[phases.length - 1].a0 = st.t; };
    const need = (goals) => { const w = {}; for (const s of ["l", "r"]) if (goals[s]) w[s] = local(wristOf(goals[s](st.t)), st); return w; };
    const tIn = (P) => 0.70 + 0.9 * P.drop + 0.30 * P.pitch;

    /* ---------------- steps ---------------- */
    const run = {
      walk(s, next) {
        let pts = (s.path || []).map((p) => p.slice(0, 2)), face = s.yaw;
        if (next) {
          const keep = { ...st }, lastP = pts[pts.length - 1];
          if (lastP) { st.x = lastP[0]; st.y = lastP[1]; }
          const S = stanceFor(next); Object.assign(st, keep);
          if (S) { if (lastP && Math.hypot(lastP[0] - S.x, lastP[1] - S.y) < 0.9) pts = pts.slice(0, -1); pts.push([S.x, S.y]); face = S.yaw; }
        }
        if (!pts.length) return warn("没有设置路径点");
        walk(pts, face);
      },
      turn(s) { shuffle(st.x, st.y, s.yaw == null ? st.yaw + (s.by || Math.PI) : s.yaw); },
      wait(s) { st.t += s.duration || 1; },
      pick(s) {
        const o = objects[s.object], both = s.hand !== "l" && s.hand !== "r", sides = both ? ["l", "r"] : [s.hand];
        if (!o) return warn("没有选择要取的物体");
        if (!o.place) return warn(`“${o.spec.label}”已经在手里`);
        if (st.cart || sides.some((q) => st[q])) return warn("手里已经有东西，不能再取");
        approach(stanceFor(s));
        const t0 = st.t, psi = st.yaw, goals = {}, pre = {};
        for (const q of sides) { goals[q] = holdGoal(o.spec.id, psi, q, both); pre[q] = holdGoal(o.spec.id, psi, q, both, 0.07); }
        const P = choose(need(goals), s.posture, st.edge), a = tIn(P), t1 = t0 + a, t2 = t1 + 0.24, t3 = t2 + 0.14, t4 = t3 + a + 0.10;
        if (P.far > 1.03) warn(`够不到“${o.spec.label}”，手臂差 ${((P.far - 1) * ARM * 100).toFixed(0)} 厘米`);
        posture.to(P, t0, t1); posture.to(UP, t3, t4);
        for (const q of sides) { hand[q].to(pre[q], t0 + 0.05, t1); hand[q].to(goals[q], t1, t2); contacts.push({ side: q, id: o.spec.id, t0: t2 - 0.06, t1: Infinity }); st[q] = o.spec.id; }
        const rest = objectAt(o.spec.id, st.t), h = half(o.spec, rest.yaw - psi), dYaw = rest.yaw - psi, zUp = both ? Math.min(1.02, 0.94 + h[2] * 0.45) * K : 1.04 * K;
        const carry = both ? [h[0] + 0.235 * K, 0, zUp] : [0.33 * K + TOOL[sides[0]], sg[sides[0]] * 0.19 * K, zUp];
        const inHand = (t) => { const r = rootAt(t), b = posture.at(t), bob = Math.abs(r.g) * 0.012 * clamp(r.v, 0, 1); return { p: v.add([r.x, r.y, 0], turn([carry[0], carry[1], carry[2] + bob], r.yaw)), yaw: r.yaw + dYaw, b }; };
        const via = arc(rest.p, inHand(t4).p, scene.places[o.place]);
        o.track.to(inHand, t3, t4, () => via); o.carry = { inHand, dYaw, h, both }; o.place = null;
        look.to(() => rest.p, Math.max(look.last.t, t0 - 0.45), t0 + 0.12);
        st.t = t4;
      },
      place(s) {
        const id = s.object || st.r || st.l, o = objects[id], pl = scene.places[s.to];
        if (!o || o.place) return warn("手里没有可以放下的物体");
        if (!pl) return warn("没有选择放到哪里");
        const taken = Object.values(objects).find((q) => q.place === s.to);
        if (taken) return warn(`“${pl.label}”已经放了“${taken.spec.label}”`);
        const step2 = { ...s, object: id }; approach(stanceFor(step2));
        const sides = ["l", "r"].filter((q) => st[q] === id), both = sides.length === 2, t0 = st.t, psi = st.yaw, P0 = placePose(pl, t0);
        const target = (t) => { const w = placePose(pl, t); return { p: [w.p[0], w.p[1], w.p[2] + o.spec.size[2] / 2], yaw: w.yaw + rel }; }, rel = psi + o.carry.dYaw - P0.yaw, rest = target(t0);
        const goals = {};
        for (const q of sides) { const g = gripOf(o.spec, o.carry.dYaw, q, both); goals[q] = () => ({ palm: v.add(rest.p, turn(g.p, psi)), f: turn(g.f, psi), n: turn(g.n, psi) }); }
        const P = choose(need(goals), s.posture, st.edge), a = tIn(P) + 0.10, t1 = t0 + a, t2 = t1 + 0.14, t3 = t2 + 0.24, t4 = t3 + a - 0.10;
        if (P.far > 1.03) warn(`够不到“${pl.label}”，手臂差 ${((P.far - 1) * ARM * 100).toFixed(0)} 厘米`);
        const via = arc(rest.p, o.carry.inHand(t0).p, pl);
        posture.to(P, t0, t1); posture.to(UP, t3, t4);
        o.track.to(target, t0, t1, () => via); o.place = s.to;
        const keepT = st.t; st.t = t1;
        for (const q of sides) {
          hand[q].to(holdGoal(id, psi, q, both, 0.07), t2, t3); hand[q].to(null, t3 + 0.05, t4);
          const c = contacts.filter((e) => e.side === q && e.id === id).pop(); if (c) c.t1 = t2 + 0.06; st[q] = null;
        }
        st.t = keepT; look.to(() => rest.p, Math.max(look.last.t, t0 - 0.45), t0 + 0.12); st.t = t4;
      },
      work(s) {
        const o = objects[s.object], pl = scene.places[o ? o.place : s.at];
        if (!pl) return warn("没有选择操作对象");
        if (st.cart || st.l || st.r) return warn("手里有东西，不能操作");
        approach(stanceFor(s));
        const t0 = st.t, psi = st.yaw, len = s.duration || 4, c = o ? objectAt(s.object, t0) : placePose(pl, t0), h = o ? half(o.spec, c.yaw - psi) : [0.14, 0.24, 0.0], id = o ? o.spec.id : s.at;
        const goal = (side) => (t) => { const g = STYLES[s.style || "arrange"](Math.max(0, t - t0 - 0.9), sg[side], h), back = v.mul(v.norm(g.f), -TOOL[side]); return { palm: v.add(c.p, turn(v.add(g.p, back), psi)), f: turn(v.norm(g.f), psi), n: turn(g.n, psi), curl: g.curl, pole: [-0.35, 0.8, -0.7] }; };
        const goals = { l: goal("l"), r: goal("r") }, w = need(goals), P = choose(w, s.posture, st.edge), a = tIn(P), t1 = t0 + a, t2 = t1 + len;
        if (P.far > 1.03) warn(`够不到“${o ? o.spec.label : pl.label}”，手臂差 ${((P.far - 1) * ARM * 100).toFixed(0)} 厘米`);
        posture.to(P, t0, t1); posture.to(UP, t2, t2 + a);
        for (const q of ["l", "r"]) { hand[q].to(goals[q], t0 + 0.05, t1); hand[q].to(null, t2, t2 + a); contacts.push({ side: q, id, t0: t1, t1: t2 }); }
        look.to((t) => { const A = goals.r(t).palm; return lerp(c.p, A, 0.5); }, Math.max(look.last.t, t0 - 0.45), t0 + 0.12);
        st.t = t2 + a;
      },
      reach(s) {
        const pl = scene.places[s.at || (objects[s.object] || {}).place], side = s.hand === "l" ? "l" : "r";
        if (!pl) return warn("没有选择伸手的目标");
        approach(stanceFor(s));
        const t0 = st.t, psi = st.yaw, p = placePose(pl, t0).p, goal = () => ({ palm: v.add(p, [0, 0, 0.08]), f: turn(v.norm([0.95, 0, -0.3]), psi), n: turn(v.norm([-0.3, 0, -0.95]), psi), curl: 0.15, pole: [-0.35, 0.6, -0.7] });
        const P = choose(need({ [side]: goal }), s.posture, st.edge), a = tIn(P), t2 = t0 + a + (s.duration || 1);
        posture.to(P, t0, t0 + a); posture.to(UP, t2, t2 + a); hand[side].to(goal, t0, t0 + a); hand[side].to(null, t2, t2 + a);
        look.to(() => p, Math.max(look.last.t, t0 - 0.4), t0 + 0.2); st.t = t2 + a;
      },
      hold(s) {
        const c = (scene.carts || []).find((q) => q.id === s.cart);
        if (!c) return warn("没有选择推车");
        if (st.l || st.r || st.cart) return warn("手里有东西，不能推车");
        approach(stanceFor(s));
        const t0 = st.t, t1 = t0 + 0.7, rel = inside({ p: [st.x, st.y, 0], yaw: st.yaw }, cartAt(c.id, t0));
        for (const q of ["l", "r"]) {
          const g = { p: [-c.length / 2 - 0.02, sg[q] * 0.20, c.handle + 0.014] };
          hand[q].to((t) => { const P = cartAt(c.id, t); return { palm: v.add(P.p, turn(g.p, P.yaw)), f: turn(v.norm([0.96, -sg[q] * 0.10, -0.12]), P.yaw), n: turn(v.norm([-0.20, 0, -0.98]), P.yaw), curl: 0.95, pole: [-0.3, 0.7, -0.8] }; }, t0, t1);
          contacts.push({ side: q, id: c.id, t0: t1, t1: Infinity });
        }
        carts[c.id].to((t) => { const r = rootAt(t); return chain({ p: [r.x, r.y, 0], yaw: r.yaw }, rel); }, t1, t1 + 0.01);
        posture.to({ drop: 0.015, pitch: 0.14, shift: -0.03 }, t0, t1); st.cart = c.id; st.t = t1 + 0.05;
      },
      release() {
        if (!st.cart) return warn("没有推着推车");
        const id = st.cart, t0 = st.t, P = cartAt(id, t0), fixed = { p: P.p, yaw: P.yaw };
        carts[id].to(() => fixed, t0, t0 + 0.01);
        for (const q of ["l", "r"]) { hand[q].to(null, t0 + 0.05, t0 + 0.55); const c = contacts.filter((e) => e.side === q && e.id === id).pop(); if (c) c.t1 = t0 + 0.05; }
        posture.to(UP, t0, t0 + 0.5); st.cart = null; st.t = t0 + 0.55;
      },
    };
    const settle = (type) => (s) => { const P = type === "squat" ? { drop: 0.40 * K, pitch: 0.55 } : { drop: 0.06 * K, pitch: 1.15 }; P.shift = shiftFor(P.drop, P.pitch); const a = tIn(P); posture.to(P, st.t, st.t + a); st.t += a + (s.duration || 1); st.low = true; };
    run.squat = settle("squat"); run.bend = settle("bend");
    run.stand = () => { posture.to(UP, st.t, st.t + 0.9); st.t += 0.9; st.low = false; };

    task.steps.forEach((s, i) => {
      const t0 = st.t;
      phases.push({ i, type: s.type, label: s.label || LABEL[s.type] || s.type, object: s.object || s.cart || s.at || null, t0, a0: t0, t1: t0 });
      if (st.low && !["stand", "squat", "bend", "wait"].includes(s.type)) run.stand();
      if (run[s.type]) run[s.type](s, task.steps[i + 1]);
      phases[i].t1 = st.t;
    });
    const duration = st.t + 0.6;
    for (const c of contacts) c.t1 = Math.min(c.t1, duration);
    const longest = Object.values(phases).filter((p) => p.t1 > p.t0);

    /* ---------------- pose at time t ---------------- */
    const HEEL = [-0.050 * K, 0, -SOLE], BALL = [0.117 * K, 0, 0.018 * K - SOLE];
    const pivot = (p, o, up) => { const q = m.mv(m.ry(-up), o); return v.add([p.x, p.y, SOLE], turn([o[0] - q[0], 0, o[2] - q[2]], p.yaw)); };
    function footAt(side, t) {
      const list = plants[side];
      let a = 0, b = list.length - 1;
      while (a < b) { const c = (a + b + 1) >> 1; if (list[c].t0 <= t) a = c; else b = c - 1; }
      const p = list[a], n = list[a + 1], on = 0.30 * p.amp, offA = n ? 0.62 * n.amp : 0;
      if (!n || t <= p.t1) {
        const heel = on * (1 - ramp(0, 0.12, t - p.t0)), T = n ? Math.min(0.26, 0.45 * (p.t1 - p.t0)) : 1, push = n ? offA * ramp(p.t1 - T, p.t1, t) : 0;
        return push > 0 ? { p: pivot(p, BALL, -push), yaw: p.yaw, up: -push, toe: push } : { p: pivot(p, HEEL, heel), yaw: p.yaw, up: heel, toe: 0 };
      }
      const u = (t - p.t1) / (n.t0 - p.t1), A = pivot(p, BALL, -offA), Bp = pivot(n, HEEL, 0.30 * n.amp), e = u - Math.sin(2 * Math.PI * u) / (2 * Math.PI), q = lerp(A, Bp, e);
      q[2] = A[2] + (Bp[2] - A[2]) * u + (0.018 + 0.022 * n.amp) * K * Math.sin(Math.PI * u);
      return { p: q, yaw: p.yaw + wrap(n.yaw - p.yaw) * ease(u), up: -offA * (1 - ramp(0, 0.5, u)) + 0.30 * n.amp * ramp(0.45, 1, u), toe: offA * (1 - ramp(0, 0.35, u)) };
    }
    const LMAX = (body.L.thigh + body.L.shank) * 0.997;
    function at(t) {
      t = clamp(t, 0, duration);
      const r = rootAt(t), pk = posture.at(t), P = pk.b ? { drop: pk.a.drop + (pk.b.drop - pk.a.drop) * pk.u, pitch: pk.a.pitch + (pk.b.pitch - pk.a.pitch) * pk.u, shift: pk.a.shift + (pk.b.shift - pk.a.shift) * pk.u } : pk.a;
      const go = clamp(r.v / 1.15, 0, 1.1), idle = 1 - clamp(go * 3, 0, 1), feet = { l: footAt("l", t), r: footAt("r", t) };
      const sway = 0.020 * K * r.g * Math.min(1, go * 1.6) + 0.007 * idle * Math.sin(0.9 * t), twist = 0.085 * r.h * go;
      const xy = v.add([r.x, r.y, 0], turn([P.shift, sway, 0], r.yaw)), yaw = r.yaw + twist, pitch = P.pitch * 0.5 + 0.035 * go;
      let z = body.stand * (0.990 - 0.012 * go) - P.drop;
      const Rp = m.mm(m.rz(yaw), m.ry(pitch));
      for (const s of ["l", "r"]) { const h = v.add(xy, m.mv(Rp, [0, sg[s] * body.hipSide, -body.hipDrop])), A = feet[s].p, dx = Math.hypot(h[0] - A[0], h[1] - A[1]); z = smin(z, A[2] + Math.sqrt(Math.max(0.01, LMAX * LMAX - dx * dx)) - (h[2] || 0), 0.022 * K); }
      const breath = 0.012 * idle * Math.sin(1.7 * t), arms = {}, busy = {};
      for (const s of ["l", "r"]) {
        const k = hand[s].at(t), A = k.a && k.a(t), Bk = k.b ? k.b(t) : null, q = sg[s] * r.h * go;
        const free = { swing: 0.02 + 0.35 * q - P.pitch * 0.05, out: 0.11 + 0.02 * idle, elbow: 0.24 + 0.20 * go + 0.20 * Math.max(0, q), curl: 0.42 };
        let goal = null, mix = 0;
        if (k.b === undefined) { goal = A; mix = A ? 1 : 0; } else if (A && Bk) { goal = { palm: lerp(A.palm, Bk.palm, k.u), f: v.norm(lerp(A.f, Bk.f, k.u)), n: lerp(A.n, Bk.n, k.u), curl: A.curl + (Bk.curl - A.curl) * k.u, pole: lerp(A.pole, Bk.pole, k.u) }; mix = 1; } else { goal = A || Bk; mix = A ? 1 - k.u : goal ? k.u : 0; }
        if (goal) { goal.f = v.norm(goal.f); goal.n = v.perp(goal.n, goal.f); }
        arms[s] = { free, goal, mix }; busy[s] = mix;
      }
      const load = Math.max(busy.l, busy.r), counter = -1.7 * twist * (1 - 0.6 * load);
      const pose = {
        root: { x: xy[0], y: xy[1], z, yaw, pitch, roll: -0.02 * r.g * go }, lumbar: { yaw: counter * 0.4, pitch: P.pitch * 0.3 + breath * 0.3, roll: 0.02 * r.g * go }, chest: { yaw: counter * 0.6, pitch: P.pitch * 0.2 + 0.02 + breath, roll: 0 },
        head: { yaw: 0, pitch: 0 }, feet, hands: arms,
      };
      // The eyes go to the thing being handled, or ahead along the path.
      const lk = look.at(t), ahead = (tt) => { const q = rootAt(tt), f = turn([2.2, 0, 0], q.yaw); return [q.x + f[0], q.y + f[1], 1.25]; }, La = (lk.a || ahead)(t), Lp = lk.b ? lerp(La, lk.b(t), lk.u) : La;
      const eye = [xy[0], xy[1], z + 0.66 * K - 0.25 * Math.sin(P.pitch)], e2 = v.add(eye, turn([0.40 * Math.sin(P.pitch), 0, 0], r.yaw)), d = v.sub(Lp, e2), trunkPitch = pitch + pose.lumbar.pitch + pose.chest.pitch;
      pose.head.yaw = clamp(wrap(Math.atan2(d[1], d[0]) - (yaw + counter)), -1.05, 1.05);
      pose.head.pitch = clamp(Math.atan2(-d[2], Math.hypot(d[0], d[1])) * 0.85 - trunkPitch, -0.95, 0.75);
      return { t, pose, root: r };
    }
    const phaseAt = (t) => { let k = phases.length - 1; while (k > 0 && phases[k].t0 > t) k--; return k; };
    return {
      duration, phases, warnings, route, contacts, plants, body, at, phaseAt, rootAt, footAt, objectAt, cartAt,
      objectIds: Object.keys(objects), cartIds: Object.keys(carts), tools: [TOOL.l ? "l" : "", TOOL.r ? "r" : ""].join(""), longest: longest.length ? Math.max(...longest.map((p) => p.t1 - p.t0)) : 0,
      touching: (t) => contacts.filter((c) => t >= c.t0 && t < c.t1),
      solve(t) { const a = at(t); a.reach = body.solve(a.pose); return a; },
    };
  }

  /** Hand paths for work on the spot: seconds, side (+1 left), half size of the thing -> palm, fingers, palm normal. */
  const tri = (x) => { const f = x - Math.floor(x); return f < 0.5 ? 2 * f : 2 - 2 * f; };
  const STYLES = {
    tape: (t, s, h) => (s > 0 ? { p: [-0.1 * h[0], h[1], 0.3 * h[2]], f: [0.9, -0.1, -0.4], n: [0, -1, 0], curl: 0.15 } : { p: [h[0] * (0.95 - 1.9 * ramp(0.05, 0.95, tri(t / 3.2))), 0.01, h[2] + 0.012], f: [0.72, 0.1, -0.68], n: [-0.68, 0, -0.72], curl: 0.45 }),
    open: (t, s, h) => { const u = ramp(0, 1, tri(t / 2.6)); return { p: [0.25 * h[0] * Math.sin(1.3 * t), s * (0.04 + (h[1] + 0.02) * u), h[2] + 0.02 + 0.10 * Math.sin(Math.PI * u)], f: [0.85, -s * 0.2, -0.5], n: [-0.45, -s * 0.3, -0.85], curl: 0.35 }; },
    arrange: (t, s, h) => ({ p: [-0.02 + 0.06 * Math.sin(1.9 * t + s), s * (0.10 + 0.05 * Math.sin(1.1 * t + 2 * s)), 0.05 + 0.035 * Math.abs(Math.sin(1.9 * t + s))], f: [0.95, -s * 0.15, -0.25], n: [-0.1, -s * 0.95, -0.15], curl: 0.35 }),
    wipe: (t, s, h) => (s > 0 ? { p: [-0.10, 0.24, 0.026], f: [0.97, 0, -0.22], n: [-0.22, 0, -0.97], curl: -0.10 } : { p: [0.03 + 0.11 * Math.cos(2.4 * t), -0.06 + 0.15 * Math.sin(2.4 * t), 0.030], f: [0.97, 0, -0.22], n: [-0.22, 0, -0.97], curl: -0.10 }),
  };
  return { compile, LABEL, STYLES, wrap, turn, chain };
});
