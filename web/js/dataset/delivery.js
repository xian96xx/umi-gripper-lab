/* Dataset versions that no longer change, deliveries, and what the customer answered. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports, api = node ? factory(require("../recording/table.js"), require("../core/format.js")) : factory(root.EDL.table, root.EDL.fmt);
  if (node) module.exports = api; else (root.EDL = root.EDL || {}).delivery = api;
})(typeof self !== "undefined" ? self : this, function (T, F) {
  "use strict";
  const STATUS = { sent: "等客户验收", accepted: "全部通过", partly: "部分通过", returned: "全部退回" };
  const FIELDS = ["episode_id", "task_id", "scene_id", "location_id", "operator_id", "device_id", "recorded_on", "origin", "raw_s", "processed_s", "labelled_pct", "technical", "reasons", "modalities", "outcome", "behavior", "failures", "recoveries", "consent", "commercial", "deidentified"];
  /** 53-bit text hash (cyrb53, public domain). Finds accidental changes; it is no protection against someone who wants to cheat. */
  function hash(text) {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, "0");
  }
  /** Confirmations by a person count only when there are any, so versions frozen before they existed keep their fingerprints. For the same reason the names of problems count only for an order that accepts some: any other order looks at nothing beyond the fields. */
  const print = (e, order) => hash(JSON.stringify([...FIELDS.map((k) => e[k]), ...[e.confirmed, (order.tolerate || []).length ? e.problems : []].filter((x) => x && x.length)]));

  /** A version keeps its rules and a fingerprint of every episode, so a later change to the ledger can be seen. */
  function freeze(order, episodes, earlier, now) {
    const version = Math.max(0, ...earlier.filter((d) => d.order_id === order.order_id).map((d) => d.version)) + 1, rows = episodes.map((e) => [e.episode_id, e.processed_s, print(e, order)]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    return { dataset_id: `DS-${order.order_id}-v${version}`, order_id: order.order_id, version, created_at: new Date(now).toISOString(), origins: [...new Set(episodes.map((e) => e.origin))].sort(), rules: JSON.parse(JSON.stringify(order)), hours: rows.reduce((s, r) => s + r[1], 0) / 3600, checksum: hash(JSON.stringify(rows)), rows };
  }
  /** Compares a version with the ledger of today. */
  function verify(dataset, byId) {
    const gone = [], altered = [];
    for (const [id, , f] of dataset.rows) { const e = byId.get(id); if (!e) gone.push(id); else if (print(e, dataset.rules) !== f) altered.push(id); }
    return { intact: hash(JSON.stringify(dataset.rows)) === dataset.checksum, gone, altered };
  }
  function difference(a, b) { const x = new Set(a.rows.map((r) => r[0])), y = new Set(b.rows.map((r) => r[0])); return { added: [...y].filter((i) => !x.has(i)), removed: [...x].filter((i) => !y.has(i)) }; }

  const send = (dataset, now) => ({ delivery_id: dataset.dataset_id.replace(/^DS/, "DL"), dataset_id: dataset.dataset_id, order_id: dataset.order_id, exclusive: !!dataset.rules.licence.exclusive, sent_at: new Date(now).toISOString(), status: "sent", results: {}, results_origin: null, decided_at: null });
  function decide(delivery, dataset, results, origin, now) {
    const all = dataset.rows.map((r) => r[0]), known = Object.fromEntries(all.filter((id) => results[id]).map((id) => [id, results[id]])), n = Object.keys(known).length, ok = Object.values(known).filter((r) => r.ok).length;
    return { ...delivery, results: known, results_origin: dataset.origins.includes("Synthetic") ? "Synthetic" : origin, decided_at: new Date(now).toISOString(), status: n < all.length ? (n ? "partly" : "sent") : ok === n ? "accepted" : ok ? "partly" : "returned" };
  }
  const waiting = (delivery, dataset) => dataset.rows.filter((r) => !delivery.results[r[0]]).length;

  const YES = /^(ok|pass|passed|accept|accepted|yes|true|1|通过|合格|接收|验收通过)$/i, NO = /^(fail|failed|reject|rejected|return|returned|no|false|0|退回|不通过|不合格|拒收)$/i;
  const key = (s) => s.toLowerCase().replace(/[\s_\-]/g, ""), COL = { id: ["episodeid", "条目编号", "条目", "编号", "id"], result: ["result", "结果", "验收结果", "status"], reason: ["reason", "原因", "说明", "退回原因"] };
  /** Customer's answer as CSV: episode, result, reason. Rows that cannot be understood are reported, not guessed. */
  function readResults(text, dataset) {
    const { head, rows } = T.parse(text), at = (names) => head.findIndex((h) => names.includes(key(h))), i = at(COL.id), r = at(COL.result), w = at(COL.reason), notes = [], results = {}, ids = new Set(dataset.rows.map((x) => x[0]));
    if (i < 0 || r < 0) throw new Error("验收结果需要两列：episode_id（条目编号）和 result（通过或退回）");
    const strange = [], odd = [];
    for (const row of rows) { const id = (row[i] || "").trim(), v = (row[r] || "").trim(); if (!id) continue; if (!ids.has(id)) { strange.push(id); continue; } if (YES.test(v)) results[id] = { ok: true, reason: "" }; else if (NO.test(v)) results[id] = { ok: false, reason: w < 0 ? "" : (row[w] || "").trim() }; else odd.push(`${id}：“${v}”`); }
    if (strange.length) notes.push(`${strange.length} 条不在这个版本里，没有采用：${strange.slice(0, 3).join("、")}${strange.length > 3 ? " 等" : ""}`);
    if (odd.length) notes.push(`${odd.length} 条的结果看不懂：${odd.slice(0, 3).join("、")}${odd.length > 3 ? " 等" : ""}`);
    return { results, notes };
  }
  /** A made-up answer to show the last step without a customer: about 4 % sent back. The same version always gives the same answer. */
  function sampleResults(dataset) {
    const why = ["手被物体挡住，看不清接触", "阶段边界标得偏晚", "对是否成功有不同意见"];
    return Object.fromEntries(dataset.rows.map(([id]) => { const n = parseInt(hash(`answer ${id}`).slice(-6), 16); return [id, n % 100 < 4 ? { ok: false, reason: why[n % 3] } : { ok: true, reason: "" }]; }));
  }
  const resultsCsv = (dataset) => F.csv([["episode_id", "result", "reason"], ...dataset.rows.map((r) => [r[0], "", ""])]);
  return { STATUS, FIELDS, hash, freeze, verify, difference, send, decide, waiting, readResults, sampleResults, resultsCsv };
});
