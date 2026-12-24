/* Results shared by Task Studio and Dataset Builder, computed once per change of the library: progress, orders, demand, ranking. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports, api = node ? factory(require("../task/task_analysis.js"), require("./select.js"), require("./model.js"), require("./plan.js")) : factory(root.EDL.taskAnalysis, root.EDL.createSelector, root.EDL.assetModel, root.EDL.recollect);
  if (node) module.exports = api; else (root.EDL = root.EDL || {}).createDesk = api;
})(typeof self !== "undefined" ? self : this, function (createAnalysis, createSelector, M, P) {
  "use strict";
  return function createDesk({ library, taskRules, datasetRules }) {
    const A = createAnalysis(taskRules), S = createSelector({ rules: datasetRules, task: library.task });
    let kept = {};
    library.on(() => { kept = {}; });
    const once = (k, f) => (k in kept ? kept[k] : (kept[k] = f()));
    const stats = () => once("stats", () => A.progress(library.tasks(), library.episodes(), datasetRules));
    const results = () => once("results", () => S.runAll(library.orders(), library.episodes(), library.deliveries()));
    const missing = () => once("missing", () => [...results().values()].map((r) => ({ r, gaps: new Map(P.gaps(r).map((g) => [g.domain, g])) })));

    /** What the orders still need from this task. Zero when the task cannot give what is asked for, or when its scene or skill is full. */
    function demand(t) {
      let best = { value: 0, zh: "没有订单在等" }, why = "";
      const has = M.givenBy(t.capture), scene = `${t.domain}/${t.scene}`, skill = t.skills[0] || "未标注";
      for (const { r, gaps } of missing()) {
        const g = gaps.get(t.domain);
        if (!g || g.met) continue;
        const lack = r.order.modalities.filter((m) => !has.has(m)), full = r.usage.find((u) => ((u.dim === "scene" && u.value === scene) || (u.dim === "skill" && u.value === skill)) && u.used >= 0.97 * u.cap);
        if (lack.length || full) { why = `订单 ${r.order.order_id} 缺${t.domain}数据，但${lack.length ? `这个任务不采 ${lack.map(M.zh).join("、")}` : `${full.value}已到上限`}`; continue; }
        const value = g.gap / g.quota;
        if (value > best.value) best = { value, zh: `订单 ${r.order.order_id} 的${t.domain}还缺 ${(g.gap / 60).toFixed(0)} 分钟` };
      }
      return best.value ? best : { ...best, zh: why || best.zh };
    }
    const weights = () => library.weights(taskRules.priority.weights);
    const ranking = () => once("ranking", () => A.priority(library.tasks(), stats(), weights(), demand));
    const score = () => once("score", () => new Map(ranking().map((x) => [x.task.task_id, x])));
    const plan = (id) => once(`plan ${id}`, () => P.plan(results().get(id), library.tasks(), { score: (t) => (score().get(t.task_id) || { score: 0 }).score, selector: S, prior: taskRules.priority.prior_pass_rate }));
    return { A, S, stats, results, demand, weights, ranking, score, plan, gaps: (id) => P.gaps(results().get(id)) };
  };
});
