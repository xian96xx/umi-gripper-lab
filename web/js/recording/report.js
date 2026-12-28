/* What leaves the Data Viewer: the quality report (page, JSON, CSV) and one table with every stream on the corrected clock. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports;
  const api = node ? factory(require("../core/format.js"), require("./recording.js"), require("./checks.js"), require("./annotation.js"), require("../quality/verdict.js")) : factory(root.EDL.fmt, root.EDL.recording, root.EDL.recChecks, root.EDL.annotation, root.EDL.verdict);
  if (node) module.exports = api; else (root.EDL = root.EDL || {}).recReport = api;
})(typeof self !== "undefined" ? self : this, function (F, R, C, A, V) {
  "use strict";
  const { esc } = F, r = (x, n) => (x == null || x !== x ? null : Number(x.toFixed(n)));
  const TECH = { pass: "合格", review: "待复核", fail: "不合格" };
  /** The result in words. What rests on a person is said, so that nobody reads it as a pass. */
  const verdict = (result) => TECH[result.technical] + (result.technical === "pass" && result.confirmed.length ? "（含人工确认）" : "");
  const because = ({ reasons, confirmed: { length: n } }) => `${reasons.length ? reasons.join("；") : n ? "必需的数据都能用" : "必需的数据都通过了检查"}。${n ? `有 ${n} 项是人工确认，不算检查通过。` : ""}`;
  const eventZh = (rules, e) => { const c = rules.annotation.events[e.class] || [], t = c.find((x) => x.id === e.type); return `${rules.annotation.class_zh[e.class]}：${t ? t.zh : e.type}`; };
  const phaseZh = (rules, id) => (rules.annotation.phases.find((p) => p.id === id) || { zh: id }).zh;

  /** Machine-readable report. x: { rec, result, ann, rules, meta } */
  function json(x) {
    const { rec, result, ann, rules, meta } = x, rv = A.review(ann, rec.duration, rules.annotation);
    return {
      schema: "edl-quality-report/1", recording_id: rec.id, origin: meta.origin || "", rules_version: rules.version, limit_origin: rules.limit_origin,
      meta: { task_id: ann.task_id || meta.task_id || "", scene_id: meta.scene_id || "", location_id: meta.location_id || "", operator_id: meta.operator_id || "", device_id: meta.device_id || "" },
      duration_s: r(rec.duration, 2), reference: rec.reference.id, technical: result.technical, reasons: result.reasons, confirmed: result.confirmed, usable_streams: result.modalities, unusable_streams: result.unusable, not_recorded_zh: result.missing,
      outcome: ann.outcome, behavior: ann.behavior,
      streams: rec.streams.map((s) => ({
        id: s.id, label_zh: s.label, file: s.file, samples: s.t.length, rate_hz: r(s.step ? 1 / s.step : null, 2), applied_offset_ms: r(s.offset_ms, 1), estimated_offset_ms: s.found && !s.found.why ? r(s.found.offset_ms, 1) : null, estimate_margin_ms: s.found && !s.found.why ? r(s.found.pm_ms, 1) : null,
        same_clock_as_reference: !!s.same_clock, confirmed_by: s.confirmed || null, status: result.streams[s.id].status, holes_s: result.streams[s.id].holes.map((h) => h.map((t) => r(t, 3))),
        checks: result.streams[s.id].rows.map((q) => ({ key: q.key, status: q.status, value: typeof q.value === "number" ? r(q.value, 4) : q.value, text_zh: q.text, limit: q.limit })),
      })),
      annotation: { labelled_pct: r(rv.labelled_pct, 1), segments: ann.segments.length, failures: ann.events.filter((e) => e.class === "failure").length, recoveries: rv.recoveries.map((q) => ({ failed_s: q.from.t_s, recovered_s: q.to.t_s, seconds: q.seconds })), notes_zh: rv.notes },
      import_notes_zh: rec.notes,
    };
  }
  /** Every finding on one line. */
  function csv(x) {
    const rows = [["recording_id", "stream", "check", "status", "value", "required", "at_s", "note", "confirmed_by", "confirmed_at", "confirmed_reason"]];
    for (const s of x.rec.streams) for (const q of x.result.streams[s.id].rows) rows.push([x.rec.id, s.label, q.label_zh, C.ZH[q.status], q.text, q.limit, q.at.map((t) => t.toFixed(2)).join(" "), q.note, ...(q.person ? [q.person.by, q.person.at || "", q.person.why] : ["", "", ""])]);
    return F.csv(rows);
  }
  /** One row per moment on the corrected clock. Empty cells: nothing was recorded at that moment. */
  function aligned(x, hz) {
    const { rec } = x, vids = rec.streams.filter((s) => s.kind === "video" && !s.no_table), poses = rec.streams.filter((s) => s.kind === "ee_pose"), grips = rec.streams.filter((s) => s.kind === "gripper"), head = ["t_s"], rows = [];
    for (const s of vids) head.push(`${s.role}_frame`);
    for (const s of poses) for (const k of ["x", "y", "z", "qx", "qy", "qz", "qw"]) head.push(`${s.role}_${k}`);
    for (const s of grips) head.push(`${s.role}_${s.c.deg ? "jaw_deg" : "opening_mm"}`);
    head.push("phase_left", "phase_right", "event");
    for (let i = 0; i <= Math.floor(rec.duration * hz); i++) {
      const T = i / hz, row = [r(T, 4)];
      for (const s of vids) { const f = R.frame(s, T); row.push(f ? f.index : ""); }
      for (const s of poses) { const p = R.pose(s, T); row.push(...(p ? [...p.p, ...p.q].map((v) => r(v, 5)) : Array(7).fill(""))); }
      for (const s of grips) { const p = R.at(s, T); row.push(p ? r(R.value(s, s.c.deg ? "deg" : "mm", p), 2) : ""); }
      const ph = (h) => { const q = A.phaseAt(x.ann, h, T); return q ? q.phase : ""; };
      row.push(ph("left"), ph("right"), x.ann.events.filter((e) => e.t_s >= T && e.t_s < T + 1 / hz).map((e) => `${e.class}:${e.type}`).join(" "));
      rows.push(row);
    }
    return [head, ...rows].map((q) => q.join(",")).join("\n") + "\n";
  }

  const CSS = "body{font:14px/1.6 'Segoe UI','Microsoft YaHei',sans-serif;color:#15181c;max-width:1000px;margin:28px auto;padding:0 20px}h1{font-size:21px;margin:0}h2{font-size:15px;margin:22px 0 6px;border-bottom:1px solid #cfd4da;padding-bottom:3px}table{border-collapse:collapse;width:100%;font-size:12.5px}th,td{border-bottom:1px solid #e3e6ea;padding:4px 7px;text-align:left;vertical-align:top}th{color:#525b66;background:#f4f5f7}td.n{text-align:right;font-variant-numeric:tabular-nums}.pass{color:#17703a}.fail{color:#b3261e}.review,.unknown{color:#855300}.confirmed{color:#1f5fbf}.big{font-size:17px;font-weight:600}.dim{color:#525b66;font-size:12.5px}svg{display:block;width:100%;height:auto}@media print{body{margin:0;max-width:none}h2{break-after:avoid}tr{break-inside:avoid}}";
  /** Streams with their holes, phases and events on one axis. */
  function strip(x) {
    const { rec, result, ann, rules } = x, W = 960, L = 118, w = W - L - 10, X = (t) => (L + (w * Math.min(rec.duration, Math.max(0, t))) / rec.duration).toFixed(1), rows = [];
    let y = 6;
    for (const s of rec.streams) {
      const a = R.common(s, s.t[0]), b = R.common(s, s.t[s.t.length - 1]) + (s.step || 0);
      rows.push(`<text x="0" y="${y + 9}" class="${result.streams[s.id].status}">${esc(s.label)}</text><rect x="${X(a)}" y="${y + 2}" width="${Math.max(1, X(b) - X(a)).toFixed(1)}" height="7" fill="#8fb0dc"/>`);
      for (const [p, q] of result.streams[s.id].holes) rows.push(`<rect x="${X(p)}" y="${y + 1}" width="${Math.max(2, X(q) - X(p)).toFixed(1)}" height="9" fill="#b3261e"/>`);
      y += 14;
    }
    y += 4;
    for (const h of ["left", "right", "both"]) {
      const list = ann.segments.filter((s) => s.hand === h);
      if (!list.length) continue;
      rows.push(`<text x="0" y="${y + 13}">${{ left: "左手阶段", right: "右手阶段", both: "整体阶段" }[h]}</text>`);
      list.forEach((s, i) => { const n = X(s.end_s) - X(s.start_s), name = phaseZh(rules, s.phase); rows.push(`<rect x="${X(s.start_s)}" y="${y + 1}" width="${Math.max(1, n - 1).toFixed(1)}" height="17" fill="${i % 2 ? "#dfe8f5" : "#cbdaf0"}"/>${n > 12 * name.length + 4 ? `<text x="${(Number(X(s.start_s)) + 3).toFixed(1)}" y="${y + 13}">${esc(name)}</text>` : ""}`); });
      y += 21;
    }
    for (const e of ann.events) rows.push(`<line x1="${X(e.t_s)}" x2="${X(e.t_s)}" y1="0" y2="${y + 4}" stroke="${{ failure: "#b3261e", recovery: "#17703a", anomaly: "#855300" }[e.class]}" stroke-dasharray="3 2"/><text x="${Math.min(W - 90, Number(X(e.t_s)) + 3).toFixed(1)}" y="${y + 13}">${esc(eventZh(rules, e))}</text>`);
    y += 20;
    const step = [0.5, 1, 2, 5, 10, 30, 60, 120, 300].find((q) => (q / rec.duration) * w > 55) || 600;
    for (let t = 0; t <= rec.duration; t += step) rows.push(`<text x="${X(t)}" y="${y + 9}" fill="#525b66">${t}s</text>`);
    return `<svg viewBox="0 0 ${W} ${y + 14}" font-size="11" font-family="Segoe UI, Microsoft YaHei, sans-serif">${rows.join("")}</svg>`;
  }
  function html(x) {
    const { rec, result, ann, rules, meta } = x, rv = A.review(ann, rec.duration, rules.annotation), used = rules.checks.filter((c) => rec.streams.some((s) => result.streams[s.id].rows.some((q) => q.key === c.key)));
    const kv = [["录制编号", rec.id], ["任务", ann.task_id || meta.task_id || "未填写"], ["时长", `${rec.duration.toFixed(2)} 秒`], ["采集员 / 设备", `${meta.operator_id || "未填写"} / ${meta.device_id || "未填写"}`], ["场景 / 地点", `${meta.scene_id || "未填写"} / ${meta.location_id || "未填写"}`], ["数据来源", meta.origin ? `${meta.origin}，${{ Synthetic: "仿真生成，不是真机数据", Measured: "真实采集" }[meta.origin] || ""}` : "未注明"]];
    return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${esc(rec.id)} 数据质量报告</title><style>${CSS}</style><body>
<h1>${esc(rec.id)} 数据质量报告</h1><p class="dim">规则版本 ${esc(rules.version)}，门槛为估计值（${esc(rules.limit_origin)}）。</p>
<p class="big ${result.technical === "pass" && result.confirmed.length ? "confirmed" : result.technical}">数据技术质量：${verdict(result)}</p>
<p>${esc(because(result))}${result.technical === "pass" && result.unusable.length ? `另有 ${result.unusable.length} 路不能用：${esc(rec.streams.filter((s) => result.unusable.includes(s.id)).map((s) => s.label).join("、"))}。需要这些数据的订单不能收这条。` : ""}${result.missing.length ? `没有录${esc(result.missing.join("、"))}。` : ""}</p>
<table>${kv.map(([k, v]) => `<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join("")}</table>
<h2>时间轴</h2>${strip(x)}<p class="dim">蓝色：有数据。红色：缺失。时间已经减去各路的时差。</p>
<h2>各路数据</h2><table><tr><th>数据流</th><th>结论</th><th>频率</th><th>已校正时差</th><th>没有通过或没有核对的项目</th></tr>${rec.streams.map((s) => { const q = result.streams[s.id], bad = q.rows.filter((c) => c.status !== "pass"); return `<tr><td>${esc(s.label)}</td><td class="${q.status}">${C.ZH[q.status]}</td><td class="n">${s.step ? (1 / s.step).toFixed(1) : "—"} Hz</td><td class="n">${s === rec.reference ? "参考" : s.same_clock ? "同一时钟" : `${s.offset_ms.toFixed(0)} ms`}</td><td>${bad.map((c) => `${esc(c.label_zh)} ${esc(c.text)}（要求 ${esc(c.limit)}）${c.person ? "，人工确认" : ""}`).join("；") || "无"}</td></tr>`; }).join("")}</table>
${result.confirmed.length ? `<h2>人工确认</h2><p class="dim">这些项目没有通过自动检查，有人看过以后确认可以用。</p><table><tr><th>数据流</th><th>检查项</th><th>结果</th><th>要求</th><th>确认人</th><th>时间</th><th>理由</th></tr>${result.confirmed.map((c) => `<tr><td>${esc(c.stream_zh)}</td><td>${esc(c.check_zh)}</td><td>${esc(c.value_zh)}</td><td>${esc(c.limit_zh)}</td><td>${esc(c.by)}</td><td>${c.at ? F.stamp(c.at) : "没有记录"}</td><td>${esc(c.reason_zh)}</td></tr>`).join("")}</table>` : ""}
<h2>任务结果和标注</h2><p>任务结果：${V.ZH.outcome[ann.outcome] || "未标注"}。行为类型：${V.ZH.behavior[ann.behavior] || "未标注"}。动作阶段覆盖 ${rv.labelled_pct.toFixed(0)}% 的时间。</p>
${ann.events.length ? `<table><tr><th>时刻</th><th>事件</th><th>说明</th></tr>${ann.events.map((e) => `<tr><td class="n">${e.t_s.toFixed(2)} 秒</td><td>${esc(eventZh(rules, e))}</td><td>${esc(e.note)}</td></tr>`).join("")}</table>` : ""}
${rv.recoveries.map((q) => `<p>从失败到恢复用了 ${q.seconds.toFixed(2)} 秒（${q.from.t_s.toFixed(2)} → ${q.to.t_s.toFixed(2)}）。</p>`).join("")}${rv.notes.length ? `<ul>${rv.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
<h2>指标怎么算</h2><table><tr><th>指标</th><th>要求</th><th>计算方法</th><th>为什么要看</th></tr>${used.map((c) => `<tr><td>${esc(c.label_zh)}</td><td>${esc(typeof c.limit === "object" && !Array.isArray(c.limit) ? Object.entries(c.limit).map(([k, v]) => `${{ video: "视频", imu: "IMU", ee_pose: "末端位姿", camera_pose: "相机位姿", gripper: "夹爪" }[k]} ≥ ${v}`).join("，") + ` ${c.unit}` : c.op === "between" ? `${c.limit[0]}–${c.limit[1]} ${c.unit}` : c.op === "==" ? c.limit : `${{ ">=": "≥", "<=": "≤", "abs<=": "±" }[c.op]} ${c.limit} ${c.unit}`)}</td><td>${esc(c.formula_zh)}</td><td>${esc(c.business_zh)}</td></tr>`).join("")}</table>
${rec.notes.length ? `<h2>导入时的说明</h2><ul>${rec.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}</body></html>`;
  }
  return { json, csv, aligned, html, eventZh, phaseZh, verdict, because };
});
