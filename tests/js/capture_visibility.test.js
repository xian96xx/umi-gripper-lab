// Visibility engine: the acceptance checks of the Capture Designer, on geometry only (no picture is involved).
const test = require("node:test"), assert = require("node:assert/strict");
const { gates, camera, vis, scenes, room, open, exo, metrics } = require("./capture_kit.js");
const a = open(room()), front = exo([4, 0.3, 1.8], [4, 3, 0.9], { hfov: 100 });

test("1 turning the camera to the wall loses the person", () => {
  const good = metrics(a, [front]), wall = metrics(a, [{ ...front, r: [0, 10, -90] }]);
  assert.ok(good.body.vis > 0.75, `facing the person: ${good.body.vis}`);
  assert.equal(wall.body.vis, 0); assert.equal(wall.body.out, 1);
});

test("2 a shelf between camera and person is found and named", () => {
  const rack = { id: "rack_x", kind: "rack", label: "新货架", p: [4, 1.6], yaw: 0, opt: { seed: 3 }, places: [], movable: true }, b = open(room([rack]));
  const before = metrics(a, [front]), after = metrics(b, [front]), hit = after.events.find((e) => e.kind === "occlusion" && e.target === "body");
  assert.ok(after.body.vis < before.body.vis - 0.2, `${before.body.vis} -> ${after.body.vis}`);
  assert.ok(after.body.occ > before.body.occ + 0.2);
  assert.equal(hit && hit.by, "新货架");
});

test("3 walking out of the picture gives an out-of-frame event at the right time", () => {
  const narrow = exo([2, 0.3, 1.6], [2, 3, 0.9], { hfov: 45 }), m = metrics(a, [narrow], 5), out = m.events.filter((e) => e.kind === "out" && e.target === "body");
  assert.equal(out.length, 1);
  const F = a.bake(5, 0), x = (t) => F.root[3 * Math.round(t * 5)], half = 2.7 * Math.tan((45 * Math.PI) / 360);
  assert.ok(Math.abs(x(out[0].t0) - (2 + half)) < 0.45 && Math.abs(x(out[0].t1) - (2 + half)) < 0.45, "the event has to start and end where the path crosses the picture border");
});

test("4 a further camera never lowers any joint result", () => {
  const w = open(scenes.create("home")), cams = [];
  let first = null, last = null, s = 7; const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < 7; i++) {
    const p = [0.4 + 10 * r(), 0.4 + 6.6 * r(), 1 + 1.5 * r()]; cams.push(exo(p, [1 + 9 * r(), 1 + 5 * r(), 0.9], { id: `C${i}`, hfov: 60 + 50 * r() }));
    const m = metrics(w, cams, 1);
    if (last) for (const k of ["body", "hand_l", "hand_r", "object", "contact"]) { assert.ok(m[k].vis >= last[k].vis - 1e-9, `${k} fell with camera ${i}`); assert.ok(m[k].cams >= last[k].cams - 1e-9); }
    last = m; first = first || m;
  }
  assert.ok(last.body.vis > first.body.vis + 0.1);
});

test("5 a new camera height changes pose and result together", () => {
  const w = open(scenes.create("warehouse")), c = camera.create(gates.camera_types, "exo", { id: "Exo-1", p: [0.25, 7.75, 2.2], r: [0, 19, -47] }), up = { ...c, p: [0.25, 7.75, 3.1] };
  const m0 = metrics(w, [c], 1), m1 = metrics(w, [up], 1);
  assert.notEqual(m0.body.vis, m1.body.vis);
  assert.equal(camera.pose(up).o[2], 3.1);              // the preview draws from this very pose
});

test("6 the same task and cameras give exactly the same result", () => {
  const run = () => { const w = open(scenes.create("retail")), L = w.world.layout, cams = L.exo.slice(0, 2).map(([p, r], i) => camera.create(gates.camera_types, "exo", { id: `Exo-${i}`, p, r })); return metrics(w, [...cams, camera.create(gates.camera_types, "ego", { id: "Ego" })], 1); };
  assert.deepEqual(run(), run());
});

test("out means outside every picture, blocked means some picture has it", () => {
  const rack = { id: "rack_x", kind: "wall", label: "隔板", p: [4, 1.6], yaw: 0, opt: { w: 7.8, h: 2.9 }, places: [], movable: true }, b = open(room([rack], [{ type: "wait", duration: 1 }]));
  const away = { ...front, id: "away", r: [0, 10, -90] };
  for (const cams of [[away, front], [front, away]]) {     // the order of the cameras must not matter
    const m = metrics(b, cams); assert.equal(m.body.vis, 0); assert.ok(m.body.out < 0.02, `out ${m.body.out}`); assert.ok(m.body.occ > 0.98); assert.equal(m.out_s, 0); assert.equal(m.events.find((e) => e.target === "body").by, "隔板");
  }
  const m = metrics(b, [away, { ...away, id: "away2" }]); assert.equal(m.body.out, 1); assert.equal(m.body.occ, 0);
});

test("the merged shares add up to one and fewer cameras never mean less out of frame", () => {
  const w = open(scenes.create("warehouse")), L = w.world.layout, cams = [...L.exo.map(([p, r], i) => camera.create(gates.camera_types, "exo", { id: `Exo-${i}`, p, r })), camera.create(gates.camera_types, "ego", { id: "Ego" })];
  let last = null;
  for (let k = 1; k <= cams.length; k++) {
    const m = metrics(w, cams.slice(0, k), 1);
    for (const [name, s] of Object.entries(m.series)) for (let f = 0; f < s.vis.length; f++) if (s.vis[f] === s.vis[f]) { assert.ok(Math.abs(s.vis[f] + s.occ[f] + s.out[f] + s.small[f] - 1) < 1e-5, name); if (last) assert.ok(s.out[f] <= last.series[name].out[f] + 1e-6, `${name} left the pictures when camera ${k} was added`); }
    last = m;
  }
});

test("the four shares of every target add up to one", () => {
  const w = open(scenes.create("home")), F = w.bake(1, 0);
  for (const c of [front, camera.create(gates.camera_types, "ego", { id: "e" }), camera.create(gates.camera_types, "wrist_r", { id: "w" })]) {
    const r = w.now(c, 1);
    for (let i = 0; i < F.n * vis.T; i++) { const s = r.share[4 * i] + r.share[4 * i + 1] + r.share[4 * i + 2] + r.share[4 * i + 3]; assert.ok(Math.abs(s - 1) < 1e-5); }
  }
});

test("a lens that ends up inside something is reported with its name", () => {
  const box = { id: "b", kind: "rack", label: "货架", p: [4, 1], yaw: 0, opt: { seed: 1 }, places: [], movable: true }, b = open(room([box])), k = [...b.occluders.prim.subarray(0, 3)], F = b.bake(2, 0);
  const inside = b.now({ ...front, p: k }, 2), clear = b.now(front, 2);
  assert.deepEqual(vis.clashes(clear, F, b.occluders), []);
  const hit = vis.clashes(inside, F, b.occluders); assert.equal(hit.length, 1); assert.equal(hit[0].label, "货架"); assert.ok(Math.abs(hit[0].s - F.n * F.dt) < 1e-6);
});

test("interaction is only judged while a hand touches something", () => {
  const w = open(scenes.create("retail")), F = w.bake(2, 0), m = metrics(w, [front]);
  let touching = 0;
  for (let f = 0; f < F.n; f++) { const on = F.hold[2 * f] !== -1 || F.hold[2 * f + 1] !== -1; touching += on; assert.equal(Number.isNaN(m.series.contact.vis[f]), !on); }
  assert.ok(touching > 20 && touching < F.n);
  assert.equal(metrics(a, [front]).contact.vis, null);  // a task without contact has no value, not zero
});

test("the ray tree finds what a plain loop over all boxes finds", () => {
  const w = open(scenes.create("retail")), S = w.occluders;
  let s = 11, hits = 0; const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < 4000; i++) {
    const o = [11 * r(), 8 * r(), 3.2 * r()], d = [11 * r() - o[0], 8 * r() - o[1], 3.2 * r() - o[2]];
    let best = 1, who = -1;
    for (let k = 0; k < S.count; k++) { const t = vis.hitPrim(S.prim, k * 10, ...o, ...d); if (t < best) { best = t; who = S.prim[k * 10 + 9]; } }
    const got = vis.castStatic(S, ...o, ...d, 1);
    if (got !== who) { let same = Infinity; for (let k = 0; k < S.count; k++) if (S.prim[k * 10 + 9] === got) same = Math.min(same, vis.hitPrim(S.prim, k * 10, ...o, ...d)); assert.ok(Math.abs(same - best) < 1e-9, `ray ${i}: ${got} instead of ${who}`); }
    hits += who >= 0;
  }
  assert.ok(hits > 1000);
});

test("ray against capsule and cylinder match the closed form", () => {
  const cap = Float64Array.of(0, 0, 0, 0, 0, 1, 0.1, 0.6);
  assert.ok(Math.abs(vis.hitCapsule(cap, 0, -2, 0, 0.5, 4, 0, 0, 16) - 1.9 / 4) < 1e-9);       // side
  assert.ok(Math.abs(vis.hitCapsule(cap, 0, 0, 0, 3, 0, 0, -4, 16) - 1.9 / 4) < 1e-9);         // round end, top at 1.1
  assert.equal(vis.hitCapsule(cap, 0, -2, 0.11, 0.5, 4, 0, 0, 16), Infinity);
  const cyl = Float64Array.of(0, 0, 0.5, 0.2, 0.2, 0.5, 1, 0, 1, 0);
  assert.ok(Math.abs(vis.hitPrim(cyl, 0, -2, 0, 0.5, 4, 0, 0) - 1.8 / 4) < 1e-9);
  assert.equal(vis.hitPrim(cyl, 0, -2, 0, 1.2, 4, 0, 0), Infinity);
});

test("a late camera sees the scene that much later", () => {
  const w = a, F0 = w.bake(2, 0), F1 = w.bake(2, 500);
  assert.ok(Math.abs(F1.root[3 * 4] - F0.root[3 * 5]) < 1e-6);    // half a second at 2 Hz is one frame
  const now = metrics(w, [{ ...front, hfov: 40 }]).series.body.vis, late = metrics(w, [{ ...front, hfov: 40, offset_ms: 500 }]).series.body.vis;
  for (let f = 0; f + 1 < F0.n; f++) assert.ok(Math.abs(late[f] - now[f + 1]) < 1e-5);
  assert.ok(late.some((v, f) => Math.abs(v - now[f]) > 0.2));
});

test("too few pixels count as not seen and are reported apart", () => {
  const small = { ...front, resolution: [256, 144] }, m = metrics(a, [small]), full = metrics(a, [front]);
  assert.equal(m.hand_l.vis, 0); assert.ok(m.hand_l.small > 0.2 && full.hand_l.small === 0);
  assert.ok(Math.abs(full.px.hand / m.px.hand - front.resolution[0] / 256) < 0.2);
});

test("floor map: green needs two cameras, a wall makes red", () => {
  const cams = [exo([0.2, 0.2, 2.4], [4, 3, 0.8], { id: "a", hfov: 100 }), exo([7.8, 5.8, 2.4], [4, 3, 0.8], { id: "b", hfov: 100 })];
  const run = (w, list) => vis.groundMap(list.map((c) => vis.finish(vis.groundShare(c, w.world, w.occluders, gates))), w.world, gates), one = run(a, cams.slice(0, 1)), two = run(a, cams);
  assert.equal(one.count[2], 0); assert.ok(two.count[2] > 300);
  const wall = { id: "w", kind: "wall", label: "隔墙", p: [4, 3], yaw: Math.PI / 2, opt: { w: 5.8, h: 2.9 }, places: [], movable: false }, cut = run(open(room([wall], [{ type: "wait", duration: 1 }])), cams.slice(0, 1));
  assert.ok(cut.count[0] > one.count[0] + 150, `${one.count[0]} -> ${cut.count[0]}`);
});
