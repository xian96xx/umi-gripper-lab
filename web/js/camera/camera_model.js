/* Pinhole cameras of a capture plan: intrinsics, extrinsics, mounts. World is x, y on the floor and z up, metres.
 * Rotation is in degrees about the world axes: X roll, Y pitch (positive looks down), Z yaw; zero looks along +x. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).camera = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const D = Math.PI / 180, clone = (o) => JSON.parse(JSON.stringify(o)), COLORS = ["#2f7de1", "#e07b1a", "#1f9d6b", "#a04fc4", "#d64545", "#0f97a8", "#8a7a1f", "#d1589a"];

  /** New camera of a type. Fields missing in opt come from the configuration. */
  function create(types, type, opt) {
    const t = types[type], c = { id: "", type, name: t.label, mount: t.mount, p: t.p ? [...t.p] : [0, 0, 2.2], r: t.r ? [...t.r] : [0, 25, 0], hfov: t.hfov, resolution: [...t.resolution], fps: t.fps, near: t.near, far: t.far, sensor_mm: t.sensor_mm, offset_ms: 0, unit_price: t.unit_price, on: true, color: COLORS[0] };
    return Object.assign(c, clone(opt || {}));
  }
  const vfov = (c) => (2 * Math.atan((Math.tan((c.hfov * D) / 2) * c.resolution[1]) / c.resolution[0])) / D;
  const hfovFromV = (c, v) => (2 * Math.atan((Math.tan((v * D) / 2) * c.resolution[0]) / c.resolution[1])) / D;
  const focalPx = (c) => c.resolution[0] / 2 / Math.tan((c.hfov * D) / 2);
  const focalMm = (c) => c.sensor_mm / 2 / Math.tan((c.hfov * D) / 2);
  const hfovFromMm = (c, f) => (2 * Math.atan(c.sensor_mm / 2 / f)) / D;
  const K = (c) => { const f = focalPx(c); return [[f, 0, c.resolution[0] / 2], [0, f, c.resolution[1] / 2], [0, 0, 1]]; };

  const mul = (A, B) => { const C = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[3 * i + j] = A[3 * i] * B[j] + A[3 * i + 1] * B[3 + j] + A[3 * i + 2] * B[6 + j]; return C; };
  /** Rz(yaw) Ry(pitch) Rx(roll), row-major. Columns are the camera's forward, left and up. */
  function rotation(r) {
    const [a, b, c] = [r[0] * D, r[1] * D, r[2] * D], [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
    return [cc * cb, cc * sb * sa - sc * ca, cc * sb * ca + sc * sa, sc * cb, sc * sb * sa + cc * ca, sc * sb * ca - cc * sa, -sb, cb * sa, cb * ca];
  }
  /** Pose in the world: { o, f, l, u } = origin, forward, left, up. frame is the mount (12 numbers: R row-major, then position) or null. */
  function pose(c, frame) {
    let R = rotation(c.r), o = c.p;
    if (frame) { const M = Array.from(frame).slice(0, 9); o = [0, 1, 2].map((i) => frame[9 + i] + M[3 * i] * c.p[0] + M[3 * i + 1] * c.p[1] + M[3 * i + 2] * c.p[2]); R = mul(M, R); }
    return { o: [...o], f: [R[0], R[3], R[6]], l: [R[1], R[4], R[7]], u: [R[2], R[5], R[8]] };
  }
  /** 4x4 matrices in the OpenCV camera convention (x right, y down, z forward). */
  function extrinsics(P) {
    const x = P.l.map((v) => -v), y = P.u.map((v) => -v), z = P.f, o = P.o, row = (a) => [...a, -(a[0] * o[0] + a[1] * o[1] + a[2] * o[2])];
    return { T_world_camera: [0, 1, 2].map((i) => [x[i], y[i], z[i], o[i]]).concat([[0, 0, 0, 1]]), T_camera_world: [row(x), row(y), row(z), [0, 0, 0, 1]] };
  }
  /** Pixel position and depth of a world point, or null behind the camera. */
  function project(c, P, p) {
    const d = [p[0] - P.o[0], p[1] - P.o[1], p[2] - P.o[2]], z = d[0] * P.f[0] + d[1] * P.f[1] + d[2] * P.f[2];
    if (z < c.near) return null;
    const f = focalPx(c), u = c.resolution[0] / 2 - (f * (d[0] * P.l[0] + d[1] * P.l[1] + d[2] * P.l[2])) / z, v = c.resolution[1] / 2 - (f * (d[0] * P.u[0] + d[1] * P.u[1] + d[2] * P.u[2])) / z;
    return { u, v, z, inside: u >= 0 && v >= 0 && u <= c.resolution[0] && v <= c.resolution[1] && z <= c.far };
  }
  /** Rotation that makes a fixed camera at p look at target. */
  function aim(p, target) {
    const d = [target[0] - p[0], target[1] - p[1], target[2] - p[2]];
    return [0, Math.atan2(-d[2], Math.hypot(d[0], d[1])) / D, Math.atan2(d[1], d[0]) / D];
  }
  /** The part of the floor rectangle [x0, y0, x1, y1] inside the picture, as a polygon. Obstacles are not considered. */
  function footprint(c, P, size) {
    const th = Math.tan((c.hfov * D) / 2), tv = (th * c.resolution[1]) / c.resolution[0], at = (p, a) => (p[0] - P.o[0]) * a[0] + (p[1] - P.o[1]) * a[1] - P.o[2] * a[2];
    const mix = (a, k, b) => a.map((x, i) => x + k * b[i]), planes = [[P.f, -c.near], [mix(P.f.map((x) => x * th), 1, P.l), 0], [mix(P.f.map((x) => x * th), -1, P.l), 0], [mix(P.f.map((x) => x * tv), 1, P.u), 0], [mix(P.f.map((x) => x * tv), -1, P.u), 0], [P.f.map((x) => -x), c.far]];
    let poly = [[size[0], size[1]], [size[2], size[1]], [size[2], size[3]], [size[0], size[3]]];
    for (const [n, w] of planes) {
      const out = [];
      for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], da = at(a, n) + w, db = at(b, n) + w; if (da >= 0) out.push(a); if (da >= 0 !== db >= 0) { const u = da / (da - db); out.push([a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1])]); } }
      poly = out;
    }
    return poly;
  }
  /** Things that would make a camera meaningless. */
  function check(c) {
    const e = [];
    if (!(c.hfov >= 5 && c.hfov <= 160)) e.push("水平视场角要在 5 到 160 度之间");
    if (!(c.near > 0 && c.far > c.near)) e.push("远裁剪面要大于近裁剪面");
    if (!(c.resolution[0] >= 64 && c.resolution[1] >= 64)) e.push("分辨率太小");
    if (!(c.fps > 0)) e.push("帧率要大于 0");
    return e;
  }
  return { create, vfov, hfovFromV, focalPx, focalMm, hfovFromMm, K, rotation, pose, extrinsics, project, aim, footprint, check, clone, COLORS };
});
