/* Physics Validation page: pick a recording, play what MuJoCo computed, read events and verdicts. */
(function () {
  "use strict";
  const EDL = window.EDL, { $, segmented, options, Timeline, eventList, eventName, isFault } = EDL.ui, { esc, pill, tag } = EDL.fmt, P = EDL.physics;
  const TONE = { success: "ok", recovered_success: "ok", partial: "warn", failure: "bad", unknown: "" };

  EDL.createPhysicsView = function ({ gl, a3d, factory, batches, physics, gates, navigate }) {
    const scene = EDL.createPhysicsScene({ gl, a3d, factory, canvas: $("phCanvas") });
    let t = 0, playing = true, speed = 1, take = null, sample = null, batch = batches[0], duration = 1;
    const seek = (x) => { t = Math.min(duration, Math.max(0, x)); play(false); };
    const play = (p) => { playing = p; tl.playing(p); };
    const tl = new Timeline($("phTimeline"), { onPlay: play, onSeek: seek, onSpeed: (s) => { speed = s; } });
    const chart = new EDL.Timeseries($("phChart"), seek);
    options($("phBatch"), batches.map((b) => [b.batch_id, b.batch_name_zh]));
    options($("phFilter"), [["all", "全部"], ...Object.entries(EDL.verdict.ZH.outcome).filter(([k]) => k !== "unknown").map(([k, v]) => [k, `任务结果：${v}`]), ["tech_fail", "数据技术质量不合格"]]);

    function list() {
      const f = $("phFilter").value, rows = batch.samples.filter((s) => f === "all" || (f === "tech_fail" ? s.verdict.technical.status === "fail" : s.outcome === f));
      $("phCount").textContent = `${rows.length} 条`;
      $("phList").innerHTML = rows.map((s) => `<button type="button" data-id="${s.sample_id}" aria-current="${s === sample}"><span class="row"><span class="mono">${s.sample_id}</span>${esc(s.task_zh)}<span class="spacer"></span>${pill(s.verdict.outcome.status_zh, TONE[s.outcome])}</span><span class="dim">${esc(s.verdict.behavior.status_zh)}，数据${esc(s.verdict.technical.status_zh)}</span></button>`).join("") || '<p class="panel-body dim">没有符合条件的样本</p>';
    }
    function info() {
      const c = Object.values(sample.checks), bad = c.filter((x) => x.status === "fail" || x.status === "not_evaluable");
      $("phTitle").textContent = `${sample.sample_id} ${sample.task_zh}`;
      $("phInfo").innerHTML = `
        <dl class="kv"><dt>任务结果</dt><dd>${pill(sample.verdict.outcome.status_zh, TONE[sample.outcome])}</dd><dt>行为类型</dt><dd>${esc(sample.verdict.behavior.status_zh)}</dd>
          <dt>数据技术质量</dt><dd>${esc(sample.verdict.technical.status_zh)}，${esc(sample.verdict.technical.reason_zh)}</dd>
          <dt>采集结束时</dt><dd>${esc(sample.collect_label_zh)}</dd><dt>回放结束时</dt><dd>${esc(sample.replay_label_zh)}</dd>
          <dt>设备 / 采集员</dt><dd><span class="mono">${esc(sample.device_id)}</span>，${esc(sample.operator_zh)}</dd></dl>
        <div class="block"><h3>事件，点击跳转</h3>${eventList(sample.events) || ""}</div>
        ${bad.length ? `<div class="block"><h3>没有通过的指标</h3><ul class="facts">${bad.map((x) => `<li class="bad">${esc(x.label_zh)} ${esc(x.value)}，要求 ${esc(x.threshold)}</li>`).join("")}</ul></div>` : ""}
        <div class="block"><p class="note">人工采集和机械臂回放都在 MuJoCo 里运行：先仿真一次人手动作并录下传感器数据，再让机械臂照着录下的数据重做一遍。${tag("Synthetic")}</p>
        <div class="row"><button class="btn" type="button" id="phOpen">在质量中心查看</button></div></div>`;
      $("phOpen").addEventListener("click", () => navigate(`quality/${batch.batch_id}/${sample.sample_id}`));
    }
    function load(b, id) {
      batch = b; sample = b.samples.find((s) => s.sample_id === id) || b.samples[0];
      const raw = physics.items[`${b.batch_id}/${sample.sample_id}`];
      take = { collect: P.decode(raw.collect), replay: P.decode(raw.replay) };
      duration = Math.max(take.collect.duration, take.replay.duration);
      scene.load(take, physics.scenes[sample.task_id]);
      tl.load(duration, sample.events.map((e) => ({ t: e.t, label: eventName(e), bad: isFault(e) })));
      const two = (a, z) => [{ name: "采集", color: "--hand-l", data: a }, { name: "回放", color: "--hand-r", data: z }], ok = sample.checks.replay_dev.status !== "not_applicable";
      chart.set({ x0: 0, x1: duration, hz: take.collect.hz, panels: [
        { title: "两指总张角", unit: "°", digits: 1, series: two(take.collect.jaw, take.replay.jaw) },
        { title: "物体底部高度", unit: "mm", digits: 1, series: two(P.heights(take.collect), P.heights(take.replay)) },
        { title: "同一时刻，采集和回放里物体相距", unit: "mm", digits: 1, limit: ok ? EDL.gates.find(gates, "replay_dev").limit : 0, series: [{ name: "相距", color: "--text-2", data: P.objectGap(take.collect, take.replay) }] }] });
      $("phBatch").value = b.batch_id;
      t = 0; play(true); list(); info();
      const box = $("phList"), cur = box.querySelector('[aria-current="true"]');
      if (cur && (cur.offsetTop < box.scrollTop + box.offsetTop || cur.offsetTop + cur.offsetHeight > box.scrollTop + box.offsetTop + box.clientHeight)) box.scrollTop = cur.offsetTop - box.offsetTop - box.clientHeight / 2;
    }
    $("phBatch").addEventListener("change", (e) => navigate(`physics/${e.target.value}`));
    $("phFilter").addEventListener("change", list);
    $("phList").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) navigate(`physics/${batch.batch_id}/${b.dataset.id}`); });
    $("phInfo").addEventListener("click", (e) => { const b = e.target.closest("[data-t]"); if (b) seek(Number(b.dataset.t)); });
    segmented($("phMode"), "m", (m) => scene.setMode(m));
    segmented($("phCams"), "cam", (v) => scene.setView(v));
    $("phCsv").addEventListener("click", () => {
      const rows = [["t_s", "run", "origin", "tcp_x_m", "tcp_y_m", "tcp_z_m", "opening_deg", "object_x_m", "object_y_m", "object_z_m"]];
      for (const k of ["collect", "replay"]) { const d = take[k]; for (let i = 0; i < d.n; i++) rows.push([+(i / d.hz).toFixed(3), k, "Synthetic", ...[0, 1, 2].map((a) => +d.tcp[3 * i + a].toFixed(4)), +d.jaw[i].toFixed(1), ...[0, 1, 2].map((a) => +d.obj[3 * i + a].toFixed(4))]); }
      EDL.fmt.download(`${batch.batch_id}_${sample.sample_id}_trajectory.csv`, EDL.fmt.csv(rows), "text/csv;charset=utf-8");
    });
    return {
      open(batchId, sampleId) { const b = batches.find((x) => x.batch_id === batchId) || batch; if (!sample || b !== batch || (sampleId && sampleId !== sample.sample_id)) load(b, sampleId); },
      tick(dt) { if (playing) { t += dt * speed; if (t > duration + 0.6) t = 0; } const x = Math.min(t, duration); scene.tick(x); tl.time(x); chart.draw(x); },
    };
  };
})();
