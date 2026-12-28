/* Files that leave Dataset Builder: ten linked tables, the episode list, the plan for new recordings and the acceptance report. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports, need = node ? [require("./model.js"), require("../core/format.js"), require("../quality/verdict.js"), require("./delivery.js")] : [root.EDL.assetModel, root.EDL.fmt, root.EDL.verdict, root.EDL.delivery], api = factory(...need);
  if (node) module.exports = api; else (root.EDL = root.EDL || {}).datasetExports = api;
})(typeof self !== "undefined" ? self : this, function (M, F, V, D) {
  "use strict";
  const { esc, csv } = F, LINKS = { orders: { project_id: "projects" }, tasks: { scene_id: "scenes" }, episodes: { task_id: "tasks", scene_id: "scenes" }, sensor_streams: { episode_id: "episodes" }, annotations: { episode_id: "episodes" }, quality_reports: { episode_id: "episodes" }, datasets: { order_id: "orders" }, deliveries: { dataset_id: "datasets", order_id: "orders" } };
  const KEYS = { projects: "project_id", orders: "order_id", scenes: "scene_id", tasks: "task_id", episodes: "episode_id", sensor_streams: "stream_id", annotations: "annotation_id", quality_reports: "report_id", datasets: "dataset_id", deliveries: "delivery_id" };
  const ZH = { projects: "Project 项目", orders: "Order 订单", scenes: "Scene 场景", tasks: "Task 任务", episodes: "Episode 条目", sensor_streams: "SensorStream 数据流", annotations: "Annotation 标注", quality_reports: "QualityReport 质检报告", datasets: "Dataset 数据集版本", deliveries: "Delivery 交付" };
  const sceneId = (t) => `${t.domain || "未填写"}/${t.scene || "未填写"}`;

  /** The ten objects as tables with keys. An episode's streams, labels and quality report become rows of their own. */
  function tables({ project, orders, tasks, episodes, datasets, deliveries }) {
    const out = { projects: [{ ...project }], orders: orders.map((o) => ({ project_id: project.project_id, ...o })), scenes: [], tasks: [], episodes: [], sensor_streams: [], annotations: [], quality_reports: [], datasets: datasets.map(({ rows, rules, ...d }) => ({ ...d, episode_ids: rows.map((r) => r[0]), rules })), deliveries: deliveries.map((d) => ({ ...d })) };
    const scenes = new Map(), scene = (id, t) => { if (!scenes.has(id)) scenes.set(id, { scene_id: id, domain: t ? t.domain : "", name: t ? t.scene : id, subscenes: [] }); if (t && t.subscene && !scenes.get(id).subscenes.includes(t.subscene)) scenes.get(id).subscenes.push(t.subscene); return id; };
    const known = new Map(tasks.map((t) => [t.task_id, t]));
    for (const t of tasks) { const { domain, scene: s, ...rest } = t; out.tasks.push({ ...rest, scene_id: scene(sceneId(t), t) }); }
    for (const e of episodes) {
      const t = known.get(e.task_id), id = e.episode_id;
      out.episodes.push({ episode_id: id, task_id: t ? e.task_id : null, scene_id: scene(t ? sceneId(t) : e.scene_id || "未登记", t), location_id: e.location_id, operator_id: e.operator_id, device_id: e.device_id, recorded_on: e.recorded_on, origin: e.origin, source: e.source, raw_s: e.raw_s, processed_s: e.processed_s, consent: e.consent, commercial: e.commercial, deidentified: e.deidentified });
      const streams = e.streams ? e.streams.map((s) => ({ name: s.id, modality: s.kind, role: s.role, rate_hz: s.rate_hz, offset_ms: s.offset_ms, status: s.status })) : [...e.modalities.map((m) => [m, "pass"]), ...e.faulty.map((m) => [m, "fail"])].map(([m, status]) => ({ name: m, modality: m, role: "", rate_hz: null, offset_ms: null, status }));
      for (const s of streams) out.sensor_streams.push({ stream_id: `${id}/${s.name}`, episode_id: id, modality: s.modality, role: s.role, rate_hz: s.rate_hz, offset_ms: s.offset_ms, status: s.status });
      out.annotations.push({ annotation_id: `${id}/label`, episode_id: id, labelled_pct: e.labelled_pct, outcome: e.outcome, behavior: e.behavior, failures: e.failures, recoveries: e.recoveries });
      out.quality_reports.push({ report_id: `${id}/check`, episode_id: id, technical: e.technical, reasons: e.reasons, problems: e.problems || e.reasons, usable: e.modalities, unusable: e.faulty, confirmed: (e.confirmed || []).map(({ stream, ...c }) => ({ stream_id: `${id}/${stream}`, ...c })), rules_version: e.rules_version });
    }
    out.scenes = [...scenes.values()];
    return out;
  }
  /** References that point nowhere. Empty for a sound export. */
  function broken(t) {
    const ids = Object.fromEntries(Object.entries(KEYS).map(([k, f]) => [k, new Set(t[k].map((r) => r[f]))])), out = [];
    for (const [k, f] of Object.entries(KEYS)) if (ids[k].size !== t[k].length) out.push(`${k}.${f} 有重复`);
    for (const [k, refs] of Object.entries(LINKS)) for (const [f, to] of Object.entries(refs)) for (const r of t[k]) if (r[f] != null && !ids[to].has(r[f])) out.push(`${k}.${f}=${r[f]}`);
    for (const d of t.datasets) for (const id of d.episode_ids) if (!ids.episodes.has(id)) out.push(`datasets.episode_ids=${id}`);
    return out;
  }

  /** A frozen version with only what belongs to it. */
  function manifest(dataset, { project, tasks, byId, deliveries, now }) {
    const episodes = dataset.rows.map((r) => byId.get(r[0])).filter(Boolean), used = new Set(episodes.map((e) => e.task_id)), t = tables({ project, orders: [dataset.rules], tasks: tasks.filter((x) => used.has(x.task_id)), episodes, datasets: [dataset], deliveries: deliveries.filter((d) => d.dataset_id === dataset.dataset_id) });
    return { schema: "edl-dataset/1", exported_at: new Date(now).toISOString(), origins: dataset.origins, note_zh: dataset.origins.includes("Synthetic") ? "含仿真或虚构数据（Synthetic），不能当作真实采集。客户、价格和成本为虚构。" : "", check: D.verify(dataset, byId), ...t };
  }

  const min = (s) => Number((s / 60).toFixed(2));
  const STATE = { in: "入选", spare: "合格，没排上", out: "不符合", open: "没处理完" };
  function episodeCsv(result, task, only) {
    const list = result.scope.filter((e) => !only || only.has(e.episode_id));
    return csv([["条目", "任务", "任务名称", "日期", "采集员", "地点", "设备", "来源", "原始时长 s", "处理后时长 s", "技术质量", "任务结果", "行为类型", "可用模态", "状态", "原因"], ...list.map((e) => { const r = result.rows.get(e.episode_id), t = task(e.task_id); return [e.episode_id, e.task_id, t ? t.name : "", e.recorded_on, e.operator_id, e.location_id, e.device_id, e.origin, e.raw_s, e.processed_s, V.ZH.technical[e.technical], V.ZH.outcome[e.outcome] || "", V.ZH.behavior[e.behavior] || "", e.modalities.map(M.zh).join("|"), STATE[r.state], r.why.map((w) => w.zh).join("；")]; })]);
  }
  const planCsv = (plan, order) => csv([["订单", "领域", "任务", "任务名称", "场景", "技能", "要补的合格条数", "预计合格率（Estimated）", "建议录制条数（Estimated）", "预计录制时长 h（Estimated）", "说明"], ...plan.rows.map((r) => [order.order_id, r.domain, r.task.task_id, r.task.name, r.scene, r.skill, r.ok, Number(r.pass.toFixed(3)), r.n, Number(r.raw_h.toFixed(2)), r.beyond ? "超出任务自己的目标条数" : ""]), ...plan.unmet.map((u) => [order.order_id, u.domain, "", "", "", "", "", "", "", "", `还差 ${min(u.s)} 分钟：${u.zh}`])]);

  /** Acceptance report as one printable page. */
  function acceptanceHtml({ project, dataset, delivery, accepted, refused, money, waiting, task, now }) {
    const o = dataset.rules, yuan = (v) => `${v <= -0.5 ? "−" : ""}¥${Math.abs(v).toLocaleString("zh-CN", { maximumFractionDigits: 0 })}`, hours = (l) => l.reduce((s, e) => s + e.processed_s, 0) / 3600, group = (list, f) => { const m = new Map(); for (const e of list) { const k = f(e), x = m.get(k) || { n: 0, s: 0 }; x.n += 1; x.s += e.processed_s; m.set(k, x); } return [...m].sort((a, b) => b[1].s - a[1].s); };
    const why = new Map(); for (const e of refused) { const r = delivery.results[e.episode_id].reason || "没有写原因"; why.set(r, (why.get(r) || 0) + 1); }
    const table = (head, rows) => `<table><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="n"' : ""}>${esc(c)}</td>`).join("")}</tr>`).join("")}</table>`;
    const domains = group(accepted, (e) => { const t = task(e.task_id); return t ? t.domain : "没有登记任务"; }), T = o.target_hours;
    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>验收报告 ${esc(dataset.dataset_id)}</title><style>body{font:14px/1.6 "Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#15181c;max-width:860px;margin:28px auto;padding:0 20px}h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:22px 0 6px;border-bottom:1px solid #cfd4da;padding-bottom:3px}table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;padding:4px 8px;border-bottom:1px solid #e3e6ea}.n{text-align:right;font-variant-numeric:tabular-nums}th:not(:first-child){text-align:right}.dim{color:#525b66;font-size:12px}.tag{border:1px solid #cfd4da;padding:0 5px;font-size:11px}@media print{body{margin:0}}</style></head><body>
<h1>验收报告：${esc(o.name)}</h1><p class="dim">${esc(project.name)} · ${esc(o.customer)} · ${esc(dataset.dataset_id)} · 校验码 ${esc(dataset.checksum)} · ${dataset.origins.map((x) => `<span class="tag">${esc(x)}</span>`).join(" ")}</p>
${dataset.origins.includes("Synthetic") || delivery.results_origin === "Synthetic" ? `<p class="dim">${[dataset.origins.includes("Synthetic") ? "本版本含仿真或虚构数据" : "", delivery.results_origin === "Synthetic" ? "客户验收结果是示例，不是真实客户的回复" : ""].filter(Boolean).join("；")}。客户、价格为虚构。</p>` : ""}
<h2>结论</h2>${table(["项目", "数值"], [["交付条目", `${dataset.rows.length} 条`], ["交付时长", `${dataset.hours.toFixed(2)} 小时`], ["验收通过", `${accepted.length} 条，${hours(accepted).toFixed(2)} 小时`], ["退回", `${refused.length} 条，${hours(refused).toFixed(2)} 小时`], ["客户还没回复", `${waiting} 条`], ["目标完成", `${((100 * hours(accepted)) / T).toFixed(1)}%（目标 ${T} 小时）`]])}
<h2>按领域</h2>${table(["领域", "条目", "小时", "配额（小时）", "完成"], Object.entries(o.domains).filter(([, s]) => s > 0).map(([d, s]) => { const x = (domains.find(([k]) => k === d) || [0, { n: 0, s: 0 }])[1]; return [d, x.n, (x.s / 3600).toFixed(2), (s * T).toFixed(2), `${((100 * x.s) / 3600 / (s * T)).toFixed(0)}%`]; }))}
${why.size ? `<h2>退回原因</h2>${table(["原因", "条目"], [...why].sort((a, b) => b[1] - a[1]))}` : ""}
<h2>结算</h2>${table(["项目", "金额"], [[`${money.hours.toFixed(3)} 小时 × ${yuan(o.settlement.price_per_hour)}`, yuan(money.base)], ["难度加价", yuan(money.difficulty)], ["恢复过程加价", yuan(money.recovery)], ["附加模态", yuan(money.addons)], ["数量折扣", yuan(money.tiers)], ["合计", yuan(money.total)], [`质保金 ${o.settlement.holdback_pct}%`, yuan(-money.holdback)], ["本次应付", yuan(money.now)]])}
<h2>验收依据</h2><p>必需模态：${o.modalities.map((m) => esc(M.zh(m))).join("、")}。任务结果：${o.outcomes.map((k) => V.ZH.outcome[k]).join("、")}。行为类型：${o.behaviors.map((k) => V.ZH.behavior[k]).join("、")}。标注覆盖不低于 ${o.min_labelled_pct}%。${o.licence.exclusive ? "独家使用。" : "非独家。"}</p>
<p class="dim">导出时间 ${esc(F.stamp(now))}</p></body></html>`;
  }
  return { KEYS, LINKS, ZH, STATE, tables, broken, manifest, episodeCsv, planCsv, acceptanceHtml };
});
