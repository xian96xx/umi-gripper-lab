/* Task Studio's calculations: interaction types, sequence similarity, duplicates, coverage and what to collect first. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api; else (root.EDL = root.EDL || {}).taskAnalysis = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const overlap = (a, b) => { const x = new Set(a), y = new Set(b), both = [...x].filter((v) => y.has(v)).length; return x.size + y.size ? both / (x.size + y.size - both) : 0; };
  const pairs2 = (s) => { const t = s.replace(/[\s\d，。、,.()（）]/g, ""); return t.length < 2 ? [t] : Array.from({ length: t.length - 1 }, (_, i) => t.slice(i, i + 2)); };
  /** Shared two-character pieces of two names, 0 to 1. */
  function nameLikeness(a, b) {
    const x = pairs2(a), y = pairs2(b), left = y.slice();
    let both = 0;
    for (const p of x) { const i = left.indexOf(p); if (i >= 0) { left.splice(i, 1); both += 1; } }
    return x.length + y.length ? (2 * both) / (x.length + y.length) : 0;
  }
  const sceneOf = (t) => [t.domain || "未填写", t.scene || "未填写"].join("/");

  return function createAnalysis(cfg) {
    const action = new Map(cfg.actions.map((a) => [a.id, a])), typeOf = (id) => (action.get(id) || { type: "" }).type, half = cfg.similarity.same_type_cost;
    const actionZh = (id) => (action.get(id) || { zh: id }).zh, typeZh = (id) => (cfg.interactions.find((x) => x.id === id) || { zh: id }).zh;
    /** Interaction types of a task, each once, in the order they appear. */
    const types = (t) => [...new Set(t.actions.map(typeOf).filter(Boolean))];
    const swap = (a, b) => (a === b ? 0 : typeOf(a) && typeOf(a) === typeOf(b) ? half : 1);

    /** Fewest edits between two sequences, and how the two line up. */
    function align(a, b) {
      const w = b.length + 1, d = new Float64Array((a.length + 1) * w);
      for (let i = 0; i <= a.length; i++) for (let j = 0; j <= b.length; j++) d[i * w + j] = !i ? j : !j ? i : Math.min(d[(i - 1) * w + j] + 1, d[i * w + j - 1] + 1, d[(i - 1) * w + j - 1] + swap(a[i - 1], b[j - 1]));
      const steps = [];
      for (let i = a.length, j = b.length; i || j;) {
        const here = d[i * w + j];
        if (i && j && Math.abs(here - d[(i - 1) * w + j - 1] - swap(a[i - 1], b[j - 1])) < 1e-9) { i -= 1; j -= 1; steps.push({ a: a[i], b: b[j], cost: swap(a[i], b[j]) }); }
        else if (i && Math.abs(here - d[(i - 1) * w + j] - 1) < 1e-9) { i -= 1; steps.push({ a: a[i], b: null, cost: 1 }); }
        else { j -= 1; steps.push({ a: null, b: b[j], cost: 1 }); }
      }
      return { edits: d[a.length * w + b.length], steps: steps.reverse() };
    }
    const similarity = (a, b) => { const n = Math.max(a.length, b.length); return a.length && b.length ? 1 - align(a, b).edits / n : 0; };

    /** How likely two tasks are the same thing under two names. `least` skips the costly part when the rest cannot reach it. */
    function likeness(a, b, least) {
      const w = cfg.duplicate.weights, p = { objects: overlap(a.objects, b.objects), scene: sceneOf(a) === sceneOf(b) ? 1 : 0, name: nameLikeness(a.name, b.name) }, rest = w.objects * p.objects + w.scene * p.scene + w.name * p.name;
      if (least && rest + w.actions < least) return { score: 0, parts: p };
      p.actions = similarity(a.actions, b.actions);
      return { score: rest + w.actions * p.actions, parts: p };
    }
    function duplicates(tasks, threshold) {
      const out = [];
      for (let i = 0; i < tasks.length; i++) for (let j = i + 1; j < tasks.length; j++) { const r = likeness(tasks[i], tasks[j], threshold); if (r.score >= threshold - 1e-9) out.push({ a: tasks[i], b: tasks[j], ...r }); }
      return out.sort((x, y) => y.score - x.score);
    }
    const nearest = (t, tasks, n) => tasks.filter((x) => x.task_id !== t.task_id).map((x) => ({ task: x, similarity: similarity(t.actions, x.actions) })).sort((a, b) => b.similarity - a.similarity || a.task.task_id.localeCompare(b.task.task_id)).slice(0, n);

    /** Collected and qualified episodes. The ledger counts when it has the task, otherwise the numbers of the imported list. */
    function progress(tasks, episodes, rules) {
      const seen = new Map();
      for (const e of episodes) {
        const c = seen.get(e.task_id) || { collected: 0, qualified: 0, raw_s: 0, qualified_s: 0 };
        c.collected += 1; c.raw_s += e.raw_s;
        if (e.technical === "pass" && e.labelled_pct >= rules.processed.min_labelled_pct && rules.qualified_for_tasks.outcomes.includes(e.outcome)) { c.qualified += 1; c.qualified_s += e.processed_s; }
        seen.set(e.task_id, c);
      }
      const all = [...seen.values()].reduce((s, c) => [s[0] + c.qualified, s[1] + c.collected], [0, 0]), prior = all[1] >= 30 ? all[0] / all[1] : cfg.priority.prior_pass_rate, k = cfg.priority.prior_strength, out = new Map();
      for (const t of tasks) {
        const led = seen.get(t.task_id), c = led || { collected: t.collected || 0, qualified: Math.min(t.qualified || 0, t.collected || Infinity), qualified_s: (t.qualified || 0) * (t.duration_s || 0) }, target = t.target || 0;
        const gap = Math.max(0, target - c.qualified), pass = (c.qualified + k * prior) / (c.collected + k), more = Math.ceil(gap / pass - 1e-9);
        out.set(t.task_id, { ...c, source: led ? "ledger" : t.collected != null || t.qualified != null ? "import" : "none", target, gap, pass, more, more_h: (more * (t.duration_s || 0)) / 3600, gap_h: (gap * (t.duration_s || 0)) / 3600 });
      }
      return out;
    }

    /** Tasks counted by two properties. `rows` and `cols` return the values of a task, which can be several. */
    function coverage(tasks, stats, rows, cols) {
      const cell = new Map(), sum = (m, k, t) => { const c = m.get(k) || { tasks: 0, target: 0, qualified: 0, gap: 0, qualified_h: 0, gap_h: 0, ids: [] }, s = stats.get(t.task_id); c.tasks += 1; c.target += s.target; c.qualified += Math.min(s.qualified, s.target); c.gap += s.gap; c.qualified_h += s.qualified_s / 3600; c.gap_h += s.gap_h; c.ids.push(t.task_id); m.set(k, c); };
      const byRow = new Map(), byCol = new Map();
      for (const t of tasks) { const r = [...new Set(rows(t))], c = [...new Set(cols(t))]; for (const x of r) { sum(byRow, x, t); for (const y of c) sum(cell, `${x}\t${y}`, t); } for (const y of c) sum(byCol, y, t); }
      return { rows: byRow, cols: byCol, at: (r, c) => cell.get(`${r}\t${c}`) || null };
    }

    /** Order in which similar tasks stand next to each other: always go on to the most similar task not used yet. */
    function chain(tasks, sim) {
      const left = new Set(tasks.map((_, i) => i)), out = [];
      let at = tasks.length ? 0 : -1;
      while (at >= 0) { out.push(at); left.delete(at); let next = -1; for (const j of left) if (next < 0 || sim[at][j] > sim[at][next]) next = j; at = next; }
      return out;
    }

    /** Five parts between 0 and 1, weighted. `demand(task)` gives { value, zh }: what the orders still need from this task. */
    function priority(tasks, stats, weights, demand) {
      const total = Object.values(weights).reduce((a, b) => a + b, 0) || 1, share = new Map();
      for (const t of tasks) for (const x of types(t)) share.set(x, (share.get(x) || 0) + 1 / tasks.length);
      return tasks.map((t) => {
        const s = stats.get(t.task_id), ty = types(t), d = demand(t), rare = ty.length ? ty.reduce((a, b) => (share.get(b) < share.get(a) ? b : a)) : null;
        const parts = { gap: s.target ? s.gap / s.target : 0, demand: d.value, rarity: rare ? 1 - share.get(rare) : 0, difficulty: (t.difficulty || 0) / 5, feasible: s.pass };
        return { task: t, stats: s, parts, rare, need: d.zh, score: s.gap ? Object.entries(parts).reduce((a, [k, v]) => a + ((weights[k] || 0) / total) * v, 0) : 0 };
      }).sort((a, b) => b.score - a.score || a.task.task_id.localeCompare(b.task.task_id));
    }
    return { actionZh, typeZh, typeOf, types, sceneOf, align, similarity, likeness, duplicates, nearest, progress, coverage, chain, priority, nameLikeness };
  };
});
