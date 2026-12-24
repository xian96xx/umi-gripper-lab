// Kinematic Preview: every demo scene and variant, plus the clock model and the jerk estimate.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const ROOT = path.resolve(__dirname, "../.."), js = (p) => require(path.join(ROOT, "web/js", p));
global.window = {};
require(path.join(ROOT, "web/assets_3d.js"));
const A = global.window.UMI_ASSETS_3D, K = js("simulation/kinematics.js"), D = js("simulation/demo_programs.js"), clock = js("camera/clock_model.js"), motion = js("quality/motion.js");

function run(scene, variant, dt = 1 / 60) {
  const w = new K.KinematicWorld(A.kinematic_specs);
  w.load(scene.props, scene.tasks);
  const right = w.tasks.find((t) => /右手/.test(t.def.label_zh)), prog = D.build(scene.demo, variant, w.get(right.def.propId).width);
  const early = [];
  for (let k = 0; k * dt < prog.duration; k++) {
    const l = D.at(prog.left, k * dt), r = D.at(prog.right, k * dt);
    w.step(dt, { L: { tcp: l.pos, openDeg: l.open }, R: { tcp: r.pos, openDeg: r.open } });
    if (right.fsm.done && w.get(right.def.propId).heldBy) early.push(w.t);
  }
  return { w, fsm: right.fsm, obj: w.get(right.def.propId), early, names: right.fsm.events.map((e) => e.event) };
}
const ORDER = ["contact", "grasp", "lift", "move", "release", "stabilize", "success"];
for (const scene of Object.values(A.scenes)) {
  test(`${scene.scene_id}: standard run passes every phase in order`, () => assert.deepEqual(run(scene, "standard").names, ORDER));
  test(`${scene.scene_id}: holding above the target is never complete`, () => {
    const r = run(scene, "hold_over");
    assert.equal(r.fsm.done, false);
    assert.ok(!r.names.includes("release"));
  });
  test(`${scene.scene_id}: empty grasp is a miss, then recovery`, () => {
    const r = run(scene, "miss_retry");
    assert.equal(r.names[0], "miss");
    assert.ok(r.fsm.done && r.fsm.recovered);
  });
  test(`${scene.scene_id}: early opening is a drop, then recovery`, () => {
    const r = run(scene, "drop_regrasp");
    assert.ok(r.names.includes("drop") && r.names.includes("recovery") && r.fsm.done);
  });
  test(`${scene.scene_id}: weak grip slips and does not complete`, () => {
    const r = run(scene, "weak_grip");
    assert.ok(r.names.includes("slip"));
    assert.equal(r.fsm.done, false);
  });
  test(`${scene.scene_id}: never complete while still held, same events at half the step`, () => {
    for (const v of D.VARIANTS) {
      const a = run(scene, v.id), b = run(scene, v.id, 1 / 120);
      assert.equal(a.early.length, 0);
      assert.equal(a.fsm.done, b.fsm.done, v.id);
      assert.deepEqual(a.names.filter((n) => n !== "slip"), b.names.filter((n) => n !== "slip"), v.id);
    }
  });
}
test("jaws stall on the object instead of closing through it", () => {
  const s = A.scenes.industrial_bench, w = new K.KinematicWorld(A.kinematic_specs);
  w.load(s.props, s.tasks);
  const p = w.get("peg_1").pos;
  let out;
  for (let k = 0; k <= 60; k++) out = w.step(1 / 60, { L: { tcp: [-0.3, 0, 0.3], openDeg: 40 }, R: { tcp: [p[0], p[1], 0.05], openDeg: 36 - 0.6 * k } });
  assert.equal(w.get("peg_1").heldBy, "R");
  assert.ok(Math.abs(K.gapMm(out.R) - 20) < 0.2, `gap ${K.gapMm(out.R)}`);
});
test("a released object falls at g", () => {
  const s = A.scenes.industrial_bench, w = new K.KinematicWorld(A.kinematic_specs);
  w.load(s.props, s.tasks);
  const o = w.get("blk_1"); o.pos[2] = 0.2;
  const far = { L: { tcp: [0.4, 0.4, 0.5], openDeg: 40 }, R: { tcp: [0.4, -0.4, 0.5], openDeg: 40 } };
  let t = 0; while (o.pos[2] > 0 && t < 1) { w.step(1 / 240, far); t += 1 / 240; }
  assert.ok(Math.abs(t - Math.sqrt(0.4 / 9.81)) < 0.01, `fall time ${t}`);
});
test("clock model: healthy clocks agree, a lagging board stands out", () => {
  const spread = (lag) => { let m = 0; for (let k = 0; k < 200; k++) m = Math.max(m, clock.spreadMs(clock.read(1 + k * 0.05, lag))); return m; };
  assert.ok(spread({}) < 12, `healthy ${spread({})}`);
  assert.ok(spread({ right: 68 }) > 60);
  assert.deepEqual(clock.read(2.5, {}), clock.read(2.5, {}));
});
test("jerk estimate recovers a known cubic and ignores a straight line", () => {
  const s = (f) => Array.from({ length: 19 }, (_, i) => ({ t: i / 60, p: f(i / 60) }));
  assert.ok(Math.abs(motion.jerk(s((t) => [3 * t ** 3, 0, 0])) - 18) < 1e-6);
  assert.ok(motion.jerk(s((t) => [0.4 * t, 0.1 * t, 0])) < 1e-6);
});
