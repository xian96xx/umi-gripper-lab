/* Decodes the MuJoCo trajectories written by pilot_batch.py and samples them at any time.
 * Units after decoding: metres, degrees of full jaw opening, quaternion (w, x, y, z). */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).physics = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const scaled = (a, s) => Float32Array.from(a, (v) => v * s);
  function decode(p) {
    return { hz: p.hz, n: p.n, duration: (p.n - 1) / p.hz, tcp: scaled(p.tcp, 1e-4), jaw: scaled(p.jaw, 0.1), obj: scaled(p.obj, 1e-4), oq: scaled(p.oq, 1e-3), gq: p.gq ? scaled(p.gq, 1e-3) : null };
  }
  function lerp3(a, i, j, u) { return [0, 1, 2].map((k) => a[3 * i + k] + (a[3 * j + k] - a[3 * i + k]) * u); }
  function nlerp(a, i, j, u) {
    let dot = 0;
    for (let k = 0; k < 4; k++) dot += a[4 * i + k] * a[4 * j + k];
    const s = dot < 0 ? -1 : 1, q = [0, 1, 2, 3].map((k) => a[4 * i + k] * (1 - u) + s * a[4 * j + k] * u), n = Math.hypot(...q) || 1;
    return q.map((v) => v / n);
  }
  /** State at time t; before the start and after the end the first and last frames are held. */
  function at(d, t) {
    const x = Math.min(d.n - 1, Math.max(0, t * d.hz)), i = Math.floor(x), j = Math.min(d.n - 1, i + 1), u = x - i;
    return { tcp: lerp3(d.tcp, i, j, u), jaw: d.jaw[i] + (d.jaw[j] - d.jaw[i]) * u, obj: lerp3(d.obj, i, j, u), oq: nlerp(d.oq, i, j, u), gq: d.gq ? nlerp(d.gq, i, j, u) : [1, 0, 0, 0] };
  }
  const heights = (d) => Float32Array.from({ length: d.n }, (_, i) => d.obj[3 * i + 2] * 1000);
  /** Distance between the object in the recording and in the replay, in mm, at every frame. */
  function objectGap(a, b) {
    const n = Math.max(a.n, b.n), out = new Float32Array(n);
    for (let i = 0; i < n; i++) { const p = at(a, i / a.hz).obj, q = at(b, i / a.hz).obj; out[i] = 1000 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); }
    return out;
  }
  return { decode, at, heights, objectGap };
});
