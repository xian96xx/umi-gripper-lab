/* What people did in the Quality Center: work-order states and human reviews, kept in localStorage. */
(function (root, factory) {
  const W = typeof module === "object" && module.exports ? require("./workorder.js") : root.EDL.workorder;
  const api = factory(W);
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).store = api;
})(typeof self !== "undefined" ? self : this, function (W) {
  "use strict";
  const KEY = "umi_lab_qa_state_v5";
  function create(storage) {
    let data = { person: "", batches: {} };
    try { data = { ...data, ...JSON.parse(storage.getItem(KEY) || "{}") }; } catch (_) { /* unreadable state: start clean */ }
    const save = () => { try { storage.setItem(KEY, JSON.stringify(data)); } catch (_) { /* private mode: keep in memory */ } };
    const of = (b) => (data.batches[b] = data.batches[b] || { orders: {}, reviews: {} });
    return {
      get person() { return data.person; },
      set person(v) { data.person = v; save(); },
      order: (b, id) => of(b).orders[id] || W.initial(),
      setOrder(b, id, s) { of(b).orders[id] = s; save(); },
      /** Every review is kept; the last one counts. */
      reviews: (b, id) => of(b).reviews[id] || [],
      latest(b) { return Object.fromEntries(Object.entries(of(b).reviews).map(([k, v]) => [k, v[v.length - 1]])); },
      addReview(b, id, r) {
        if (!["pass", "fail"].includes(r.technical)) throw new Error("请选择合格或不合格");
        if (!r.reason || !r.reason.trim()) throw new Error("请写明理由");
        of(b).reviews[id] = (of(b).reviews[id] || []).concat([{ ...r, reason: r.reason.trim() }]); save();
      },
      reset(b) { delete data.batches[b]; save(); },
      dump: (b) => JSON.parse(JSON.stringify(of(b))),
    };
  }
  return { create, KEY };
});
