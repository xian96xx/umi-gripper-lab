// The gripper does not go through things: every frame of every demo, and a hand that a person drives by hand.
const test = require("node:test"), assert = require("node:assert/strict"), path = require("node:path");
const ROOT = path.resolve(__dirname, "../.."), js = (p) => require(path.join(ROOT, "web/js", p));
global.window = {};
require(path.join(ROOT, "web/assets_3d.js"));
const A = global.window.UMI_ASSETS_3D, K = js("simulation/kinematics.js"), D = js("simulation/demo_programs.js"), P = js("simulation/preview_track.js"), C = js("simulation/collisions.js"), { ManualHands } = js("simulation/manual_hands.js");
const solids = C.of(A), HZ = 60, near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a}, expected ${b} ± ${tol}`);
const track = (s, variant, props = s.props) => P.build({ specs: A.kinematic_specs, props, tasks: s.tasks, demo: s.demo, variant });

/** Manual mode in a scene. go() drives until the hands have settled and checks every frame against what is drawn. */
function bench(scene, move) {
  const s = A.scenes[scene], world = new K.KinematicWorld(A.kinematic_specs), home = { L: { pos: [-0.25, 0.01, 0.2], open: 48 }, R: { pos: [0.25, -0.12, 0.2], open: 48 } };
  world.load(s.props.map((p) => ({ ...p, ...(move || {})[p.id] })), s.tasks);
  const m = new ManualHands(world, solids, home), said = new Set();
  return { world, m, said, at: (id) => m[id].follower.p, go(id, p, seconds = 1.5) {
    m.set(id, p);
    for (let k = 0; k < seconds * HZ; k++) {
      const now = m.step(1 / HZ);
      for (const x of m.stops) said.add(x.hand + x.id);
      for (const h of ["L", "R"]) { const o = h === "L" ? "R" : "L", bad = solids.hits(world, h, { tcp: now[h].tcp, deg: m[h].jaw }, { tcp: now[o].tcp, deg: m[o].jaw }); assert.deepEqual(bad, {}, `hand ${h} at ${now[h].tcp.map((v) => v.toFixed(3))}`); }
    }
    return m[id].follower.p.slice();
  } };
}

test("every drawn shape is closed, and its cells have the right volume", () => {
  for (const id of [...Object.keys(C.PARTS), ...Object.keys(A.scene_objects), "cup_obj", "peg_obj", "socket_block"]) {
    const s = solids.shape(id);
    assert.equal(s.open, 0, id);
    assert.ok(s.points.length > 600, `${id}: ${s.points.length / 3} points`);
  }
  const cm3 = (s) => s.full.reduce((a, b) => a + b, 0) / 1000;
  near(cm3(solids.shape("peg_obj")), Math.PI * 1.0 ** 2 * 7.8, 0.3, "peg");
  const box = C.fromMeshes([{ v: [0, 0, 0, 0.02, 0, 0, 0.02, 0.03, 0, 0, 0.03, 0, 0, 0, 0.04, 0.02, 0, 0.04, 0.02, 0.03, 0.04, 0, 0.03, 0.04], f: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7] }]);
  near(cm3(box), 24, 0.01, "box of 20 x 30 x 40 mm");
  const at = (x) => ({ m: C.turnZ(0), t: [x, 0, 0], s: 1 });
  assert.equal(C.count(box, at(0), box, at(0.0205)), 0, "side by side");
  assert.ok(C.count(box, at(0), box, at(0.017)) > 0, "3 mm inside each other");
});
test("the drawn pads leave the gap that the opening stands for, and never cross", () => {
  for (const mm of [6, 20, 35, 45, 64, 80]) {
    const a = (solids.fingerDeg(K.openForGap(mm)) * Math.PI) / 360, gap = Math.min(...solids.pad.map(([x, z]) => 2000 * (x * Math.cos(a) + z * Math.sin(a))));
    near(gap, mm, 0.1, `gap for an object of ${mm} mm`);
  }
  for (let d = 0; d <= 110; d++) { assert.ok(solids.fingerDeg(d) <= d + 1e-3 && d - solids.fingerDeg(d) < 2.5, `${d}`); assert.ok(solids.fingerDeg(d + 1) > solids.fingerDeg(d)); }
});
for (const s of Object.values(A.scenes)) test(`${s.scene_id}: no gripper goes through anything in any frame of any demo`, () => {
  for (const v of D.VARIANTS) assert.deepEqual(solids.scan(track(s, v.id), s.props, A.kinematic_specs, 1), [], v.id);
});
test("a demo says so when something has been put in its way", () => {
  const s = A.scenes.retail_pack, props = s.props.map((p) => (p.id === "pen_1" ? { ...p, pos: [-0.2, 0.03, 0] } : p));
  const hit = solids.scan(track(s, "standard", props), props, A.kinematic_specs).find((h) => h.id === "pen_1");
  assert.equal(hit.hand, "L");
  assert.ok(hit.t > 0.5 && hit.t < 2, `${hit.t} s`);
});

test("by hand: the gripper stops at the box, slides along it and comes away again", () => {
  const b = bench("retail_pack");
  b.go("L", { z: 0.06 });
  const wall = b.go("L", { x: -0.1 });                       // the box stands between x = -172 and -28 mm
  assert.ok(wall[0] < -0.2, `stopped at ${wall[0]}`);
  assert.ok(b.said.has("Lbin_1"));
  const along = b.go("L", { x: -0.1, y: 0.0 });
  near(along[1], 0.0, 0.002, "free to move along the wall");
  assert.ok(along[0] < -0.2);
  near(b.go("L", { x: -0.3 })[0], -0.3, 0.002, "free to go back");
  near(b.go("L", { z: 0.2 })[2], 0.2, 0.002, "up");
  b.go("L", { x: -0.18, y: 0.03, open: 1 });
  const down = b.go("L", { z: 0.03 });                       // closed, the right finger is above the wall
  near(down[2], 0.074 + 0.004, 0.002, "the finger stands on the rim");
});
test("by hand: the two grippers cannot be in the same place", () => {
  const b = bench("kitchen_prep", { tray_main: { pos: [0, 0.3, 0] } });
  b.go("L", { x: 0, y: -0.1, z: 0.1 });
  const r = b.go("R", { x: 0, y: -0.1, z: 0.1 });
  assert.ok(r[0] > 0.09, `right hand stopped at ${r[0]}`);
  assert.ok(b.said.has("RL"));
});
test("by hand: picking up, packing and letting go still works, and what the hand carries stops at the box as well", () => {
  const b = bench("retail_pack"), bottle = b.world.get("btl_r");
  b.go("R", { x: 0.2, y: -0.02 }); b.go("R", { z: 0.05 }); b.go("R", { open: 14 });
  assert.equal(bottle.heldBy, "R");
  b.go("R", { z: 0.1 });
  const low = b.go("R", { x: -0.1, y: 0.03 }, 2);            // too low: the bottle meets the wall at x = -28 mm
  near(low[0], -0.0275 + 0.0223, 0.004, "bottle against the wall");
  assert.ok(b.said.has("R+bin_1"));
  near(bottle.pos[2] + 0.05, low[2], 0.003, "the bottle did not climb the wall");
  b.go("R", { z: 0.185 }); b.go("R", { x: -0.1, y: 0.03 }, 2);
  b.go("R", { z: 0.05 }, 2);
  near(bottle.pos[2], b.world.supportAt(bottle, -0.1, 0.03), 0.002, "bottle on the floor of the box");
  b.go("R", { open: 46 });
  assert.equal(bottle.heldBy, null);
  b.go("R", { z: 0.2 }, 2);
  assert.ok(b.world.tasks[0].fsm.done, b.world.tasks[0].fsm.events.map((e) => e.event).join(", "));
});
test("by hand: a hand that something was put into can leave, but not go further in", () => {
  const b = bench("retail_pack");
  b.go("L", { z: 0.06, x: -0.3 });
  b.world.get("bin_1").pos[0] = -0.175;                      // its wall is now where the right finger is
  const n = (p) => solids.hits(b.world, "L", { tcp: p, deg: b.m.L.jaw }, null).bin_1 || 0, before = n(b.at("L"));
  assert.ok(before > 0);
  b.m.set("L", { z: 0.25 });
  for (let k = 0, last = before; k < 120; k++) { b.m.step(1 / HZ); const now = n(b.at("L")); assert.ok(now <= last); last = now; }
  near(b.at("L")[2], 0.25, 0.002, "out");
});
