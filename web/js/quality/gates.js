/* Quality gates in the browser. Same operators as src/umi_gripper_lab/quality/gates.py;
 * tests/fixtures/gate_cases.json keeps both in step. Limits come from configs/quality_gates.json. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).gates = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const OP_TEXT = { ">=": "≥", "<=": "≤", "<": "<", ">": ">", "abs<=": "±" };
  const unitOf = (g) => (g.unit === "" || g.unit === "°" || g.unit === "%" ? g.unit : ` ${g.unit}`);

  function find(cfg, key) {
    return cfg.gates.concat(cfg.trial_gates || []).find((g) => g.key === key);
  }
  function limitText(g) {
    if (g.op === "is_true") return "一致";
    return `${OP_TEXT[g.op]}${g.op === "abs<=" ? "" : " "}${g.limit}${unitOf(g)}`;
  }
  function valueText(g, v) {
    if (v == null) return "—";
    if (g.op === "is_true") return v ? "一致" : "不一致";
    return `${Number(v).toFixed(g.digits)}${unitOf(g)}`;
  }
  /** pass | fail | not_evaluable. A missing value is never a pass. */
  function check(g, v) {
    if (v == null || (typeof v === "number" && !Number.isFinite(v))) return "not_evaluable";
    const L = g.limit;
    let ok;
    switch (g.op) {
      case ">=": ok = v >= L; break;
      case ">": ok = v > L; break;
      case "<=": ok = v <= L; break;
      case "<": ok = v < L; break;
      case "abs<=": ok = Math.abs(v) <= L; break;
      case "is_true": ok = Boolean(v); break;
      default: throw new Error(`Unknown gate operator: ${g.op}`);
    }
    return ok ? "pass" : "fail";
  }
  return { find, limitText, valueText, check };
});
