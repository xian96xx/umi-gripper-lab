/* What is missing for an order and what to record next. New recordings only help where a cap still has room, so the plan keeps to the caps. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports, api = node ? factory(require("./model.js")) : factory(root.EDL.assetModel);
  if (node) module.exports = api; else (root.EDL = root.EDL || {}).recollect = api;
})(typeof self !== "undefined" ? self : this, function (M) {
  "use strict";
  const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
  /** Seconds missing per domain, and how much qualified data is there but blocked by a cap. A quota counts as met when less than one usual episode is missing. */
  function gaps(result) {
    const { order, usage, pool, rows } = result, T = order.target_hours * 3600, usual = median(result.scope.map((e) => e.processed_s));
    return Object.entries(order.domains).filter(([, share]) => share > 0).map(([domain, share]) => {
      const u = usage.find((x) => x.dim === "domain" && x.value === domain) || { used: 0, supply: 0 }, quota = share * T, by = new Map();
      for (const e of pool) { const r = rows.get(e.episode_id); if (r.state === "spare" && r.domain === domain && r.why[0].key !== "domain") for (const w of r.why) if (w.key !== "domain") by.set(w.zh, (by.get(w.zh) || 0) + e.processed_s); }
      const gap = Math.max(0, quota - u.used);
      return { domain, quota, accepted: u.used, qualified: u.supply, gap, met: gap < Math.max(1, usual), blocked: [...by].map(([zh, s]) => ({ zh, s })).sort((a, b) => b.s - a.s) };
    });
  }

  /** Values of a cap that are full or nearly full, so new recordings should come from somewhere else. */
  const full = (result, dim) => result.usage.filter((u) => u.dim === dim && u.cap < Infinity && u.used >= 0.95 * u.cap).map((u) => u.value).sort();

  /**
   * Shares the missing seconds out over the tasks that can serve the order, best score first. A task first gets what its own target still lacks,
   * then more if the order needs it. Caps for scene and skill are respected.
   * @param score task → number, for example the priority of Task Studio
   */
  function plan(result, tasks, { score, selector, prior }) {
    const { order, scope, pool, usage } = result, limit = selector.limits(order), room = new Map(), need = new Set(order.modalities), done = new Map(), k = 8;
    const left = (dim, v) => { const key = `${dim}\t${v}`; if (!room.has(key)) { const u = usage.find((x) => x.dim === dim && x.value === v); room.set(key, limit(dim, v) - (u ? u.used : 0)); } return room.get(key); };
    for (const e of scope) { const d = done.get(e.task_id) || { n: 0, ok: 0, s: 0, idle: 0 }; d.n += 1; d.s += e.processed_s; d.idle += e.raw_s - e.processed_s; done.set(e.task_id, d); }
    for (const e of pool) done.get(e.task_id).ok += 1;
    const all = [...done.values()].reduce((a, d) => [a[0] + d.ok, a[1] + d.n, a[2] + d.idle], [0, 0, 0]), rate = all[1] ? all[0] / all[1] : prior, pause = all[1] ? all[2] / all[1] : 0;
    const out = { rows: [], unmet: [], unfit: [] };
    for (const g of gaps(result)) {
      if (g.met) continue;
      let missing = g.gap;
      const here = tasks.filter((t) => t.domain === g.domain && t.duration_s > 0), fit = here.filter((t) => { const has = M.givenBy(t.capture), lack = [...need].filter((m) => !has.has(m)); if (lack.length) out.unfit.push({ task: t, lack }); return !lack.length; });
      const rows = fit.map((t) => {
        const d = done.get(t.task_id) || { n: 0, ok: 0, s: 0 }, own = scope.length && d.n ? d.s / d.n : t.duration_s;
        return { task: t, domain: g.domain, one: own, pass: (d.ok + k * rate) / (d.n + k), score: score(t), own_gap: Math.max(0, (t.target || 0) - d.ok) * own, s: 0, scene: `${t.domain}/${t.scene}`, skill: t.skills[0] || "未标注" };
      }).sort((a, b) => b.score - a.score || a.task.task_id.localeCompare(b.task.task_id));
      for (const beyond of [false, true]) for (const r of rows) {
        const want = Math.min(missing, left("scene", r.scene), left("skill", r.skill), beyond ? Infinity : r.own_gap);
        if (want < 1) continue;
        r.s += want; r.beyond = beyond; missing -= want;
        for (const [dim, v] of [["scene", r.scene], ["skill", r.skill]]) room.set(`${dim}\t${v}`, left(dim, v) - want);
      }
      for (const r of rows) if (r.s >= 1) { const ok = Math.ceil(r.s / r.one - 1e-9), n = Math.ceil(ok / r.pass - 1e-9); out.rows.push({ ...r, ok, n, raw_h: (n * (r.one + pause)) / 3600 }); }
      if (missing >= 1) out.unmet.push({ domain: g.domain, s: missing, zh: !here.length ? "任务库里没有这个领域的任务" : !fit.length ? "这个领域的任务都缺少订单要的模态" : "现有任务的场景或技能都到上限了，需要新增别的场景或技能的任务" });
    }
    out.avoid = { operator: full(result, "operator"), location: full(result, "location") }; out.raw_h = out.rows.reduce((s, r) => s + r.raw_h, 0); out.n = out.rows.reduce((s, r) => s + r.n, 0);
    return out;
  }
  return { gaps, plan, full };
});
