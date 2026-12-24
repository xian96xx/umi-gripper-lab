/* Quality Center: batch and order switch, duration funnel, stages, work orders, samples, review drawer, export. */
(function () {
  "use strict";
  const EDL = window.EDL, { $, options, eventList } = EDL.ui, { esc, pill, tag, duration, confidence, percent, stamp, csv, download } = EDL.fmt, V = EDL.verdict, W = EDL.workorder;
  const TONE = { technical: { pass: "ok", review: "warn", fail: "bad" }, outcome: { success: "ok", recovered_success: "ok", partial: "warn", failure: "bad", unknown: "" }, delivery: { eligible: "ok", review: "warn", rejected: "" } };

  EDL.createQualityView = function ({ root, batches, gates, orders, productMetrics, navigate }) {
    const store = EDL.store.create(window.localStorage);
    let batch = batches[0], order = orders.orders.find((o) => o.order_id === orders.default_order_id), current = null, stage = null, filter = "all", openId = null;
    root.innerHTML = `
      <div class="toolbar">
        <label class="field">批次 <select id="qBatch"></select></label>
        <label class="field">客户订单 <select id="qOrder"></select></label>
        <label class="field">操作人 <input type="text" id="qPerson" size="9" placeholder="填写姓名" /></label>
        <span class="spacer"></span>${tag("Synthetic")}<span class="dim">门槛 <span class="mono" id="qVersion"></span></span>
        <button class="btn" type="button" id="qCsv">导出 CSV</button><button class="btn" type="button" id="qJson">导出 JSON</button><button class="btn" type="button" id="qReset">清除本批操作</button>
      </div>
      <p class="note" id="qSummary"></p>
      <div class="panel"><div class="funnel" id="qFunnel"></div></div>
      <div class="panel"><div class="stages" id="qStages"></div><div class="panel-body" id="qStageInfo" hidden></div></div>
      <div class="qc-grid">
        <div class="stack">
          <div class="panel"><div class="panel-head"><h2>工单</h2><span class="spacer"></span><span class="dim" id="qSelf"></span></div><div class="scroll"><table class="grid" id="qOrders"><thead><tr><th>对象</th><th>原因</th><th>把握</th><th class="num">样本</th><th>状态</th></tr></thead><tbody></tbody></table></div></div>
          <div class="panel"><div class="panel-head"><h2>样本</h2><label class="field">筛选 <select id="qFilter"></select></label><span class="spacer"></span><span class="dim" id="qCount"></span></div>
            <div class="scroll"><table class="grid" id="qSamples"><thead><tr><th>编号</th><th>任务</th><th>设备</th><th>采集员</th><th class="num">时长</th><th>数据技术质量</th><th>任务结果</th><th>行为类型</th><th>当前订单</th><th>归因</th></tr></thead><tbody></tbody></table></div></div>
        </div>
        <div class="panel" id="qOrderPanel"></div>
      </div>
      <details class="panel fold"><summary>指标怎么算、为什么这样定</summary><div class="scroll"><table class="grid"><thead><tr><th>指标</th><th>算法</th><th>业务含义</th><th>来源</th></tr></thead><tbody>${productMetrics.map((m) => `<tr><td class="who">${esc(m.label_zh)}</td><td>${esc(m.formula_zh)}</td><td>${esc(m.business_zh)}</td><td>${tag(m.origin)}</td></tr>`).join("")}</tbody></table></div><div class="scroll"><table class="grid"><thead><tr><th>指标</th><th>要求</th><th>不达标时</th><th>算法</th><th>业务含义</th><th>门槛依据</th></tr></thead><tbody>${gates.gates.concat(gates.trial_gates).map((g) => `<tr><td class="who">${esc(g.label_zh)}</td><td class="num">${esc(EDL.gates.limitText(g))}</td><td>${g.severity === "block" ? "直接判不合格" : "转人工复核"}</td><td>${esc(g.formula_zh)}</td><td>${esc(g.business_zh)}</td><td>${esc(g.basis_zh)}</td></tr>`).join("")}</tbody></table></div><p class="panel-body note">${esc(gates.note_zh)} ${tag("Estimated")}</p></details>`;
    options($("qBatch"), batches.map((b) => [b.batch_id, b.batch_name_zh]));
    options($("qOrder"), orders.orders.map((o) => [o.order_id, `${o.name_zh}（${o.customer_zh}，${o.unit_price_yuan} 元/条）`]));
    options($("qFilter"), [["all", "全部"], ["eligible", "当前订单可交付"], ["review", "待人工复核"], ["rejected", "当前订单不收"], ["tech_pass", "数据合格"], ["recovery", "恢复与纠正"], ["failed_task", "任务没完成"]]);
    $("qPerson").value = store.person;
    $("qPerson").addEventListener("input", (e) => { store.person = e.target.value.trim(); });
    const by = () => { if (!store.person) { $("qPerson").focus(); throw new Error("请先在页面上方填写操作人"); } return store.person; };

    const judged = (s) => { const e = V.effective(s, store.latest(batch.batch_id)[s.sample_id]); return { ...e, delivery: V.judgeDelivery(e.technical, e.outcome, e.behavior, order) }; };
    function keep(s, j) {
      if (stage && !stage.bad_sample_ids.includes(s.sample_id)) return false;
      return filter === "all" || j.delivery.status === filter || (filter === "tech_pass" && j.technical === "pass") || (filter === "recovery" && ["recovery", "correction"].includes(j.behavior)) || (filter === "failed_task" && ["failure", "partial"].includes(j.outcome));
    }
    function render() {
      const states = Object.fromEntries(batch.alerts.map((a) => [a.alert_id, store.order(batch.batch_id, a.alert_id)]));
      const f = V.funnel(batch.samples, store.latest(batch.batch_id), order), cell = (l, v, d) => `<div><span class="dim">${l}</span><b>${v}</b><span class="dim">${d}</span></div>`;
      const open = batch.alerts.filter((a) => !["released", "concluded"].includes(states[a.alert_id].status)).length;
      $("qSummary").textContent = batch.summary_zh; $("qVersion").textContent = batch.gates_version;
      $("qFunnel").innerHTML = cell("原始时长", duration(f.raw), `${f.n} 条录制`) + cell("数据合格时长", duration(f.technical), `${f.n_technical} 条，占原始 ${percent(f.technical, f.raw)}`)
        + cell("当前订单可交付时长", duration(f.accepted), `${f.n_accepted} 条，占合格 ${percent(f.accepted, f.technical)}`) + cell("待人工复核", duration(f.review), `${f.n_review} 条，复核后才计入`) + cell("未关闭工单", `${open}`, `共 ${batch.alerts.length} 张`);
      $("qStages").innerHTML = batch.pipeline_stages.slice(0, 4).map((s) => `<button type="button" data-stage="${s.stage_id}" aria-pressed="${stage === s}"><b>${esc(s.name_zh)}</b><br><span class="dim">${s.bad_count ? `${s.bad_count} 条没通过` : "全部通过"}，看${esc(s.gate_zh)}</span></button>`).join("");
      $("qStageInfo").hidden = !stage;
      if (stage) $("qStageInfo").innerHTML = `<dl class="kv"><dt>常见问题</dt><dd>${esc(stage.common_faults_zh)}</dd><dt>处理办法</dt><dd>${esc(stage.solution_zh)}</dd></dl>`;
      const c = batch.self_check;
      $("qSelf").innerHTML = `<span title="${esc(c.note_zh)}">自检：注入 ${c.faulty} 处异常，找回 ${c.matched} 处；正常样本误报 ${c.false_alarms} 条</span>`;
      if (!current || !batch.alerts.includes(current)) [current] = batch.alerts;
      $("qOrders").tBodies[0].innerHTML = batch.alerts.map((a) => `<tr data-id="${esc(a.alert_id)}" aria-selected="${a === current}" tabindex="0"><td class="who"><strong>${esc(a.type === "review" ? "未定" : a.target_name)}</strong></td><td>${esc([...new Set(a.findings.map((x) => x.category_zh))].join("、"))}<br><span class="dim">${esc(a.reason)}</span></td><td class="who">${confidence(a.confidence)}</td><td class="num">${a.affected_sample_ids.length}</td><td>${pill(W.STATUS_ZH[states[a.alert_id].status], EDL.orderTone(states[a.alert_id].status))}</td></tr>`).join("");
      const rows = batch.samples.map((s) => [s, judged(s)]).filter(([s, j]) => keep(s, j)), human = store.latest(batch.batch_id);
      $("qCount").textContent = `${rows.length} / ${batch.samples.length} 条${stage ? `，只看“${stage.name_zh}”没通过的` : ""}`;
      $("qSamples").tBodies[0].innerHTML = rows.map(([s, j]) => `<tr data-id="${s.sample_id}" aria-selected="${s.sample_id === openId}" tabindex="0"><td class="mono">${s.sample_id}</td><td>${esc(s.task_zh)}</td><td class="mono">${esc(s.device_id)}</td><td>${esc(s.operator_zh)}</td><td class="num">${s.duration_s.toFixed(1)} s</td><td>${pill(V.ZH.technical[j.technical] + (human[s.sample_id] ? "（人工）" : ""), TONE.technical[j.technical])}</td><td>${pill(V.ZH.outcome[j.outcome], TONE.outcome[j.outcome])}</td><td>${esc(V.ZH.behavior[j.behavior])}</td><td>${pill(V.ZH.delivery[j.delivery.status], TONE.delivery[j.delivery.status])}</td><td>${esc(s.attribution_zh)}</td></tr>`).join("") || '<tr><td colspan="10" class="dim">没有符合条件的样本</td></tr>';
      EDL.renderOrderPanel($("qOrderPanel"), current, { batch, gates, store, by, refresh: render, openSample });
    }

    function openSample(id) {
      const s = batch.samples.find((x) => x.sample_id === id), box = $("drawer");
      if (!s) return;
      openId = id;
      const j = judged(s), past = store.reviews(batch.batch_id, id), orderRow = (o) => { const d = V.judgeDelivery(j.technical, j.outcome, j.behavior, o); return `<tr><td>${esc(o.name_zh)}<br><span class="dim">${esc(o.use_zh)}</span></td><td>${pill(V.ZH.delivery[d.status], TONE.delivery[d.status])}</td><td>${esc(d.reasons.join("；")) || "符合全部要求"}</td></tr>`; };
      const T = { pass: "达标", fail: "不达标", not_evaluable: "算不出", not_applicable: "不适用" };
      box.innerHTML = `<div class="panel-head"><h2>${esc(s.sample_id)} ${esc(s.task_zh)}</h2>${tag(s.origin)}<span class="spacer"></span><button class="btn" type="button" id="dPlay">看 3D 回放</button><button class="btn" type="button" id="dClose">关闭</button></div>
        <div class="panel-body">
          <dl class="kv"><dt>数据技术质量</dt><dd>${pill(V.ZH.technical[j.technical], TONE.technical[j.technical])} ${past.length ? `人工复核的结论。机器原判${esc(s.verdict.technical.status_zh)}：` : ""}${esc(s.verdict.technical.reason_zh)}</dd><dt>任务结果</dt><dd>${pill(V.ZH.outcome[j.outcome], TONE.outcome[j.outcome])} ${esc(s.collect_label_zh)}</dd><dt>行为类型</dt><dd>${esc(V.ZH.behavior[j.behavior])}</dd><dt>归因</dt><dd>${esc(s.attribution_zh)}</dd>
            <dt>来源</dt><dd>${esc(s.supplier_zh)}，<span class="mono">${esc(s.device_id)}</span>，${esc(s.operator_zh)}（${esc(s.operator_level_zh)}），${esc(s.scene_zh)}，<span class="mono">${esc(s.processing_version)}</span></dd></dl>
          <div class="block"><h3>三个订单分别收不收</h3><table class="grid"><tbody>${orders.orders.map(orderRow).join("")}</tbody></table></div>
          <div class="block"><h3>技术指标</h3><table class="grid"><thead><tr><th>指标</th><th class="num">结果</th><th class="num">要求</th><th>结论</th></tr></thead><tbody>${Object.values(s.checks).map((c) => `<tr class="${c.status === "fail" ? "bad" : ""}"><td>${esc(c.label_zh)}</td><td class="num">${esc(c.value)}</td><td class="num">${esc(c.threshold)}</td><td>${T[c.status]}</td></tr>`).join("")}</tbody></table></div>
          <div class="block"><h3>采集时发生了什么</h3>${eventList(s.events)}</div>
          <div class="block"><h3>人工复核数据技术质量</h3><p class="dim">任务结果和行为类型不在这里改。机器的原始判定会保留。</p>
            <div class="row"><label class="check"><input type="radio" name="dT" value="pass" /> 合格</label><label class="check"><input type="radio" name="dT" value="fail" /> 不合格</label></div>
            <textarea id="dReason" placeholder="理由，例如：回看画面，物体全程可见"></textarea><div class="row"><button class="btn primary" type="button" id="dSave">保存复核</button><span id="dErr" role="alert" style="color:var(--bad)"></span></div>
            ${past.length ? `<ol class="facts">${past.slice().reverse().map((r) => `<li><span class="mono">${stamp(r.at)}</span> ${esc(r.by)} 判为${V.ZH.technical[r.technical]}：${esc(r.reason)}</li>`).join("")}</ol>` : ""}</div>
        </div>`;
      box.hidden = false;
      const play = () => { close(); navigate(`physics/${batch.batch_id}/${id}`); };
      $("dClose").addEventListener("click", close);
      $("dPlay").addEventListener("click", play);
      box.querySelectorAll("[data-t]").forEach((b) => b.addEventListener("click", play));
      $("dSave").addEventListener("click", () => {
        const pick = box.querySelector("[name=dT]:checked");
        try { store.addReview(batch.batch_id, id, { technical: pick && pick.value, reason: $("dReason").value, by: by(), at: Date.now() }); render(); openSample(id); } catch (e) { $("dErr").textContent = e.message; }
      });
      mark();
    }
    const mark = () => $("qSamples").querySelectorAll("[data-id]").forEach((r) => r.setAttribute("aria-selected", String(r.dataset.id === openId)));
    function close() { $("drawer").hidden = true; openId = null; mark(); }

    const rowPick = (table, fn) => { const go = (e) => { const r = e.target.closest("[data-id]"); if (r && (e.type === "click" || e.key === "Enter")) fn(r.dataset.id); }; $(table).addEventListener("click", go); $(table).addEventListener("keydown", go); };
    rowPick("qOrders", (id) => { current = batch.alerts.find((a) => a.alert_id === id); render(); });
    rowPick("qSamples", openSample);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("drawer").hidden) close(); });
    $("qStages").addEventListener("click", (e) => { const b = e.target.closest("[data-stage]"); if (!b) return; const s = batch.pipeline_stages.find((x) => x.stage_id === b.dataset.stage); stage = stage === s ? null : s; render(); });
    $("qBatch").addEventListener("change", (e) => navigate(`quality/${e.target.value}`));
    $("qOrder").addEventListener("change", (e) => { order = orders.orders.find((o) => o.order_id === e.target.value); render(); });
    $("qFilter").addEventListener("change", (e) => { filter = e.target.value; render(); });
    $("qReset").addEventListener("click", () => { if (window.confirm(`清除“${batch.batch_name_zh}”的全部复核、复验和工单记录？清除后不能恢复。`)) { store.reset(batch.batch_id); close(); render(); } });
    $("qCsv").addEventListener("click", () => {
      const head = ["样本", "来源", "任务", "设备", "采集员", "场景", "处理版本", "时长_秒", "数据技术质量_机器", "数据技术质量_当前", "任务结果", "行为类型", ...orders.orders.map((o) => `${o.name_zh}_判定`), "归因", "复核人", "复核理由", ...gates.gates.map((g) => `${g.label_zh}${g.unit ? `_${g.unit}` : ""}`), "门槛版本"];
      const human = store.latest(batch.batch_id);
      const rows = batch.samples.map((s) => { const e = V.effective(s, human[s.sample_id]), h = human[s.sample_id]; return [s.sample_id, s.origin, s.task_zh, s.device_id, s.operator_zh, s.scene_zh, s.processing_version, s.duration_s, s.verdict.technical.status_zh, V.ZH.technical[e.technical], V.ZH.outcome[e.outcome], V.ZH.behavior[e.behavior], ...orders.orders.map((o) => V.ZH.delivery[V.judgeDelivery(e.technical, e.outcome, e.behavior, o).status]), s.attribution_zh, h ? h.by : "", h ? h.reason : "", ...gates.gates.map((g) => { const v = s.checks[g.key].raw; return v == null ? "" : typeof v === "boolean" ? (v ? "一致" : "不一致") : v; }), batch.gates_version]; });
      download(`${batch.batch_id}_quality.csv`, csv([head, ...rows]), "text/csv;charset=utf-8");
    });
    $("qJson").addEventListener("click", () => download(`${batch.batch_id}_quality.json`, JSON.stringify({ exported_at: new Date().toISOString(), origin: batch.origin, gates_version: batch.gates_version, rules_version: batch.rules_version, orders_version: batch.orders_version, operations: store.dump(batch.batch_id), batch }, null, 2), "application/json"));
    return {
      open(batchId, sampleId) {
        const b = batches.find((x) => x.batch_id === batchId) || batch;
        if (b !== batch) { batch = b; stage = null; current = null; close(); }
        $("qBatch").value = batch.batch_id;
        render();
        if (sampleId) openSample(sampleId);
      },
      leave() { if (!$("drawer").hidden) close(); },
      tick() {},
    };
  };
})();
