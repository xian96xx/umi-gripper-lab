/* Where to put the next fixed camera, and what moving one would change. Every number comes from running the
 * visibility analysis again on the changed plan, nothing is guessed. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports, api = node ? factory(require("./camera_model.js"), require("./visibility.js")) : factory(root.EDL.camera, root.EDL.visibility);
  if (node) module.exports = api;
  else (root.EDL = root.EDL || {}).suggest = api;
})(typeof self !== "undefined" ? self : this, function (camera, vis) {
  "use strict";
  /** One number to rank plans: each limit counts up to being met, a little extra beyond it. */
  function score(m, gates) {
    const a = gates.acceptance, part = (v, lim) => Math.min(1, (v || 0) / lim) + 0.15 * (v || 0);
    return 0.36 * part(m.body.vis, a.body_min) + 0.14 * part(m.hands, a.hands_min) + 0.26 * part(m.contact.vis, a.interaction_min) + 0.24 * part(m.multi_view, a.multi_view_min) - 0.004 * m.out_s;
  }
  /** Mounting points along the walls, each aimed at a few spots where the task happens. */
  function candidates(world, F, make) {
    const [x0, y0, x1, y1] = world.size, m = 0.25, out = [], heights = [Math.min(2.2, world.height - 0.3), world.height - 0.3].filter((h, i, a) => a.indexOf(h) === i), spots = [];
    // Spots: the task split into three equal stretches by time.
    for (let k = 0; k < 3; k++) { let x = 0, y = 0, c = 0; for (let f = Math.floor((k * F.n) / 3); f < Math.floor(((k + 1) * F.n) / 3); f++) { x += F.root[3 * f]; y += F.root[3 * f + 1]; c++; } spots.push([x / c, y / c, 0.9]); }
    spots.push([spots.reduce((s, p) => s + p[0], 0) / 3, spots.reduce((s, p) => s + p[1], 0) / 3, 0.9]);
    const nx = Math.max(2, Math.round((x1 - x0) / 1.6)), ny = Math.max(2, Math.round((y1 - y0) / 1.6)), wall = [];
    for (let i = 0; i <= nx; i++) { const x = x0 + m + ((x1 - x0 - 2 * m) * i) / nx; wall.push([x, y0 + m], [x, y1 - m]); }
    for (let j = 1; j < ny; j++) { const y = y0 + m + ((y1 - y0 - 2 * m) * j) / ny; wall.push([x0 + m, y], [x1 - m, y]); }
    for (const [x, y] of wall) for (const h of heights) for (const s of spots) if (Math.hypot(s[0] - x, s[1] - y) > 1.2) { const p = [x, y, h]; out.push(make({ p: p.map((v) => Math.round(v * 100) / 100), r: camera.aim(p, s).map((v) => Math.round(v * 10) / 10) })); }
    return out;
  }
  /** Best next fixed camera for a plan. results are the analyses of the cameras it already has, on the same samples. */
  function* next(world, F, S, gates, results, make) {
    const list = candidates(world, F, make), before = vis.combine(results, F, gates, S);
    let best = null;
    for (let i = 0; i < list.length; i++) {
      const r = vis.finish(vis.analyse(list[i], F, S)), m = vis.combine([...results, r], F, gates, S), s = score(m, gates);
      if (!best || s > best.score + 1e-9) best = { camera: list[i], result: r, score: s, after: m };
      yield i / list.length;
    }
    return { ...best, before, tried: list.length };
  }
  /** Small changes to the fixed cameras of a plan that really help, best first. */
  function* improve(world, F, S, gates, cams, results) {
    const base = vis.combine(results, F, gates, S), s0 = score(base, gates), out = [];
    let mx = 0, my = 0; for (let f = 0; f < F.n; f++) { mx += F.root[3 * f] / F.n; my += F.root[3 * f + 1] / F.n; }
    for (let i = 0; i < cams.length; i++) {
      const c = cams[i]; if (c.mount !== "world") continue;
      const top = world.height - 0.2, tries = [];
      for (const dz of [0.4, -0.4]) if (c.p[2] + dz > 1.0 && c.p[2] + dz <= top) tries.push([`把 ${c.id} ${dz > 0 ? "升高" : "降低"} 0.4 米（到 ${(c.p[2] + dz).toFixed(1)} 米）`, { p: [c.p[0], c.p[1], c.p[2] + dz] }]);
      for (const d of [10, -10]) tries.push([`把 ${c.id} 向${d > 0 ? "左" : "右"}转 10 度`, { r: [c.r[0], c.r[1], c.r[2] + d] }], [`把 ${c.id} 向${d > 0 ? "下" : "上"}俯仰 10 度`, { r: [c.r[0], Math.min(85, c.r[1] + d), c.r[2]] }]);
      tries.push([`把 ${c.id} 对准任务中心`, { r: camera.aim(c.p, [mx, my, 0.9]) }]);
      if (c.hfov <= 100) tries.push([`把 ${c.id} 的水平视场角加大到 ${Math.round(c.hfov + 15)} 度`, { hfov: c.hfov + 15 }]);
      for (const [text, change] of tries) {
        const r = vis.finish(vis.analyse({ ...c, ...change }, F, S)), m = vis.combine(results.map((q, j) => (j === i ? r : q)), F, gates, S), gain = score(m, gates) - s0;
        if (gain > 0.004) out.push({ id: c.id, text, change, gain, before: base, after: m });
        yield i / cams.length;
      }
    }
    // One best change per camera is enough to act on.
    const seen = new Set();
    return out.sort((a, b) => b.gain - a.gain).filter((x) => !seen.has(x.id) && seen.add(x.id));
  }
  return { score, candidates, next, improve };
});
