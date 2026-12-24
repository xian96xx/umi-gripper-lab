/* Jerk from recent hand positions. Same definition as metrics.jerk_p98 in Python: fit a quartic
 * over a 0.30 s window and take the third derivative at the window centre. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).motion = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const WINDOW_S = 0.3, DEG = 4;

  function solve(A, b) {
    const n = b.length, M = A.map((r, i) => r.concat([b[i]]));
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-12) return null;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map((r, i) => r[n] / r[i]);
  }
  /** samples: [{t, p:[x,y,z]}], ordered. Returns |jerk| in m/s^3 at the window centre, or null. */
  function jerk(samples) {
    if (samples.length < DEG + 4) return null;
    const t0 = samples[0].t, t1 = samples[samples.length - 1].t, h = (t1 - t0) / 2, tc = (t0 + t1) / 2;
    if (h < WINDOW_S * 0.4) return null;
    const u = samples.map((s) => (s.t - tc) / h), S = [];
    for (let k = 0; k <= 2 * DEG; k++) S.push(u.reduce((a, x) => a + x ** k, 0));
    const A = Array.from({ length: DEG + 1 }, (_, i) => Array.from({ length: DEG + 1 }, (_, j) => S[i + j]));
    let sum = 0;
    for (let ax = 0; ax < 3; ax++) {
      const b = Array.from({ length: DEG + 1 }, (_, i) => samples.reduce((a, s, n) => a + s.p[ax] * u[n] ** i, 0));
      const c = solve(A, b);
      if (!c) return null;
      sum += (6 * c[3] / h ** 3) ** 2;
    }
    return Math.sqrt(sum);
  }
  /** Same estimate for a whole evenly sampled run (xyz packed). NaN where the window does not fit. */
  function jerkSeries(xyz, hz) {
    const n = xyz.length / 3, half = Math.round((WINDOW_S * hz) / 2), out = new Float32Array(n).fill(NaN), h = half / hz;
    const u = Array.from({ length: 2 * half + 1 }, (_, i) => (i - half) / half);
    const A = Array.from({ length: DEG + 1 }, (_, i) => Array.from({ length: DEG + 1 }, (_, j) => u.reduce((s, x) => s + x ** (i + j), 0)));
    const row = solve(A, [0, 0, 0, 1, 0]);                       // third-order row of the inverse (A is symmetric)
    const w = u.map((x) => (6 / h ** 3) * row.reduce((s, c, i) => s + c * x ** i, 0));
    for (let k = half; k < n - half; k++) {
      let sum = 0;
      for (let ax = 0; ax < 3; ax++) { let v = 0; for (let i = -half; i <= half; i++) v += w[i + half] * xyz[3 * (k + i) + ax]; sum += v * v; }
      out[k] = Math.sqrt(sum);
    }
    return out;
  }
  class Tracker {
    constructor() { this.buf = []; }
    push(t, p) {
      if (this.buf.length && t <= this.buf[this.buf.length - 1].t) this.buf = [];
      this.buf.push({ t, p: p.slice() });
      while (this.buf.length && t - this.buf[0].t > WINDOW_S + 1e-9) this.buf.shift();
      return jerk(this.buf);
    }
  }
  return { jerk, jerkSeries, Tracker, WINDOW_S };
});
