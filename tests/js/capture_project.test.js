// Projects, plans, suggestions and exports of the Capture Designer.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { ROOT, js, human, gates, camera, vis, scenes, room, open, exo } = require("./capture_kit.js");
const project = js("task/project.js"), plans = js("camera/plans.js"), suggest = js("camera/suggest.js"), report = js("camera/report.js"), { evaluate } = require(path.join(ROOT, "scripts/capture_plans.js"));
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);

test("a project survives saving and loading, broken files are refused", () => {
  for (const [id] of scenes.NAMES) {
    const P = project.create(id, gates), text = JSON.stringify(P);
    assert.deepEqual(project.parse(text, gates), JSON.parse(text));
    assert.deepEqual(P.plans.map((p) => p.cams.length), [1, 2, 3, 3, 5]);
  }
  const bad = (change) => { const P = project.create("home", gates); change(P); assert.equal(project.parse(JSON.stringify(P), gates), null); };
  for (const raw of ["", "null", "{}", "[1]", "not json"]) assert.equal(project.parse(raw, gates), null);
  bad((P) => { P.schema = "capture_project/0"; }); bad((P) => { P.scene = "moon"; }); bad((P) => { P.plans = []; }); bad((P) => { P.plans[0].cams[0].p = [1, 2]; }); bad((P) => { P.plans[0].cams[0].type = "drone"; });
  bad((P) => { P.layout.objects[0].place = "nowhere"; }); bad((P) => { P.layout.groups[0].kind = "castle"; }); bad((P) => { P.layout.task.steps[0].type = "fly"; }); bad((P) => { P.layout.person.stature = 9; }); bad((P) => { P.layout.groups[0].p = [null, 1]; });
});

test("undo and redo walk back and forth, a new change cuts the redo branch", () => {
  let P = project.create("home", gates); const H = new project.History(), name = (n) => { H.push(P); P = { ...project.clone(P), name: n }; };
  name("a"); name("b"); P = H.undo(P); assert.equal(P.name, "a"); P = H.undo(P); assert.notEqual(P.name, "a"); assert.equal(H.undo(P), null);
  P = H.redo(P); assert.equal(P.name, "a"); name("c"); assert.equal(H.redo(P), null); assert.equal(H.undo(P).name, "a");
});

test("a changed built-in plan is noticed and can be told from the original", () => {
  const P = project.create("retail", gates); assert.equal(project.changed(P, "B", gates), false);
  P.plans[1].cams[0].p[2] += 0.2; assert.equal(project.changed(P, "B", gates), true); assert.equal(project.changed(P, "A", gates), false);
  const mine = project.saveAs(P, "我的方案"); assert.equal(P.active, mine.id); mine.cams[0].p[2] = 9; assert.notEqual(P.plans.find((p) => p.id === "E").cams[0].p[2], 9, "a saved copy must not share data with its origin");
});

test("every kind of step can be added, new furniture lands on free floor", () => {
  const P = project.create("warehouse", gates), L = P.layout;
  for (const type of Object.keys(project.STEPS)) { const M = project.clone(L); M.task.steps = [project.step(type, M)]; const a = open(M); assert.ok(a.motion.duration > 0, type); }
  for (let k = 0; k < 3; k++) for (const [kind] of scenes.ADDABLE) {
    const M = project.clone(L); for (let i = 0; i <= k; i++) project.addGroup(M, kind, [6, 4]);
    const w = scenes.build(M).groups.filter((g) => !g.shell), box = (g) => { const c = Math.abs(Math.cos(g.yaw)), s = Math.abs(Math.sin(g.yaw)); return [(c * g.size[0] + s * g.size[1]) / 2, (s * g.size[0] + c * g.size[1]) / 2]; }, last = w[w.length - 1];
    for (const g of w.slice(0, -1)) assert.ok(Math.abs(g.p[0] - last.p[0]) >= box(g)[0] + box(last)[0] - 0.02 || Math.abs(g.p[1] - last.p[1]) >= box(g)[1] + box(last)[1] - 0.02, `${last.label} overlaps ${g.label}`);
  }
});

test("switched-off cameras count for nothing, neither in the result nor in the price", () => {
  const w = open(room()), a = exo([4, 0.3, 1.8], [4, 3, 0.9], { id: "a" }), b = exo([0.3, 0.3, 2], [4, 3, 0.9], { id: "b" }), F = w.bake(1, 0), get = (c) => w.now(c, 1);
  const one = plans.evaluate({ id: "x", name: "x", cams: [a] }, get, F, gates, w.occluders), off = plans.evaluate({ id: "x", name: "x", cams: [a, { ...b, on: false }] }, get, F, gates, w.occluders);
  assert.equal(off.cameras, 1); assert.equal(off.cost, a.unit_price); assert.deepEqual(off.metrics.body, one.metrics.body);
  const none = plans.evaluate({ id: "x", name: "x", cams: [] }, get, F, gates, w.occluders); assert.equal(none.metrics.body.vis, 0); assert.equal(none.metrics.body.out, 1); assert.equal(none.ok, false);
});

test("the cheapest set really is the cheapest of all that pass", () => {
  const w = open(scenes.create("home")), list = plans.presets(w.world.layout, gates.camera_types), cams = [...list[2].cams, ...list[4].cams.slice(2)], F = w.bake(1, 0), get = (c) => w.now(c, 1), best = plans.cheapestSubset(cams, get, F, gates, w.occluders, suggest.score);
  assert.equal(best.tried, 2 ** cams.length - 1); assert.ok(best.ok);
  let least = Infinity; for (let m = 1; m < 1 << cams.length; m++) { const pick = cams.filter((_, i) => m & (1 << i)), r = plans.evaluate({ id: "", name: "", cams: pick }, get, F, gates, w.occluders); if (r.ok) least = Math.min(least, r.cost); }
  assert.equal(best.cost, least);
});

test("a suggested camera and suggested changes hold what they promise", () => {
  const rack = { id: "r", kind: "rack", label: "货架", p: [4, 1.6], yaw: 0, opt: { seed: 1 }, places: [], movable: true }, w = open(room([rack])), F = w.bake(1, 0), a = exo([4, 0.3, 1.2], [4, 3, 0.9], { id: "a" }), ra = w.now(a, 1);
  const got = vis.finish(suggest.next(w.world, F, w.occluders, gates, [ra], (o) => camera.create(gates.camera_types, "exo", { id: "new", ...o }))), again = vis.combine([ra, w.now(got.camera, 1)], F, gates, w.occluders);
  assert.ok(got.after.body.vis > got.before.body.vis + 0.2 && got.tried > 50); near(again.body.vis, got.after.body.vis); near(again.multi_view, got.after.multi_view);
  const [x0, y0, x1, y1] = w.world.size, [x, y, z] = got.camera.p; assert.ok(x > x0 && x < x1 && y > y0 && y < y1 && z < w.world.height);
  for (const s of vis.finish(suggest.improve(w.world, F, w.occluders, gates, [a], [ra]))) { const m = vis.combine([w.now({ ...a, ...s.change }, 1)], F, gates, w.occluders); near(m.body.vis, s.after.body.vis); assert.ok(suggest.score(m, gates) > suggest.score(s.before, gates)); }
});

test("exports: matrices are consistent, the table is complete, names are escaped", () => {
  const P = project.create("home", gates), w = open(P.layout), hz = 1, F = w.bake(hz, 0), plan = project.plan(P), on = plans.active(plan.cams), rs = on.map((c) => w.now(c, hz)), joint = vis.combine(rs, F, gates, w.occluders);
  for (const c of report.cameraConfig(P, plan).cameras) { near(c.intrinsics[0][0], (c.resolution[0] / 2) / Math.tan((c.hfov_deg * Math.PI) / 360), 0.01); near(c.intrinsics[0][2], c.resolution[0] / 2); }
  for (const c of report.extrinsics(P, plan, F).cameras) {
    for (const T of c.trajectory ? c.trajectory.map((t) => t.T_world_camera) : [c.T_world_camera]) { for (const i of [0, 1, 2]) for (const j of [0, 1, 2]) near(T[0][i] * T[0][j] + T[1][i] * T[1][j] + T[2][i] * T[2][j], i === j ? 1 : 0, 1e-4); }
    if (c.trajectory) assert.equal(c.trajectory.length, F.n); else assert.deepEqual(c.T_world_camera.slice(0, 3).map((r) => r[3]), plan.cams.find((q) => q.id === c.camera_id).p);
  }
  const rows = report.frameRows(on, rs, joint, F, w.motion, w.occluders), at = (n) => report.COLUMNS.indexOf(n);
  assert.equal(rows.length, 1 + F.n * (on.length + 1)); assert.ok(rows.every((r) => r.length === report.COLUMNS.length && (r === rows[0] || r[at("origin")] === "Synthetic")));
  for (const r of rows.slice(1)) if (r[at("camera_id")] !== "ALL") near(r[at("body_visible")] + r[at("body_occluded")] + r[at("body_out_of_frame")], 1, 2e-4);
  P.name = '<img src=x onerror="alert(1)">';
  const accept = vis.accept(joint, gates), get = (c) => w.now(c, hz), all = P.plans.map((p) => plans.evaluate(p, get, F, gates, w.occluders)), notes = report.siteNotes({ P, plan, world: w.world, S: w.occluders, F, results: rs, joint, accept, motion: w.motion, improve: [], tolerances: [], best: null });
  for (const c of on) assert.ok(notes.includes(`| ${c.id} |`)); assert.ok(notes.includes("Synthetic") && notes.includes("Estimated"));
  const html = report.compareHtml({ P, rows: all, best: null, cheapest: plans.cheapest(all), layout: "", notes, gates, meta: { duration: 1, time: "", hz, frames: F.n, plan: plan.name } });
  assert.ok(!html.includes("<img src=x") && html.includes("&lt;img src=x")); for (const m of gates.metrics) assert.ok(html.includes(m.label_zh) && html.includes(m.origin));
});

test("the text of each metric quotes the limits that are really used", () => {
  const text = (id) => gates.metrics.find((m) => m.id === id).formula_zh, e = gates.effective, v = gates.events;
  assert.ok(text("body").includes(`${human.samples.vertex.length} 个采样点`) && text("body").includes(`${human.segments.length} 个部位`));
  assert.ok(text("occlusion").includes(`${v.ratio_min * 100}% `) && text("occlusion").includes(`${v.duration_min_s} 秒`)); assert.ok(text("touch").includes(`${e.interaction_visible_min * 100}%`)); assert.equal(e.segment_visible_min, 0.5);
  assert.ok(gates.metrics.every((m) => ["Synthetic", "Estimated"].includes(m.origin) && m.business_zh && m.label_zh));
});

test("outputs/capture_plans.json is what the modules compute today", () => {
  const file = JSON.parse(fs.readFileSync(path.join(ROOT, "outputs/capture_plans.json"), "utf8")), now = evaluate();
  const walk = (a, b, at) => { if (typeof a === "number" && typeof b === "number") return assert.ok(Math.abs(a - b) <= (Math.abs(a) <= 1 ? 0.004 : 0.45 + 0.002 * Math.abs(a)), `${at}: ${a} in the file, ${b} now. Run: node scripts/capture_plans.js`); if (a && typeof a === "object") { assert.deepEqual(Object.keys(a), Object.keys(b), at); for (const k of Object.keys(a)) walk(a[k], b[k], `${at}.${k}`); } else assert.equal(a, b, at); };
  walk(file, now, "file");
});
