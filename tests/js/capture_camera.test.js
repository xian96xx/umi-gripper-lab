// Camera model: intrinsics, extrinsics and projection agree with each other.
const test = require("node:test"), assert = require("node:assert/strict");
const { gates, camera } = require("./capture_kit.js"), near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);
const c = camera.create(gates.camera_types, "exo", { id: "Exo-1", p: [1, 2, 2.5], r: [5, 25, -40] });

test("field of view, focal length and pixels belong together", () => {
  near(camera.hfovFromV(c, camera.vfov(c)), c.hfov, 1e-6); near(camera.hfovFromMm(c, camera.focalMm(c)), c.hfov, 1e-6);
  const K = camera.K(c); near(2 * Math.atan(c.resolution[0] / 2 / K[0][0]) * 180 / Math.PI, c.hfov, 1e-6); assert.equal(K[0][0], K[1][1]); assert.deepEqual([K[0][2], K[1][2]], [1920, 1080]);
});
test("extrinsics are a rigid transform and its inverse, OpenCV axes", () => {
  const { T_world_camera: A, T_camera_world: B } = camera.extrinsics(camera.pose(c));
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) near([0, 1, 2, 3].reduce((s, k) => s + A[i][k] * B[k][j], 0), i === j ? 1 : 0, 1e-12);
  const col = (j) => [A[0][j], A[1][j], A[2][j]], [x, y, z] = [0, 1, 2].map(col); near(x[0] * (y[1] * z[2] - y[2] * z[1]) - y[0] * (x[1] * z[2] - x[2] * z[1]) + z[0] * (x[1] * y[2] - x[2] * y[1]), 1, 1e-9);
  assert.ok(z[2] < 0 && y[2] < 0);                         // looks down, picture y points down
});
test("K times extrinsics gives the same pixel as project()", () => {
  const P = camera.pose(c), T = camera.extrinsics(P).T_camera_world, K = camera.K(c), w = [4.2, 0.3, 1.1, 1], q = [0, 1, 2].map((i) => T[i].reduce((s, v, j) => s + v * w[j], 0)), p = camera.project(c, P, w);
  near(p.u, (K[0][0] * q[0]) / q[2] + K[0][2], 1e-6); near(p.v, (K[1][1] * q[1]) / q[2] + K[1][2], 1e-6); near(p.z, q[2]);
});
test("aim puts the target in the middle of the picture", () => {
  const p = [0.3, 0.4, 2.8], t = [5, 3, 0.9], k = { ...c, p, r: camera.aim(p, t) }, q = camera.project(k, camera.pose(k), t);
  near(q.u, 1920, 1e-6); near(q.v, 1080, 1e-6);
});
test("roll turns the picture, not the view direction", () => {
  const A = camera.pose({ ...c, r: [0, 25, -40] }), B = camera.pose({ ...c, r: [90, 25, -40] });
  for (let i = 0; i < 3; i++) near(A.f[i], B.f[i], 1e-12); near(Math.abs(A.u[2] * B.u[2] + A.u[0] * B.u[0] + A.u[1] * B.u[1]), 0, 1e-12);
});
test("impossible settings are refused", () => { assert.equal(camera.check(c).length, 0); assert.ok(camera.check({ ...c, hfov: 175 }).length && camera.check({ ...c, near: 5, far: 1 }).length && camera.check({ ...c, fps: 0 }).length); });
test("the floor footprint holds exactly the floor points inside the picture", () => {
  const size = [0, 0, 8, 6], inside = (poly, x, y) => { let k = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [ax, ay] = poly[i], [bx, by] = poly[j]; if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) k = !k; } return k; };
  for (const r of [[0, 25, 30], [12, 40, 200], [0, 85, 0], [0, -30, 90]]) {
    const k = { ...c, p: [2.1, 2.3, 2.5], r, near: 0.1, far: 5 }, P = camera.pose(k), poly = camera.footprint(k, P, size); let same = 0, all = 0;
    for (let x = 0.05; x < 8; x += 0.1) for (let y = 0.05; y < 6; y += 0.1) { all++; const q = camera.project(k, P, [x, y, 0]); if ((q !== null && q.inside && q.z >= k.near) === inside(poly, x, y)) same++; }
    assert.ok(same / all > 0.995, `${r}: ${(100 * same / all).toFixed(1)} % of the floor agrees`);
  }
});
