// The person: complete tasks, feet that do not slide, hands that stay on what they carry.
const test = require("node:test"), assert = require("node:assert/strict");
const { human, scenes, motion, bodies, vis, room } = require("./capture_kit.js"), dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], (a[2] || 0) - (b[2] || 0));
const make = (L) => { const w = scenes.build(L), body = bodies.createBody(human, L.person.stature); return { w, body, mo: motion.compile({ body, scene: w, task: { ...L.task, start: L.person.start } }) }; };

for (const [id, name] of scenes.NAMES) {
  const { w, body, mo } = make(scenes.create(id)), kinds = new Set(mo.phases.map((p) => p.type));
  test(`${name}: a long task of several stages runs through without warnings`, () => {
    assert.deepEqual(mo.warnings, []);
    assert.ok(mo.duration > 60 && mo.phases.length >= 9 && kinds.has("walk") && kinds.has("pick") && kinds.has("place") && kinds.has("work"));
    const way = mo.route.slice(1).reduce((s, p, i) => s + dist(p.slice(0, 2), mo.route[i].slice(0, 2)), 0); assert.ok(way > 9, `walks ${way.toFixed(1)} m`);
    if (id === "warehouse") assert.ok(kinds.has("hold"));
    for (let i = 1; i < mo.phases.length; i++) assert.equal(mo.phases[i].t0, mo.phases[i - 1].t1);
  });
  test(`${name}: planted feet stay put, limbs reach, nothing jumps`, () => {
    let last = null; const dt = 1 / 30;
    for (let t = 0; t < mo.duration; t += dt) {
      const a = mo.solve(t), hands = ["l", "r"].map((s) => a.reach.hands[s].palm), h = [...hands, body.P[body.id.head]];
      assert.ok(a.reach.short < 0.03 && a.reach.leg_l < 0.02 && a.reach.leg_r < 0.02, `limb too short at ${t.toFixed(2)} s`);
      if (last) for (let i = 0; i < 3; i++) assert.ok(dist(h[i], last[i]) / dt < (i < 2 ? 4.5 : 2.2), `${["left hand", "right hand", "head"][i]} jumps at ${t.toFixed(2)} s: ${(dist(h[i], last[i]) / dt).toFixed(1)} m/s`);
      last = h;
      for (const s of ["l", "r"]) for (const p of mo.plants[s]) if (t > p.t0 + 0.13 && t < p.t1 - 0.27) { const f = mo.footAt(s, t); assert.ok(Math.hypot(f.p[0] - p.x, f.p[1] - p.y) < 0.004, `foot slides at ${t.toFixed(2)} s`); }
    }
  });
  test(`${name}: hands stay on what they hold`, () => {
    for (const c of mo.contacts) {
      const o = w.objects.find((q) => q.id === c.id); if (!o) continue;
      for (let t = c.t0 + 0.1; t < c.t1 - 0.1; t += 0.2) {
        const p = mo.solve(t).reach.hands[c.side].palm, P = mo.objectAt(c.id, t), q = motion.turn([p[0] - P.p[0], p[1] - P.p[1], p[2] - P.p[2]], -P.yaw), gap = Math.hypot(...q.map((v, i) => Math.max(0, Math.abs(v) - o.size[i] / 2)));
        assert.ok(gap < (mo.phases[mo.phaseAt(t)].type === "work" ? 0.14 : 0.04), `${o.label} ${c.side} at ${t.toFixed(1)} s: ${(gap * 100).toFixed(1)} cm away`);
      }
    }
  });
}
test("everything ends up where the task says", () => {
  const { w, mo } = make(scenes.create("home")), end = mo.objectAt("cup_1", mo.duration), pl = w.places.sink;
  assert.ok(dist(end.p, [pl.p[0], pl.p[1], pl.p[2] + 0.05]) < 0.002);
  const b = make(scenes.create("warehouse")), c = b.mo.objectAt("carton_2", b.mo.duration), k = b.mo.cartAt("cart", b.mo.duration); assert.ok(dist(c.p, k.p) < 0.6);   // the second carton rides on the cart
});
test("turning, bending, squatting, standing up and reaching change the body as named", () => {
  const { body, mo } = make(room([], [{ type: "turn", by: Math.PI }, { type: "bend", duration: 1 }, { type: "stand" }, { type: "squat", duration: 1 }, { type: "stand" }]));
  const head = (i, at) => { mo.solve(at == null ? mo.phases[i].t1 : at); return { head: body.P[body.id.head][2], hip: body.P[body.id.pelvis][2] }; }, up = head(0, 0), bend = head(1), squat = head(3), end = head(4);
  assert.ok(Math.abs(motion.wrap(mo.rootAt(mo.phases[0].t1).yaw - Math.PI)) < 0.02);
  assert.ok(bend.head < up.head - 0.2 && bend.hip > up.hip - 0.12); assert.ok(squat.hip < up.hip - 0.3); assert.ok(Math.abs(end.head - up.head) < 0.03);
});
test("impossible steps are reported, not hidden", () => {
  const L = scenes.create("warehouse"); L.task.steps = [{ type: "place", object: "carton_1", to: "bench_mid" }, { type: "pick", object: "nothing" }, { type: "release" }];
  assert.equal(make(L).mo.warnings.length, 3);
});
test("walking goes around a rack that was put in the way", () => {
  const rack = { id: "r", kind: "rack", label: "货架", p: [4, 3], yaw: 0, opt: { seed: 1 }, places: [], movable: true }, { w, mo } = make(room([rack]));
  assert.deepEqual(mo.warnings, []);
  for (let t = 0; t < mo.duration; t += 0.1) { const r = mo.rootAt(t); assert.equal(w.blocked(r.x, r.y, 0.05), null); }
});
test("the body stays out of the furniture, the head never brushes a shelf", () => {
  const local = (G, p) => { const c = Math.cos(G.yaw), s = Math.sin(G.yaw), x = p[0] - G.p[0], y = p[1] - G.p[1]; return [c * x + s * y, -s * x + c * y, p[2]]; };
  for (const [id, name] of scenes.NAMES) {
    const { w, body, mo } = make(scenes.create(id)), F = vis.bake(mo, w, 2, 0), row = F.pos.length / 3 / F.n, furniture = w.groups.filter((g) => g.id !== "floor" && !/floor/.test(g.kind)), head = body.id.head;
    let worst = { trunk: 0, hands: 0 }, gap = 1;
    for (let f = 0; f < F.n; f++) {
      for (let i = 0; i < F.S; i++) {
        const p = [0, 1, 2].map((a) => F.pos[(f * row + i) * 3 + a]), part = /hand/.test(human.segments[human.samples.segment[i]]) ? "hands" : "trunk";
        for (const g of furniture) { const q = local(g, p); if (Math.abs(q[0]) > g.size[0] || Math.abs(q[1]) > g.size[1]) continue; for (const b of g.parts) worst[part] = Math.max(worst[part], Math.min(...q.map((v, a) => b.d[a] / 2 - Math.abs(v - b.p[a])))); }
      }
      mo.solve(f * F.dt); const h = body.point(head, [0.004, 0, 1.62]);
      for (const g of furniture) { const q = local(g, h); for (const b of g.parts) gap = Math.min(gap, Math.hypot(...q.map((v, a) => Math.max(0, Math.abs(v - b.p[a]) - b.d[a] / 2)))); }
    }
    assert.ok(worst.trunk < 0.03 && worst.hands < 0.07, `${name}: ${(worst.trunk * 100).toFixed(1)} cm of the body and ${(worst.hands * 100).toFixed(1)} cm of a hand are inside furniture`);
    assert.ok(gap > 0.08, `${name}: the middle of the head comes within ${(gap * 100).toFixed(1)} cm of furniture`);
  }
});
test("a warning is attached to the step that caused it", () => {
  const L = scenes.create("warehouse"); L.task.steps = [{ type: "stand" }, { type: "place", object: "carton_1", to: "bench_mid" }, { type: "stand" }];
  const { mo } = make(L); assert.equal(mo.warnings.length, 1); assert.equal(mo.warnings[0].step, 1);
});
