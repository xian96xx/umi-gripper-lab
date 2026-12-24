/* Text helpers shared by every view. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).fmt = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => MAP[c]);
  const ORIGIN = {
    Synthetic: "仿真生成，不是真机数据",
    Estimated: "按写明的公式推算，不是测量结果",
    Measured: "真实测量或人工录入的实测值",
  };
  const tag = (o) => `<span class="tag ${o.slice(0, 3).toLowerCase()}" title="${ORIGIN[o]}">${o}</span>`;
  const pill = (text, tone) => `<span class="pill ${tone || ""}">${esc(text)}</span>`;
  /** Seconds as "3 分 05 秒"; short recordings stay in seconds. */
  function duration(s) {
    if (s < 59.95) return `${s.toFixed(1)} 秒`;
    const whole = Math.round(s), m = Math.floor(whole / 60);
    return `${m} 分 ${String(whole - m * 60).padStart(2, "0")} 秒`;
  }
  /** A finding without enough evidence has no score; say so instead of showing a number. */
  const confidence = (c) => (c && c.score != null ? `${c.level_zh}（${c.score.toFixed(2)}）` : "证据不足");
  const percent = (a, b) => (b > 0 ? `${((100 * a) / b).toFixed(1)}%` : "—");
  function stamp(ms) {
    const d = new Date(ms), p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }
  /** CSV cell. Text that a spreadsheet would run as a formula is prefixed with a quote mark. */
  function csvCell(v) {
    let s = v == null ? "" : String(v);
    if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  }
  const csv = (rows) => "\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
  function download(name, content, mime) {
    const a = document.createElement("a"), url = URL.createObjectURL(new Blob([content], { type: mime }));
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  /** How numbers are worked out and what they are for. list: [{ label_zh, origin, formula_zh, business_zh }] from the files in configs/ */
  const defs = (list) => `<dl class="defs">${list.map((d) => `<dt>${esc(d.label_zh)} ${ORIGIN[d.origin] ? tag(d.origin) : ""}</dt><dd>${esc(d.formula_zh)}<br><span class="dim">用途：${esc(d.business_zh)}</span></dd>`).join("")}</dl>`;
  const how = (list) => `<details class="how"><summary>指标怎么算</summary>${defs(list)}</details>`;
  return { esc, tag, pill, duration, confidence, percent, stamp, csv, csvCell, download, defs, how };
});
