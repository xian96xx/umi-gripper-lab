/* Cost, settlement and reuse. Every amount follows from the hours, the prices in the order and the cost assumptions; nothing is hidden in the code. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api; else (root.EDL = root.EDL || {}).economics = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const h = (list, k) => list.reduce((s, e) => s + e[k], 0) / 3600;

  /** What it cost to get these episodes, including the ones nobody can use. */
  function cost(list, c) {
    const collect = h(list, "raw_s") * c.crew_hours_per_raw_hour * (c.crew_yuan_per_hour + c.site_yuan_per_crew_hour), label = h(list.filter((e) => e.labelled_pct > 0), "processed_s") * c.label_hours_per_hour * c.label_yuan_per_hour, check = list.length * c.check_yuan_per_episode;
    return { collect, label, check, total: collect + label + check };
  }

  /** Amount for the accepted episodes. The parts add up to the total. */
  function settle(list, order, task) {
    const s = order.settlement, out = { hours: h(list, "processed_s"), base: 0, difficulty: 0, recovery: 0, addons: 0, tiers: 0 };
    for (const e of list) {
      const t = task(e.task_id), base = (e.processed_s / 3600) * s.price_per_hour, hard = (t && s.difficulty[String(t.difficulty)]) || 1, again = e.recoveries > 0 ? s.recovery || 1 : 1;
      const extra = Object.entries(s.addons).reduce((a, [m, share]) => a + (e.modalities.includes(m) ? share : 0), 0);
      out.base += base; out.difficulty += base * (hard - 1); out.recovery += base * hard * (again - 1); out.addons += base * hard * again * extra;
    }
    const before = out.base + out.difficulty + out.recovery + out.addons, average = out.hours ? before / out.hours : 0, steps = [...s.tiers].sort((a, b) => a.over_hours - b.over_hours);
    steps.forEach((t, i) => { const to = i + 1 < steps.length ? steps[i + 1].over_hours : Infinity; out.tiers += Math.max(0, Math.min(out.hours, to) - t.over_hours) * average * (t.rate - 1); });
    out.total = before + out.tiers; out.holdback = (out.total * s.holdback_pct) / 100; out.now = out.total - out.holdback; out.per_hour = out.hours ? out.total / out.hours : 0;
    return out;
  }

  /** How often the same episode serves several orders. `lists`: order id → episodes. */
  function reuse(lists) {
    const where = new Map();
    for (const [id, list] of lists) for (const e of list) where.set(e.episode_id, (where.get(e.episode_id) || { s: e.processed_s, orders: [] }));
    for (const [id, list] of lists) for (const e of list) where.get(e.episode_id).orders.push(id);
    let unique = 0, sum = 0, shared = 0;
    for (const w of where.values()) { unique += w.s; sum += w.s * w.orders.length; if (w.orders.length > 1) shared += w.s; }
    const both = (a, b) => [...where.values()].reduce((s, w) => s + (w.orders.includes(a) && w.orders.includes(b) ? w.s : 0), 0) / 3600;
    return { unique_h: unique / 3600, sum_h: sum / 3600, shared_h: shared / 3600, rate: unique ? sum / unique : 0, both, where };
  }
  return { cost, settle, reuse };
});
