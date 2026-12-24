/* Capture plans: sets of cameras that are compared on the same task. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports, api = node ? factory(require("./camera_model.js"), require("./visibility.js")) : factory(root.EDL.camera, root.EDL.visibility);
  if (node) module.exports = api;
  else (root.EDL = root.EDL || {}).plans = api;
})(typeof self !== "undefined" ? self : this, function (camera, vis) {
  "use strict";
  const recolor = (cams) => { cams.forEach((c, i) => { c.color = camera.COLORS[i % camera.COLORS.length]; }); return cams; };
  /** A to E, as in the brief. */
  function presets(layout, types) {
    const exo = (i) => camera.create(types, "exo", { id: `Exo-${i + 1}`, p: [...layout.exo[i][0]], r: [...layout.exo[i][1]] }), body = (t) => camera.create(types, t, { id: types[t].short });
    const mk = (id, name, cams) => ({ id, name, builtin: true, cams: recolor(cams) });
    return [mk("A", "A 单 Exo", [exo(0)]), mk("B", "B 双 Exo", [exo(0), exo(1)]), mk("C", "C 三 Exo", [exo(0), exo(1), exo(2)]), mk("D", "D 双 Exo + Ego", [exo(0), exo(1), body("ego")]), mk("E", "E 双 Exo + Ego + 双 Wrist", [exo(0), exo(1), body("ego"), body("wrist_l"), body("wrist_r")])];
  }
  /** Next free ID for a camera type, like Exo-3. */
  function freeId(cams, short) {
    if (short !== "Exo" && !cams.some((c) => c.id === short)) return short;
    for (let i = 1; ; i++) if (!cams.some((c) => c.id === `${short}-${i}`)) return `${short}-${i}`;
  }
  const active = (cams) => cams.filter((c) => c.on && !camera.check(c).length), cost = (cams) => cams.filter((c) => c.on).reduce((s, c) => s + (Number(c.unit_price) || 0), 0);
  /** Table row for one plan. analyse(cam) returns the per-camera result. */
  function evaluate(plan, analyse, F, gates, S) {
    const on = active(plan.cams), m = vis.combine(on.map(analyse), F, gates, S), a = vis.accept(m, gates);
    return { id: plan.id, name: plan.name, cameras: on.length, cost: cost(plan.cams), metrics: m, accept: a, ok: a.ok };
  }
  /** Cheapest plan that meets every limit, or null. */
  const cheapest = (rows) => rows.filter((r) => r.ok).sort((a, b) => a.cost - b.cost || a.cameras - b.cameras)[0] || null;
  /** Try every subset of the given cameras (at most 10) and keep the cheapest that passes, else the best scoring one. */
  function cheapestSubset(cams, analyse, F, gates, S, score) {
    const list = active(cams).slice(0, 10), results = list.map(analyse);
    let best = null, tried = 0;
    for (let mask = 1; mask < 1 << list.length; mask++) {
      const pick = list.filter((_, i) => mask & (1 << i)), m = vis.combine(results.filter((_, i) => mask & (1 << i)), F, gates, S), ok = vis.accept(m, gates).ok, c = cost(pick), s = score(m, gates);
      tried++;
      if (!best || (ok && !best.ok) || (ok === best.ok && (ok ? c < best.cost || (c === best.cost && s > best.score) : s > best.score))) best = { cams: pick, metrics: m, ok, cost: c, score: s };
    }
    return best && { ...best, tried };
  }
  /** Read plans that were saved or edited elsewhere. Returns null when they cannot be used. */
  function parse(raw, types) {
    if (!Array.isArray(raw)) return null;
    const num = (v) => typeof v === "number" && isFinite(v), out = [];
    for (const p of raw) {
      if (!p || typeof p.name !== "string" || !Array.isArray(p.cams)) return null;
      const cams = [];
      for (const c of p.cams) { if (!c || !types[c.type] || !Array.isArray(c.p) || c.p.length !== 3 || !c.p.every(num) || !Array.isArray(c.r) || c.r.length !== 3 || !c.r.every(num) || !num(c.hfov)) return null; cams.push(camera.create(types, c.type, c)); }
      out.push({ id: String(p.id), name: p.name, builtin: !!p.builtin, cams });
    }
    return out;
  }
  return { presets, freeId, active, cost, evaluate, cheapest, cheapestSubset, parse, recolor };
});
