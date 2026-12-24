/* Work-order inspector: evidence, steps, re-verification, release conditions, history. */
(function () {
  "use strict";
  const EDL = window.EDL, { $ } = EDL.ui, { esc, pill, tag, stamp, confidence } = EDL.fmt, W = EDL.workorder, G = EDL.gates;
  const LEVEL = { none: "没修", partial: "只修了一部分", full: "修好了" };
  const TONE = { open: "bad", stopped: "warn", failed: "bad", ready: "info", released: "ok", reviewing: "warn", concluded: "ok" };

  EDL.orderTone = (s) => TONE[s];
  /** ctx: { batch, gates, store, by(), refresh(), openSample(id) } */
  EDL.renderOrderPanel = function (box, order, ctx) {
    const { batch, gates, store } = ctx, version = batch.gates_version, state = store.order(batch.batch_id, order.alert_id);
    const review = order.type === "review", busy = ["stopped", "failed", "ready"].includes(state.status);
    const e = order.estimate;
    const block = (title, body) => `<div class="block"><h3>${title}</h3>${body}</div>`;

    const evidence = order.findings.map((f) => `
      <div><div class="row"><strong>${esc(f.category_zh)}</strong><span class="dim">把握：${confidence(f.confidence)}</span>${tag("Estimated")}</div>
      <ul class="facts">${f.evidence.map((x) => `<li>${esc(x.text_zh)}</li>`).join("")}${(f.suggestions || []).map((x) => `<li>建议：${esc(x.text_zh || x)}</li>`).join("")}</ul></div>`).join("");
    const samples = `<div class="links">${order.affected_sample_ids.map((s) => `<button type="button" data-sample="${s}">${s}</button>`).join("")}</div>`;
    const steps = `<div class="steps">${order.sop_steps.map((t, i) => `<label><input type="checkbox" data-step="${i}" ${state.steps[i] ? "checked" : ""} ${(review ? state.status === "reviewing" : busy) ? "" : "disabled"} /><span>${esc(t)}</span></label>`).join("")}</div>`;

    let act = "";
    if (review) {
      act = state.status === "open" ? `<div class="row"><button class="btn primary" type="button" id="opReview">${esc(order.action_label)}</button></div>` + block("要看什么", steps)
        : block("要看什么", steps) + (state.status === "reviewing"
          ? block("结论", `<label class="field">原因 <select id="opCause"><option value="">请选择</option>${W.CAUSES.map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label><textarea id="opText" placeholder="看到了什么，依据是什么"></textarea><div class="row"><button class="btn primary" type="button" id="opConclude">${esc(order.unlock_label)}</button></div>`)
          : block("结论", `<p>${esc(W.causeZh(state.conclusion.category))}：${esc(state.conclusion.text)}</p>`));
    } else {
      const check = W.releaseCheck(order, state, gates, version, batch.origin), rec = check.record, ev = check.evaluation;
      const required = order.required_gates.map((k) => G.find(gates, k));
      const table = rec ? `<table class="grid"><thead><tr><th>复验指标</th><th class="num">结果</th><th class="num">要求</th><th>结论</th></tr></thead><tbody>${ev.rows.map((r) => `<tr class="${r.status === "pass" ? "" : "bad"}"><td>${esc(r.label_zh)}</td><td class="num">${esc(r.value_text)}</td><td class="num">${esc(r.limit_text)}</td><td>${r.status === "pass" ? "达标" : r.status === "fail" ? "不达标" : "缺数据"}</td></tr>`).join("")}</tbody></table>
        <p class="dim">${stamp(rec.at)}，${esc(rec.by)}，试采 ${rec.episodes} 条，门槛版本 <span class="mono">${esc(rec.config_version)}</span> ${tag(rec.origin)}${rec.simulated_field_state ? `<br>模拟的现场状态：${esc(rec.simulated_field_state)}` : ""}${rec.note ? `<br>备注：${esc(rec.note)}` : ""}</p>` : '<p class="dim">还没有复验记录。</p>';
      const field = (g) => (g.op === "is_true" ? `<label>${esc(g.label_zh)}<select data-m="${g.key}"><option value="">未测</option><option value="1">一致</option><option value="0">不一致</option></select></label>`
        : `<label>${esc(g.label_zh)}${g.unit ? `（${esc(g.unit)}）` : ""}<input type="number" step="any" data-m="${g.key}" placeholder="${esc(G.limitText(g))}" /></label>`);
      const form = `<div class="row"><label class="field">现场修到什么程度 <select id="opLevel">${order.trials.map((x) => `<option value="${x.level}">${LEVEL[x.level]}</option>`).join("")}</select></label><button class="btn" type="button" id="opTrial">读取这一档的仿真复验</button>${tag("Synthetic")}</div>
        <details><summary>录入真机复验结果 ${tag("Measured")}</summary><div class="sliders measured">${required.map(field).join("")}<label>试采条数<input type="number" min="1" step="1" id="opN" placeholder="至少 ${order.min_trials}" /></label></div>
        <label class="field">备注 <input type="text" id="opNote" size="34" placeholder="录制文件或原始记录的位置" /></label> <button class="btn" type="button" id="opMeasured">保存复验记录</button></details>`;
      const conds = `<ul class="conds">${check.items.map((c) => `<li><span class="${c.ok ? "yes" : "no"}">${c.ok ? "✓" : "✕"}</span><span>${esc(c.label)}</span><span>${esc(c.detail || "")}</span></li>`).join("")}</ul>`;
      act = (busy ? "" : `<div class="row"><button class="btn${state.status === "released" ? "" : " primary"}" type="button" id="opStop">${esc(order.action_label)}</button><span class="dim">${state.status === "released" ? "已经恢复。再次出现问题时可以重新停用。" : "停用后才能处理和复验"}</span></div>`)
        + block("处理步骤", steps)
        + block("复验", (busy ? form : "") + table)
        + (state.status === "released" ? "" : block("恢复条件", `${conds}<div class="row"><button class="btn primary" type="button" id="opRelease" ${check.ok ? "" : "disabled"}>${esc(order.unlock_label)}</button></div>`));
    }
    const history = state.history.length ? `<ol class="facts">${state.history.slice().reverse().map((h) => `<li><span class="mono">${stamp(h.at)}</span> ${esc(h.by)} ${esc(h.action)}：${esc(W.STATUS_ZH[h.from])} → ${esc(W.STATUS_ZH[h.to])}${h.detail ? `<br>${esc(h.detail)}` : ""}</li>`).join("")}</ol>` : '<p class="dim">还没有操作。</p>';
    const cfgText = order.device_config ? `开单时设备：固件 ${order.device_config.firmware}，标定 ${order.device_config.calib_id}。` : "";

    box.innerHTML = `
      <div class="panel-head"><h2>${esc(order.title)}</h2><span class="spacer"></span>${pill(W.STATUS_ZH[state.status], TONE[state.status])}</div>
      <div class="panel-body">
        ${block(`判断依据，把握 ${confidence(order.confidence)}`, evidence)}
        ${block(`关联样本，${order.affected_sample_ids.length} 条`, samples + (e && e.daily_bad_clips != null ? `<p class="dim">如果照这个不合格率继续采，每天约 ${e.daily_bad_clips} 条、${e.daily_loss_yuan} 元。算法：${esc(e.formula_zh)}。${tag("Estimated")}</p>` : ""))}
        ${act}
        ${block("状态记录", history)}
        <p class="dim">工单 <span class="mono">${esc(order.alert_id)}</span>，开单时门槛版本 <span class="mono">${esc(order.opened_config_version)}</span>。${esc(cfgText)}</p>
        <p class="dim" id="opError" role="alert" style="color:var(--bad)"></p>
      </div>`;

    const commit = (fn) => {
      try { store.setOrder(batch.batch_id, order.alert_id, fn({ at: Date.now(), by: ctx.by(), version })); ctx.refresh(); }
      catch (err) { $("opError").textContent = err.message; }
    };
    const on = (id, fn) => { const el = $(id); if (el) el.addEventListener("click", fn); };
    on("opStop", () => commit((m) => W.stop(order, state, m)));
    on("opTrial", () => commit((m) => W.addRecord(order, state, { ...order.trials.find((x) => x.level === $("opLevel").value), at: m.at, by: m.by }, gates, version, batch.origin)));
    on("opMeasured", () => commit((m) => {
      const values = {};
      for (const el of box.querySelectorAll("[data-m]")) values[el.dataset.m] = el.value === "" ? null : el.tagName === "SELECT" ? el.value === "1" : Number(el.value);
      const episodes = Number($("opN").value);
      if (!Number.isInteger(episodes) || episodes < 1) throw new Error("请填写试采条数");
      return W.addRecord(order, state, { origin: "Measured", episodes, values, note: $("opNote").value.trim(), at: m.at, by: m.by }, gates, version, batch.origin);
    }));
    on("opRelease", () => commit((m) => W.release(order, state, { ...m, cfg: gates, batchOrigin: batch.origin })));
    on("opReview", () => commit((m) => W.startReview(order, state, m)));
    on("opConclude", () => commit((m) => W.conclude(order, state, { ...m, category: $("opCause").value, text: $("opText").value })));
    box.querySelectorAll("[data-step]").forEach((c) => c.addEventListener("change", () => commit(() => W.setStep(order, state, Number(c.dataset.step), c.checked))));
    box.querySelectorAll("[data-sample]").forEach((b) => b.addEventListener("click", () => ctx.openSample(b.dataset.sample)));
  };
})();
