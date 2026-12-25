/* Finds how far two clocks are apart by comparing signals that show the same motion.
 *   IMU:    turning speed of the hand         <->  gyroscope
 *   video:  hands moving, turning, gripping   <->  how much the picture changes from frame to frame
 * The stream is shifted step by step. At each shift the known motions are fitted to it as a sum with weights that may not be
 * negative, and the shift with the best fit is the clock offset. Positive: the stream stamps the same moment later.
 * How sure this is depends on the recording, so every estimate comes with its own error margin. On the sample recording, whose
 * offsets are known, IMU offsets are right within 1 ms and video offsets within 7 ms. On two real recordings (docs/modules/data-viewer.md)
 * video was up to 8 ms off, always to the late side, and more than the margin said: an error that every stretch has in common does not
 * show when stretches are compared. least_pm_ms is that lesson: no margin is given that is smaller. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).align = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const HZ = 100, SPAN_S = 0.1;

  /** Index of the last sample at or before x; -1 if x is before the first one. */
  function before(t, x) {
    let a = -1, b = t.length;
    while (b - a > 1) { const m = (a + b) >> 1; if (t[m] <= x) a = m; else b = m; }
    return a;
  }
  /** Usual step between samples: the median. */
  function usual(t) {
    const d = [];
    for (let i = 1; i < t.length; i++) if (t[i] > t[i - 1]) d.push(t[i] - t[i - 1]);
    return d.length ? Float64Array.from(d).sort()[d.length >> 1] : 0;
  }
  /** Moving average over a time window, for samples that need not be evenly spaced. */
  function smooth(t, v, width) {
    const n = t.length, out = new Float64Array(n);
    let a = 0, b = 0, sum = 0, count = 0;
    for (let i = 0; i < n; i++) {
      while (b < n && t[b] <= t[i] + width / 2 + 1e-9) { if (v[b] === v[b]) { sum += v[b]; count++; } b++; }
      while (t[a] < t[i] - width / 2 - 1e-9) { if (v[a] === v[a]) { sum -= v[a]; count--; } a++; }
      out[i] = count ? sum / count : NaN;
    }
    return out;
  }
  /** Values on an even grid; NaN where the source has a hole. */
  function resample(t, v, from, n, step, hole) {
    const out = new Float64Array(n).fill(NaN);
    let i = Math.max(0, before(t, from));
    for (let k = 0; k < n; k++) {
      const x = from + k * step;
      if (x < t[0] || x > t[t.length - 1]) continue;
      while (i + 1 < t.length && t[i + 1] < x) i++;
      const j = Math.min(i + 1, t.length - 1), d = t[j] - t[i];
      if (d <= hole) out[k] = d > 0 ? v[i] + ((v[j] - v[i]) * (x - t[i])) / d : v[i];
    }
    return out;
  }

  /** Speeds from samples about 0.1 s apart. Differences of neighbouring samples would mostly show tracking noise. */
  function spread(t, f) {
    const h = Math.max(1, Math.round(SPAN_S / (usual(t) || SPAN_S) / 2)), n = Math.max(0, t.length - 2 * h), out = { t: new Float64Array(n), v: new Float64Array(n) };
    for (let i = 0; i < n; i++) { const a = i, b = i + 2 * h, d = t[b] - t[a]; out.t[i] = t[i + h]; out.v[i] = d > 0 && d < 3 * SPAN_S ? f(a, b) / d : NaN; }
    return out;
  }
  const speed = ({ t, c }) => spread(t, (a, b) => Math.hypot(c.x[b] - c.x[a], c.y[b] - c.y[a], c.z[b] - c.z[a]));
  const turning = ({ t, c }) => spread(t, (a, b) => 2 * Math.acos(Math.min(1, Math.abs(c.qx[a] * c.qx[b] + c.qy[a] * c.qy[b] + c.qz[a] * c.qz[b] + c.qw[a] * c.qw[b]))));
  const gripping = ({ t, c }) => { const v = c.deg || c.mm; return spread(t, (a, b) => Math.abs(v[b] - v[a])); };
  function gyro({ t, c }) {
    const g = ["gx", "gy", "gz"].map((k) => smooth(t, c[k], SPAN_S));
    return { t, v: Float64Array.from(t, (_, i) => Math.hypot(g[0][i], g[1][i], g[2][i])) };
  }

  /** Best fit of y by non-negative weights, given centred products. Returns the share of y explained. */
  function explained(G, c, syy) {
    const p = c.length, b = new Float64Array(p);
    for (let round = 0; round < 60; round++) {
      let moved = 0;
      for (let i = 0; i < p; i++) {
        if (!(G[i][i] > 1e-12)) continue;
        let r = c[i];
        for (let j = 0; j < p; j++) if (j !== i) r -= G[i][j] * b[j];
        const v = Math.max(0, r / G[i][i]);
        moved = Math.max(moved, Math.abs(v - b[i]) * Math.sqrt(G[i][i]));
        b[i] = v;
      }
      if (moved < 1e-6 * Math.sqrt(syy)) break;
    }
    let s = 0;
    for (let i = 0; i < p; i++) { s += 2 * b[i] * c[i]; for (let j = 0; j < p; j++) s -= b[i] * G[i][j] * b[j]; }
    return Math.max(0, s / syy);
  }
  const PARTS = 6;
  /** Shift with the best fit, from sums per shift: { m, sy, syy, sx[], sxy[], sxx[][] }. */
  function best(sums, p, least) {
    const corr = sums.map((q) => {
      const vy = q.syy - (q.sy * q.sy) / q.m;
      if (q.m < least || !(vy > 1e-12)) return NaN;
      const G = q.sxx.map((r, i) => r.map((_, j) => (i >= j ? q.sxx[i][j] : q.sxx[j][i]) - (q.sx[i] * q.sx[j]) / q.m)), c = q.sxy.map((v, i) => v - (q.sx[i] * q.sy) / q.m);
      return Math.sqrt(explained(G, c, vy));
    });
    let k = -1;
    corr.forEach((v, l) => { if (v === v && (k < 0 || v > corr[k])) k = l; });
    if (k <= 0 || k === corr.length - 1) return { k, corr: k < 0 ? NaN : corr[k] };
    const [a, b, c] = [corr[k - 1], corr[k], corr[k + 1]], bend = a - 2 * b + c;
    return { k, corr: b, at: k + (bend < 0 ? (0.5 * (a - c)) / bend : 0) };
  }
  const nothing = (p) => ({ m: 0, sy: 0, syy: 0, sx: new Float64Array(p), sxy: new Float64Array(p), sxx: Array.from({ length: p }, () => new Float64Array(p)) });
  function add(a, b, sign) {
    a.m += sign * b.m; a.sy += sign * b.sy; a.syy += sign * b.syy;
    b.sx.forEach((_, i) => { a.sx[i] += sign * b.sx[i]; a.sxy[i] += sign * b.sxy[i]; for (let j = 0; j <= i; j++) a.sxx[i][j] += sign * b.sxx[i][j]; });
    return a;
  }

  /** causes: [{ t, v }], sig: { t, v }. Returns { offset_ms, corr, pm_ms }, or { why } when they cannot be compared.
   *  pm_ms: the estimate is repeated with each sixth of the recording left out; two standard errors of those results (jackknife), but at least least_pm_ms. */
  function estimate(causes, sig, opt) {
    const { search_s = 0.6, min_corr = 0.6, min_overlap_s = 3, compress = false, slow_s = 0, least_pm_ms = 0 } = opt || {};
    const refs = causes.filter((r) => r && r.t.length > 20);
    if (!refs.length || !sig || sig.t.length < 20) return { why: "数据太少，对不了时" };
    const step = 1 / HZ, from = refs[0].t[0], n = Math.floor((refs[0].t[refs[0].t.length - 1] - from) * HZ) + 1, L = Math.round(search_s * HZ), f = compress ? Math.sqrt : (x) => x;
    const X = refs.map((r) => resample(r.t, r.v.map(f), from, n, step, 0.12)), y = resample(sig.t, smooth(sig.t, sig.v, SPAN_S).map(f), from - search_s, n + 2 * L, step, Math.max(0.12, 2.5 * usual(sig.t)));
    if (slow_s) {                                            // compare quick changes only: slow drifts match at almost any shift
      const grid = Float64Array.from({ length: y.length }, (_, i) => i * step);
      for (const v of [...X, y]) { const mean = smooth(grid.subarray(0, v.length), v, slow_s); for (let i = 0; i < v.length; i++) v[i] -= mean[i]; }
    }
    const p = X.length, rows = [];
    for (let k = 0; k < n; k++) if (X.every((x) => x[k] === x[k])) rows.push(k);
    const parts = Array.from({ length: PARTS }, () => []), total = [];
    for (let l = 0; l <= 2 * L; l++) {
      total.push(nothing(p));
      for (let part = 0; part < PARTS; part++) {
        const q = nothing(p), end = Math.floor((rows.length * (part + 1)) / PARTS);
        for (let r = Math.floor((rows.length * part) / PARTS); r < end; r++) {
          const k = rows[r], v = y[k + l];
          if (v !== v) continue;
          q.m++; q.sy += v; q.syy += v * v;
          for (let i = 0; i < p; i++) { const a = X[i][k]; q.sx[i] += a; q.sxy[i] += a * v; for (let j = 0; j <= i; j++) q.sxx[i][j] += a * X[j][k]; }
        }
        parts[part].push(q); add(total[l], q, 1);
      }
    }
    const all = best(total, p, min_overlap_s * HZ);
    if (all.k < 0) return { why: `能对比的时间不足 ${min_overlap_s} 秒` };
    if (all.corr < min_corr) return { why: `两边的动作对不上（相关性 ${all.corr.toFixed(2)}，要求 ${min_corr}），或者时差超过 ${search_s * 1000} ms`, corr: all.corr };
    if (all.at == null) return { why: `时差可能超过 ${search_s * 1000} ms`, corr: all.corr };
    const some = parts.map((q) => best(total.map((s, l) => add(add(nothing(p), s, 1), q[l], -1)), p, (min_overlap_s * HZ) / 2)).map((r) => (r.at == null ? NaN : r.at)), mean = some.reduce((a, b) => a + b, 0) / PARTS;
    return { offset_ms: (all.at - L) * step * 1000, corr: all.corr, pm_ms: Math.max(least_pm_ms, 2 * Math.sqrt(((PARTS - 1) / PARTS) * some.reduce((a, b) => a + (b - mean) ** 2, 0)) * step * 1000) };
  }
  /** The scale of a curve: from zero, or from the lowest value, to the highest. null when there is no number to draw. */
  function scale(list, fromZero = true) {
    let lo = Infinity, hi = -Infinity;
    for (const v of list) for (const x of v) if (Number.isFinite(x)) { if (x < lo) lo = x; if (x > hi) hi = x; }
    return hi < lo ? null : { min: fromZero ? Math.min(0, lo) : lo, max: hi > lo ? hi : hi + 1 };
  }

  return { scale, estimate, speed, turning, gripping, gyro, smooth, before, usual, resample };
});
