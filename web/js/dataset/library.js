/* Tasks, episodes, orders, datasets and deliveries shared by the pages. The sample stays as shipped; what the user adds or changes is kept in the browser. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports, api = node ? factory(require("./model.js")) : factory(root.EDL.assetModel);
  if (node) module.exports = api; else (root.EDL = root.EDL || {}).createLibrary = api;
})(typeof self !== "undefined" ? self : this, function (M) {
  "use strict";
  const KEY = "umi_lab_library_v1", SCHEMA = "edl-project/1", BLANK = { tasks: null, episodes: {}, alias: {}, apart: [], orders: null, cost: null, weights: null, project: null, datasets: [], deliveries: [] };
  const copy = (x) => JSON.parse(JSON.stringify(x)), pair = (a, b) => [a, b].sort().join(" ");
  /** `sample`: { tasks, ledger, rules } or ready-made { tasks, episodes }. */
  return function createLibrary({ sample, storage }) {
    const shipped = { tasks: sample.tasks, episodes: sample.episodes || M.fromLedger(sample.ledger, sample.tasks), rules: sample.rules || { orders: [], cost: {}, project: {} } }, ids = new Set(shipped.episodes.map((e) => e.episode_id));
    let mine = copy(BLANK), undo = [], redo = [], full = false;
    const listeners = [];
    try { const x = JSON.parse(storage.getItem(KEY) || "null"); if (x && x.episodes) mine = { ...copy(BLANK), ...x }; } catch (_) { /* nothing usable stored */ }

    let cache = null, index = null;
    function changed() { cache = index = null; full = false; try { storage.setItem(KEY, JSON.stringify(mine)); } catch (_) { full = true; } listeners.forEach((f) => f()); }
    /** Every change goes through here, so every change can be undone. */
    function edit(f) { const before = JSON.stringify(mine); f(mine); const after = JSON.stringify(mine); if (after === before) return; undo.push(before); if (undo.length > 60) undo.shift(); redo = []; changed(); }
    const move = (from, to) => { if (!from.length) return; to.push(JSON.stringify(mine)); mine = JSON.parse(from.pop()); changed(); };

    const api = {
      KEY, rules: shipped.rules,
      tasks: () => mine.tasks || shipped.tasks, sampleTasks: () => shipped.tasks, ownTasks: () => !!mine.tasks,
      task(id) { if (!index) index = new Map(api.tasks().map((t) => [t.task_id, t])); return index.get(id) || null; },
      setTasks: (list) => edit((m) => { m.tasks = copy(list); }),
      resetTasks: () => edit((m) => { m.tasks = null; m.alias = {}; m.apart = []; }),
      /** Joins two tasks: the episodes of `drop` count for `keep` from now on. */
      joinTasks: (keep, drop, target) => edit((m) => {
        m.tasks = copy(api.tasks()).filter((t) => t.task_id !== drop);
        const k = m.tasks.find((t) => t.task_id === keep), d = api.task(drop);
        k.target = target; for (const f of ["collected", "qualified"]) if (d && d[f] != null) k[f] = (k[f] || 0) + d[f];
        for (const [a, b] of Object.entries(m.alias)) if (b === drop) m.alias[a] = keep;
        m.alias[drop] = keep;
      }),
      keepApart: (a, b, on) => edit((m) => { m.apart = m.apart.filter((x) => x !== pair(a, b)).concat(on ? [pair(a, b)] : []); }),
      areApart: (a, b) => mine.apart.includes(pair(a, b)),
      aliases: () => mine.alias,

      episodes() {
        if (!cache) cache = [...shipped.episodes.filter((e) => !mine.episodes[e.episode_id]), ...Object.values(mine.episodes)].map((e) => (mine.alias[e.task_id] ? { ...e, task_id: mine.alias[e.task_id] } : e));
        return cache;
      },
      /** Adds or replaces an episode. Returns true when it was there already. */
      putEpisode(e) { const again = !!mine.episodes[e.episode_id] || ids.has(e.episode_id); edit((m) => { m.episodes[e.episode_id] = copy(e); }); return again; },
      removeEpisode: (id) => edit((m) => { delete m.episodes[id]; }), ownEpisode: (id) => !!mine.episodes[id],

      orders: () => mine.orders || shipped.rules.orders, setOrders: (list) => edit((m) => { m.orders = copy(list); }),
      cost: () => mine.cost || shipped.rules.cost, setCost: (c) => edit((m) => { m.cost = { ...copy(shipped.rules.cost), ...c }; }),
      weights: (standard) => mine.weights || standard, setWeights: (w) => edit((m) => { m.weights = w ? { ...w } : null; }),
      project: () => mine.project || shipped.rules.project, setProject: (p) => edit((m) => { m.project = { ...api.project(), ...p }; }),
      datasets: () => mine.datasets, deliveries: () => mine.deliveries,
      addDataset: (d) => edit((m) => { m.datasets.push(copy(d)); }),
      removeDataset: (id) => edit((m) => { m.datasets = m.datasets.filter((d) => d.dataset_id !== id); }),
      putDelivery: (d) => edit((m) => { m.deliveries = m.deliveries.filter((x) => x.delivery_id !== d.delivery_id).concat([copy(d)]); }),

      on(f) { listeners.push(f); }, undo: () => move(undo, redo), redo: () => move(redo, undo), can: () => ({ undo: undo.length > 0, redo: redo.length > 0 }), storageFull: () => full,
      touched: () => JSON.stringify(mine) !== JSON.stringify(BLANK), reset: () => edit((m) => { Object.assign(m, copy(BLANK)); }),
      /** Everything the user has: enough to open the same project on another computer. */
      dump: () => ({ schema: SCHEMA, ...copy(mine) }),
      restore(x) {
        if (!x || x.schema !== SCHEMA) throw new Error("这不是本页面导出的项目文件");
        for (const [k, v] of Object.entries(BLANK)) if (x[k] != null && v != null && (Array.isArray(v) !== Array.isArray(x[k]) || typeof v !== typeof x[k])) throw new Error(`项目文件里的 ${k} 格式不对`);
        const { schema, ...rest } = x; edit((m) => { Object.assign(m, copy(BLANK), Object.fromEntries(Object.keys(BLANK).filter((k) => k in rest).map((k) => [k, rest[k]]))); });
      },
    };
    return api;
  };
});
