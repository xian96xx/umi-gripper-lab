// Works out the sample tasks and the three sample orders with the modules of the page and writes outputs/dataset_demo.json.
// The tables in the documents come from this file, so documents and page cannot disagree.
// Usage: node scripts/dataset_demo.js
const fs = require("node:fs"), path = require("node:path");
const ROOT = path.resolve(__dirname, ".."), js = (p) => require(path.join(ROOT, "web/js", p)), json = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const r3 = (v) => Math.round(v * 1e3) / 1e3, h = (s) => r3(s / 3600);

function evaluate() {
  const taskRules = json("configs/task_library.json"), datasetRules = json("configs/dataset_rules.json"), { tasks } = js("task/task_table.js").fromCsv(fs.readFileSync(path.join(ROOT, "assets/tasks/sample_tasks.csv"), "utf8"), taskRules);
  const library = js("dataset/library.js")({ sample: { tasks, ledger: json("outputs/sample_ledger.json"), rules: datasetRules }, storage: { getItem: () => null, setItem() {} } });
  const desk = js("dataset/desk.js")({ library, taskRules, datasetRules }), economics = js("dataset/economics.js"), results = desk.results(), A = desk.A, used = new Set(tasks.flatMap((t) => A.types(t)));
  const orders = library.orders().map((o) => {
    const r = results.get(o.order_id), plan = desk.plan(o.order_id), cost = economics.cost(r.scope, library.cost()), money = economics.settle(r.chosen, o, library.task);
    return {
      order_id: o.order_id, name: o.name, customer: o.customer, target_h: o.target_hours, episodes: r.scope.length, selected: r.chosen.length,
      raw_h: h(r.hours.raw), processed_h: h(r.hours.processed), qualified_h: h(r.hours.qualified), accepted_h: h(r.hours.selected), bound_h: h(r.bound),
      gaps: desk.gaps(o.order_id).map((g) => ({ domain: g.domain, quota_h: h(g.quota), accepted_h: h(g.accepted), met: g.met, blocked: g.blocked.map((b) => b.zh) })),
      losses: r.losses.map((l) => ({ zh: l.zh, episodes: l.n, h: h(l.s) })), plan: { episodes: plan.n, raw_h: r3(plan.raw_h), unmet: plan.unmet.map((u) => ({ domain: u.domain, h: h(u.s), zh: u.zh })) },
      cost: Math.round(cost.total), cost_per_qualified_h: Math.round(cost.total / (r.hours.qualified / 3600)), settlement: Math.round(money.total),
    };
  });
  const reuse = economics.reuse(new Map([...results].map(([id, r]) => [id, r.chosen])));
  return {
    schema: "dataset_demo/1", origin: "Synthetic", money_origin: "Estimated", episodes: library.episodes().length, tasks: tasks.length,
    duplicates: A.duplicates(tasks, taskRules.duplicate.threshold).map((p) => ({ a: p.a.task_id, b: p.b.task_id, score: r3(p.score) })), no_task_for: taskRules.interactions.filter((x) => !used.has(x.id)).map((x) => x.zh),
    first_tasks: desk.ranking().slice(0, 5).map((x) => ({ task_id: x.task.task_id, name: x.task.name, score: r3(x.score), gap: x.stats.gap })), orders, reuse_rate: r3(reuse.rate),
  };
}
module.exports = { evaluate };
if (require.main === module) {
  const out = evaluate(); fs.writeFileSync(path.join(ROOT, "outputs/dataset_demo.json"), JSON.stringify(out, null, 1) + "\n");
  for (const o of out.orders) console.log(`${o.order_id}: raw ${o.raw_h} h, processed ${o.processed_h}, qualified ${o.qualified_h}, accepted ${o.accepted_h} of ${o.target_h} h (at most ${o.bound_h}), ${o.cost_per_qualified_h} yuan per qualified hour, settlement ${o.settlement} yuan`);
  console.log(`${out.tasks} tasks, duplicates ${out.duplicates.map((d) => `${d.a}/${d.b}`).join(", ")}, no task for ${out.no_task_for.join(", ") || "nothing missing"}, reuse ${out.reuse_rate}`);
}
