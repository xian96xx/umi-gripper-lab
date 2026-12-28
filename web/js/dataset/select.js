/* Which episodes an order can take: every rule with its reason, then a choice within the quotas and caps, and how far it is from the best possible. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports, api = node ? factory(require("../quality/verdict.js"), require("./model.js")) : factory(root.EDL.verdict, root.EDL.assetModel);
  if (node) module.exports = api; else (root.EDL = root.EDL || {}).createSelector = api;
})(typeof self !== "undefined" ? self : this, function (V, M) {
  "use strict";
  /** Reasons in the order they are tested. An episode counts once, under the first one that applies, so the losses add up. */
  const WHY = {
    review: "质检待复核", unlabelled: "标注没有做完", technical: "技术质量不合格", outcome: "任务结果不符", behavior: "行为类型不符", modality: "缺少必需模态", label: "标注覆盖不够", origin: "数据来源不符",
    consent: "没有书面同意", commercial: "不允许商业使用", deidentified: "隐私没有处理", exclusive: "被独家订单占用", refused: "客户已退回", domain: "领域配额已满", scene: "场景到上限", skill: "技能到上限", operator: "采集员到上限", location: "地点到上限",
  };
  const DIMS = ["domain", "scene", "skill", "operator", "location"], EPS = 1e-6;
  const total = (list, f) => list.reduce((s, x) => s + f(x), 0);

  return function createSelector({ rules, task }) {
    const least = rules.processed.min_labelled_pct;
    /** Values that quotas and caps are counted by. The scene comes from the task, so one kitchen is not two scenes under two names. */
    function place(e) {
      const t = task(e.task_id);
      return { domain: t ? t.domain : "没有登记任务", scene: t ? `${t.domain}/${t.scene}` : e.scene_id || "未登记", skill: (t && t.skills[0]) || "未标注", operator: e.operator_id || "未登记", location: e.location_id || "未登记" };
    }
    /** Processed: the quality check has a result and the labels are finished. */
    const open = (technical, e) => (technical === "review" ? "review" : e.labelled_pct < least ? "unlabelled" : null);
    const inScope = (e, order) => { const t = task(e.task_id); return !!t && order.domains[t.domain] > 0; };

    /** Every rule of the order this episode breaks, first the one that counts. */
    function reasons(e, order, history) {
      const out = [], add = (key, zh) => out.push({ key, zh: zh || WHY[key] }), seen = M.seenBy(order, e), { technical } = seen, waiting = open(technical, e), because = (key) => WHY[key] + (seen.reasons.length ? `：${seen.reasons.join("、")}` : "");
      if (waiting) return [{ key: waiting, zh: waiting === "review" ? because("review") : WHY[waiting] }];
      const said = V.judgeDelivery(technical, e.outcome, e.behavior, order).reasons;
      for (const key of [technical === "fail" && "technical", !order.outcomes.includes(e.outcome) && "outcome", !order.behaviors.includes(e.behavior) && "behavior"].filter(Boolean)) { const zh = said.shift(); add(key, key === "technical" && seen.reasons.length ? because("technical") + (seen.left.length ? `。订单没有接受：${seen.left.join("、")}` : "") : zh); }
      const missing = order.modalities.filter((m) => !seen.modalities.includes(m)).map((m) => M.zh(m) + (e.faulty.includes(m) ? `（有，但不能用${seen.why(m) && `：${seen.why(m)}`}）` : ""));
      /* A person may accept a camera without calibration, but not on behalf of an order that asks for calibration. */
      if (order.modalities.includes("calibration")) for (const m of order.modalities) if ((e.confirmed || []).some((c) => c.check === "calibration" && c.modality === m)) missing.push(`${M.zh(m)}的标定（只有人工确认）`);
      if (missing.length) add("modality", `缺少必需模态：${missing.join("、")}`);
      if (e.labelled_pct < order.min_labelled_pct) add("label", `标注覆盖 ${e.labelled_pct}%，订单要求 ${order.min_labelled_pct}%`);
      if (!order.origins.includes(e.origin)) add("origin", `来源是 ${e.origin}，订单只收 ${order.origins.join("、")}`);
      for (const k of ["consent", "commercial", "deidentified"]) if (order.licence[k] && !e[k]) add(k);
      const busy = history.busy(e.episode_id, order);
      if (busy) add("exclusive", busy);
      const back = history.refused(e.episode_id, order);
      if (back != null) add("refused", `客户已退回：${back || "没有写原因"}`);
      return out;
    }

    /** Seconds each value may take. Quotas and caps are shares of the target. */
    function limits(order) {
      const T = order.target_hours * 3600;
      return (dim, value) => (dim === "domain" ? (order.domains[value] || 0) * T : order.caps[dim] > 0 && order.caps[dim] < 1 ? order.caps[dim] * T : Infinity);
    }

    /* Choice. Episodes with the same five values are interchangeable, so the work is done on groups. Prices rise as a quota or cap fills up;
       the cheapest group goes next. The prices also give an upper bound by linear programming duality: no choice can take more than that. */
    function choose(list, order, fixed) {
      const limit = limits(order), index = new Map(), caps = [], name = [];
      const at = (dim, v) => { const k = `${dim}\t${v}`; if (!index.has(k)) { index.set(k, caps.length); caps.push(limit(dim, v)); name.push([dim, v]); } return index.get(k); };
      const groups = new Map();
      for (const e of [...list].sort((a, b) => (a.episode_id < b.episode_id ? -1 : 1))) {
        const p = place(e), ks = DIMS.map((d) => at(d, p[d])), id = ks.join(",");
        if (!groups.has(id)) groups.set(id, { ks, all: [], s: 0 });
        const g = groups.get(id); g.all.push(e); g.s += e.processed_s;
      }
      const G = [...groups.values()], T = order.target_hours * 3600;
      function fill(eta) {
        const used = new Float64Array(caps.length), rest = G.map((g) => g.all.slice()), taken = [];
        let sum = 0;
        const take = (g, i, k) => { const e = rest[i].splice(k, 1)[0]; for (const c of g.ks) used[c] += e.processed_s; sum += e.processed_s; taken.push(e); };
        G.forEach((g, i) => { for (let k = rest[i].length - 1; k >= 0; k--) if (fixed.has(rest[i][k].episode_id)) take(g, i, k); });
        const room = (g) => Math.min(T - sum, ...g.ks.map((c) => caps[c] - used[c]));
        for (;;) {
          let best = -1, low = Infinity;
          for (let i = 0; i < G.length; i++) {
            if (!rest[i].length || rest[i][0].processed_s > room(G[i]) + EPS) continue;
            let price = 0;
            for (const c of G[i].ks) if (caps[c] < Infinity) price += Math.exp(eta * (used[c] / caps[c])) / caps[c];
            if (price < low) { low = price; best = i; }
          }
          if (best < 0) break;
          take(G[best], best, 0);
        }
        /* What still fits, longest first. */
        const left = G.flatMap((g, i) => rest[i].map((e) => [e, i])).sort((a, b) => b[0].processed_s - a[0].processed_s || (a[0].episode_id < b[0].episode_id ? -1 : 1));
        for (const [e, i] of left) if (e.processed_s <= room(G[i]) + EPS) take(G[i], i, rest[i].indexOf(e));
        const price = Float64Array.from(caps, (c, i) => (c < Infinity ? Math.exp(eta * (used[i] / c)) / c : 0));
        return { taken, used, sum, price };
      }
      const runs = [3, 8, 16, 30].map(fill), best = runs.reduce((a, b) => (b.sum > a.sum + EPS ? b : a));
      return { ...best, bound: Math.max(best.sum, Math.min(T, bound(G, caps, name, runs.map((r) => r.price)))), usage: name.map(([dim, value], i) => ({ dim, value, used: best.used[i], cap: caps[i], supply: total(G.filter((g) => g.ks.includes(i)), (g) => g.s) })) };
    }

    /** Any prices y ≥ 0 give a true upper bound: Σ cap·y + Σ seconds·max(0, 1 − prices of the episode). Improves y one value at a time. */
    function bound(G, caps, name, starts) {
      const live = caps.map((c, i) => i).filter((i) => caps[i] < Infinity), of = caps.map((_, i) => G.filter((g) => g.ks.includes(i)));
      const value = (y) => total(live, (i) => caps[i] * y[i]) + total(G, (g) => g.s * Math.max(0, 1 - total(g.ks, (i) => y[i])));
      const first = DIMS.map((d) => Float64Array.from(caps, (c, i) => (name[i][0] === d && total(of[i], (g) => g.s) > c ? 1 : 0)));
      for (const p of starts) { let top = 0; for (const g of G) top = Math.max(top, total(g.ks, (i) => p[i])); for (const k of [1, 2, 4]) first.push(Float64Array.from(p, (v) => (k * v) / (top || 1))); }
      const y = first.reduce((a, b) => (value(b) < value(a) ? b : a), new Float64Array(caps.length));
      for (let round = 0; round < 25; round++) {
        let moved = false;
        for (const i of live) {
          const pts = of[i].map((g) => [1 - total(g.ks, (k) => (k === i ? 0 : y[k])), g.s]).filter(([v]) => v > 0).sort((a, b) => b[0] - a[0]);
          let s = 0, next = 0;
          for (const [v, w] of pts) { s += w; if (s > caps[i]) { next = v; break; } }
          if (Math.abs(next - y[i]) > 1e-9) { y[i] = next; moved = true; }
        }
        if (!moved) break;
      }
      return Math.min(value(y), ...first.map(value));
    }

    /** One order against the ledger. */
    function run(order, episodes, history) {
      const rows = new Map(), pool = [], scope = episodes.filter((e) => inScope(e, order)), lost = new Map(), hours = { raw: 0, processed: 0, qualified: 0, selected: 0 };
      const lose = (e, why) => { const x = lost.get(why.key) || { key: why.key, zh: WHY[why.key], n: 0, s: 0 }; x.n += 1; x.s += e.processed_s; lost.set(why.key, x); };
      for (const e of scope) {
        hours.raw += e.raw_s;
        const why = reasons(e, order, history), waiting = why.length > 0 && ["review", "unlabelled"].includes(why[0].key);
        if (!waiting) hours.processed += e.processed_s;
        if (why.length) { rows.set(e.episode_id, { state: waiting ? "open" : "out", why }); lose(e, why[0]); } else { hours.qualified += e.processed_s; pool.push(e); }
      }
      const pick = choose(pool, order, history.kept(order)), chosen = new Set(pick.taken.map((e) => e.episode_id)), usage = new Map(pick.usage.map((u) => [`${u.dim}\t${u.value}`, u]));
      hours.selected = pick.sum;
      for (const e of pool) {
        if (chosen.has(e.episode_id)) { rows.set(e.episode_id, { state: "in", why: [] }); continue; }
        const p = place(e), full = DIMS.filter((d) => { const u = usage.get(`${d}\t${p[d]}`); return u.used + e.processed_s > u.cap + EPS; });
        const why = (full.length ? full : ["domain"]).map((d) => ({ key: d, zh: d === "domain" ? `${p.domain}的配额已满` : `${WHY[d]}：${p[d]}` }));
        rows.set(e.episode_id, { state: "spare", why, domain: p.domain }); lose(e, why[0]);
      }
      return { order, scope, pool, chosen: pick.taken.sort((a, b) => (a.episode_id < b.episode_id ? -1 : 1)), rows, hours, usage: pick.usage, bound: pick.bound, losses: [...lost.values()].sort((a, b) => b.s - a.s) };
    }

    /** What customers already accepted or sent back, taken from the deliveries. */
    function historyOf(deliveries, orders) {
      const exclusive = new Map(), kept = new Map(), refused = new Map(), named = new Map(orders.map((o) => [o.order_id, o])), used = new Map(), reserved = new Map();
      for (const d of deliveries) for (const [id, r] of Object.entries(d.results || {})) {
        if (!r.ok) { refused.set(`${d.order_id}\t${id}`, r.reason || ""); continue; }
        if (!kept.has(d.order_id)) kept.set(d.order_id, new Set());
        kept.get(d.order_id).add(id);
        if (d.exclusive) exclusive.set(id, d.order_id);
        used.set(id, d.order_id);
      }
      const zh = (id) => (named.get(id) ? named.get(id).name : id);
      return {
        kept: (o) => kept.get(o.order_id) || new Set(), refused: (id, o) => (refused.has(`${o.order_id}\t${id}`) ? refused.get(`${o.order_id}\t${id}`) : null),
        busy(id, o) {
          if (exclusive.has(id) && exclusive.get(id) !== o.order_id) return `已独家交付给“${zh(exclusive.get(id))}”`;
          if (reserved.has(id)) return `已留给独家订单“${zh(reserved.get(id))}”`;
          return o.licence.exclusive && used.has(id) && used.get(id) !== o.order_id ? `已经给了“${zh(used.get(id))}”，独家订单不能再用` : null;
        },
        after(o, chosen) { for (const e of chosen) { if (!used.has(e.episode_id)) used.set(e.episode_id, o.order_id); if (o.licence.exclusive) reserved.set(e.episode_id, o.order_id); } },
      };
    }

    /** All orders, one after another. An order higher in the list chooses first. */
    function runAll(orders, episodes, deliveries) {
      const history = historyOf(deliveries || [], orders), out = new Map();
      for (const o of orders) { const r = run(o, episodes, history); history.after(o, r.chosen); out.set(o.order_id, r); }
      return out;
    }
    return { WHY, DIMS, place, open, inScope, reasons, limits, run, runAll, historyOf };
  };
});
