/* Walking route around furniture: A* on a 10 cm grid, then straightened. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).route = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const CELL = 0.1;
  /** True when the straight line keeps clear. free(x, y) tells whether a person can be there. */
  function clear(a, b, free) {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.05));
    for (let i = 0; i <= n; i++) if (!free(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n)) return false;
    return true;
  }
  /** Way points from a to b (b included, a not), or null when there is no way through. */
  function plan(a, b, size, free) {
    if (clear(a, b, free)) return [b];
    const [x0, y0, x1, y1] = size, nx = Math.ceil((x1 - x0) / CELL) + 1, ny = Math.ceil((y1 - y0) / CELL) + 1, N = nx * ny;
    const cell = (p) => Math.min(nx - 1, Math.max(0, Math.round((p[0] - x0) / CELL))) + nx * Math.min(ny - 1, Math.max(0, Math.round((p[1] - y0) / CELL)));
    const at = (i) => [x0 + (i % nx) * CELL, y0 + Math.floor(i / nx) * CELL], S = cell(a), G = cell(b), g = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), done = new Uint8Array(N);
    const h = (i) => { const p = at(i), q = at(G); return Math.hypot(p[0] - q[0], p[1] - q[1]); }, heap = [[h(S), S]];
    const push = (e) => { let i = heap.push(e) - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= e[0]) break; heap[i] = heap[p]; i = p; } heap[i] = e; };
    const pop = () => { const top = heap[0], e = heap.pop(); if (heap.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= e[0]) break; heap[i] = heap[c]; i = c; } heap[i] = e; } return top; };
    g[S] = 0;
    while (heap.length) {
      const i = pop()[1];
      if (i === G) break;
      if (done[i]) continue;
      done[i] = 1;
      const x = i % nx, y = Math.floor(i / nx);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const u = x + dx, w = y + dy;
        if ((!dx && !dy) || u < 0 || w < 0 || u >= nx || w >= ny) continue;
        const j = u + nx * w, c = g[i] + CELL * Math.hypot(dx, dy);
        if (done[j] || c >= g[j] || (j !== G && !free(...at(j)))) continue;
        g[j] = c; from[j] = i; push([c + h(j), j]);
      }
    }
    if (from[G] < 0) return null;
    const raw = [b];
    for (let i = from[G]; i !== S && i >= 0; i = from[i]) raw.unshift(at(i));
    raw.unshift(a);
    const out = [];
    for (let i = 0; i < raw.length - 1;) { let j = raw.length - 1; while (j > i + 1 && !clear(raw[i], raw[j], free)) j--; out.push(raw[j]); i = j; }
    return out;
  }
  return { plan, clear };
});
