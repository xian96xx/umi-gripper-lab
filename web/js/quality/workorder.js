/* Work-order lifecycle. Pure functions: (order, state, ...) -> new state. No DOM, no storage.
 *
 * A target is released only when every item of releaseCheck() holds. Ticking SOP steps is
 * necessary but never sufficient: the latest re-verification must carry measured numbers
 * that pass, taken after the latest stop, under the gate version that is current now. */
(function (root, factory) {
  const gates = typeof module === "object" && module.exports ? require("./gates.js") : root.EDL.gates;
  const api = factory(gates);
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).workorder = api;
})(typeof self !== "undefined" ? self : this, function (G) {
  "use strict";
  const STATUS_ZH = {
    open: "待处理", stopped: "已停用，待复验", failed: "复验未通过", ready: "复验通过，可恢复",
    released: "已恢复", reviewing: "人工复核中", concluded: "已结案",
  };
  const SOURCES = ["Synthetic", "Measured"];
  const CAUSES = [["operator", "采集员操作"], ["device_calibration", "设备标定"], ["encoder", "编码器"], ["firmware_sync", "固件及同步"], ["task_design", "任务设计"], ["scene_environment", "场景环境"], ["data_processing", "数据处理"], ["none", "没有问题"]];
  const causeZh = (key) => (CAUSES.find(([k]) => k === key) || [key, key])[1];

  const initial = () => ({ status: "open", steps: {}, records: [], history: [], stoppedAt: null, conclusion: null });

  function log(state, at, by, action, detail, extra) {
    const entry = { at, by: by || "未填写", action, from: extra.from, to: extra.to, detail: detail || "", config_version: extra.version || null };
    return { ...state, status: extra.to, history: state.history.concat([Object.freeze(entry)]) };
  }

  const last = (state) => state.records[state.records.length - 1] || null;

  /** Judge one re-verification against the gates this order requires. */
  function evaluateRecord(order, record, cfg) {
    const rows = order.required_gates.map((key) => {
      const g = G.find(cfg, key);
      const v = record.values[key];
      return { key, label_zh: g.label_zh, value: v == null ? null : v, value_text: G.valueText(g, v), limit_text: G.limitText(g), status: G.check(g, v) };
    });
    const enough = record.episodes >= order.min_trials;
    return { rows, enough, pass: rows.length > 0 && enough && rows.every((r) => r.status === "pass") };
  }

  /** Every condition for release, with a reason a person can act on. */
  function releaseCheck(order, state, cfg, version, batchOrigin) {
    const rec = last(state);
    const ev = rec ? evaluateRecord(order, rec, cfg) : null;
    const done = order.sop_steps.filter((_, i) => state.steps[i]).length;
    const bad = ev ? ev.rows.filter((r) => r.status !== "pass") : [];
    const items = [
      { key: "stopped", label: "已经停用", ok: state.stoppedAt != null, detail: state.stoppedAt != null ? "" : "先停用，再维修和复验" },
      { key: "steps", label: "处理步骤全部完成", ok: done === order.sop_steps.length, detail: `${done}/${order.sop_steps.length}` },
      { key: "record", label: "停用之后做过复验", ok: !!rec && state.stoppedAt != null && rec.at >= state.stoppedAt,
        detail: !rec ? "还没有复验记录" : state.stoppedAt != null && rec.at < state.stoppedAt ? "最近一次复验早于停用时间，需要重做" : "" },
      { key: "metrics", label: "最近一次复验全部达标", ok: !!ev && ev.pass,
        detail: !ev ? "" : !ev.enough ? `只试采了 ${rec.episodes} 条，至少要 ${order.min_trials} 条` : bad.map((r) => `${r.label_zh} ${r.value_text}（要求 ${r.limit_text}）`).join("；") },
      { key: "version", label: "复验用的是当前门槛版本", ok: !!rec && rec.config_version === version,
        detail: rec && rec.config_version !== version ? `复验时是 ${rec.config_version}，现在是 ${version}` : "" },
    ];
    if (batchOrigin === "Measured") {
      items.push({ key: "origin", label: "复验数据来自真机", ok: !!rec && rec.origin === "Measured", detail: rec && rec.origin !== "Measured" ? "真实批次不能用模拟数据放行" : "" });
    }
    return { ok: items.every((i) => i.ok), items, evaluation: ev, record: rec };
  }

  function settle(order, state, cfg, version, batchOrigin) {
    if (!["stopped", "failed", "ready"].includes(state.status)) return state.status;
    const rec = last(state);
    if (!rec || state.stoppedAt == null || rec.at < state.stoppedAt) return "stopped";
    return releaseCheck(order, { ...state, steps: allSteps(order) }, cfg, version, batchOrigin).ok ? "ready" : "failed";
  }
  const allSteps = (order) => Object.fromEntries(order.sop_steps.map((_, i) => [i, true]));

  function stop(order, state, { at, by, version }) {
    if (order.type === "review") throw new Error("待复核工单没有停用动作");
    if (["stopped", "failed", "ready"].includes(state.status)) throw new Error("已经是停用状态");
    const s = log(state, at, by, order.action_label, "", { from: state.status, to: "stopped", version });
    return { ...s, stoppedAt: at, steps: {} };
  }
  function setStep(order, state, i, checked) {
    if (state.status === "released" || state.status === "concluded") return state;
    return { ...state, steps: { ...state.steps, [i]: !!checked } };
  }
  function addRecord(order, state, rec, cfg, version, batchOrigin) {
    if (!["stopped", "failed", "ready"].includes(state.status)) throw new Error("先停用，再复验");
    if (!SOURCES.includes(rec.origin)) throw new Error("复验记录必须标明 Synthetic 或 Measured");
    const record = Object.freeze({ ...rec, values: Object.freeze({ ...rec.values }), config_version: rec.config_version || version });
    const ev = evaluateRecord(order, record, cfg);
    const next = { ...state, records: state.records.concat([record]) };
    const to = settle(order, next, cfg, version, batchOrigin);
    const text = ev.rows.map((r) => `${r.label_zh} ${r.value_text}`).join("，");
    return log(next, rec.at, rec.by, ev.pass ? "复验通过" : "复验未通过", `${rec.origin}，${rec.episodes} 条试采。${text}`, { from: state.status, to, version: record.config_version });
  }
  function release(order, state, { at, by, cfg, version, batchOrigin }) {
    const chk = releaseCheck(order, state, cfg, version, batchOrigin);
    if (!chk.ok) throw new Error(`不能恢复：${chk.items.filter((i) => !i.ok).map((i) => i.label).join("、")}未满足`);
    return log(state, at, by, order.unlock_label, `依据 ${chk.record.origin} 复验记录`, { from: state.status, to: "released", version });
  }
  function startReview(order, state, { at, by }) {
    if (state.status !== "open") throw new Error("已经开始复核");
    return log(state, at, by, order.action_label, "", { from: state.status, to: "reviewing" });
  }
  function conclude(order, state, { at, by, category, text }) {
    if (!category || !text || !text.trim()) throw new Error("需要选择原因并写明依据");
    const s = log(state, at, by, "填写结论", `${causeZh(category)}：${text.trim()}`, { from: state.status, to: "concluded" });
    return { ...s, conclusion: { category, text: text.trim(), at, by } };
  }
  return { STATUS_ZH, CAUSES, causeZh, initial, evaluateRecord, releaseCheck, settle, stop, setStep, addRecord, release, startReview, conclude };
});
