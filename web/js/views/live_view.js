/* Wires the Kinematic Preview page to its scene. */
(function () {
  "use strict";
  const EDL = window.EDL, { $, segmented, options, Timeline, phaseStrip, eventName, isFault } = EDL.ui, { esc, pill, tag } = EDL.fmt;

  EDL.createLiveView = function ({ gl, a3d, factory, gates }) {
    const syncLimit = EDL.gates.find(gates, "sync").limit, jerkLimit = EDL.gates.find(gates, "smoothness").limit;
    const chart = new EDL.Timeseries($("liveChart"), (t) => { if (live.mode === "demo") { live.setPlaying(false); live.seek(t); } });
    const tl = new Timeline($("liveTimeline"), { onPlay: (p) => live.setPlaying(p), onSeek: (t) => { live.setPlaying(false); live.seek(t); }, onSpeed: (s) => live.setSpeed(s) });
    let track = null, frozen = false, crash = null;

    function chartData() {
      if (!track) return;
      const flat = new Float32Array(track.n).fill(track.R.jaw[0]);
      const open = [{ name: "左爪", color: "--hand-l", data: track.L.jaw }, { name: "右爪", color: "--hand-r", data: frozen ? flat : track.R.jaw }];
      if (frozen) open.push({ name: "右爪实际", color: "--hand-r", data: track.R.jaw, dash: [4, 4] });
      chart.set({ x0: 0, x1: track.duration, hz: track.hz, panels: [
        { title: "编码器读数，两指总张角", unit: "°", digits: 1, series: open },
        { title: "动作抖动", unit: "m/s³", digits: 1, limit: jerkLimit, series: [{ name: "左爪", color: "--hand-l", data: track.L.jerk }, { name: "右爪", color: "--hand-r", data: track.R.jerk }] }] });
    }
    function chartHistory(s) {
      const h = live.history;
      if (h.t.length < 3) return;
      const x1 = h.t[h.t.length - 1], x0 = h.t[0], hz = (h.t.length - 1) / (x1 - x0);
      const R = faults().encFrozen ? h.R.map(() => s.R.reading) : h.R;
      chart.set({ x0, x1: Math.max(x1, x0 + 0.5), hz, panels: [
        { title: "编码器读数，两指总张角", unit: "°", digits: 1, max: 110, series: [{ name: "左爪", color: "--hand-l", data: h.L }, { name: "右爪", color: "--hand-r", data: R }] },
        { title: "动作抖动", unit: "m/s³", digits: 1, max: 100, limit: jerkLimit, series: [{ name: "左爪", color: "--hand-l", data: h.jL }, { name: "右爪", color: "--hand-r", data: h.jR }] }] });
    }

    const live = EDL.createLiveScene({ gl, a3d, factory, canvas: $("liveCanvas"), grid: $("gridCanvas"), syncLimitMs: syncLimit,
      onScene: (d) => { $("sceneDesc").textContent = d.desc_zh; },
      onTrack: (tr, hits) => {
        track = tr; crash = hits[0] || null;
        const marks = tr.tasks.flatMap((k) => k.events.map((e) => ({ t: e.t, label: `${k.def.label_zh}：${eventName(e)}`, bad: isFault(e) }))).concat(hits.map((h) => ({ t: h.t, label: h.text, bad: true })));
        tl.load(tr.duration, marks);
        chartData();
      },
      onProps: showProp, onManual: showHand });
    live.onPlaying = (p) => tl.playing(p);
    live.onView = (v) => showCam(v);

    // toolbar
    const scenes = Object.values(a3d.scenes);
    $("sceneTabs").innerHTML = scenes.map((s, i) => `<button type="button" data-id="${s.scene_id}" aria-pressed="${i === 0}">${esc(s.name_zh)}</button>`).join("");
    segmented($("sceneTabs"), "id", (id) => live.loadScene(id));
    options($("variantSel"), EDL.demos.VARIANTS.map((v) => [v.id, `${v.label}（${v.expect}）`]));
    $("variantSel").addEventListener("change", (e) => { setMode("demo"); live.setVariant(e.target.value); live.setPlaying(true); });
    const showMode = segmented($("modeTabs"), "mode", setMode);
    function setMode(m) {
      showMode(m); live.setMode(m);
      $("liveTimeline").classList.toggle("off", m !== "demo");
      if (m === "manual") showTab("hand"); else chartData();
    }
    let sceneId = scenes[0].scene_id;
    $("sceneTabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) sceneId = b.dataset.id; });
    $("resetScene").addEventListener("click", () => live.loadScene(sceneId));
    const showCam = segmented($("liveCams"), "cam", (v) => live.setView(v));
    $("chkPerson").addEventListener("change", (e) => live.setPerson(e.target.checked));
    $("chkFrustum").addEventListener("change", (e) => live.setFrustums(e.target.checked));

    // control tabs
    function showTab(id) {
      document.querySelectorAll("#ctrlTabs [data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === id)));
      document.querySelectorAll("#view-live [data-pane]").forEach((p) => { p.hidden = p.dataset.pane !== id; });
    }
    $("ctrlTabs").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) showTab(b.dataset.tab); });

    // faults
    const faults = () => ({ txMm: Number($("fTx").value), tiltDeg: Number($("fTilt").value), lagMs: Number($("fLag").value), occlude: $("fOcc").checked, encFrozen: $("fEnc").checked });
    function applyFaults() {
      const f = faults();
      $("oTx").textContent = `${f.txMm.toFixed(1)} mm`; $("oTilt").textContent = `${f.tiltDeg.toFixed(1)}°`; $("oLag").textContent = `${f.lagMs} ms`;
      live.setFaults(f);
      if (frozen !== f.encFrozen) { frozen = f.encFrozen; if (live.mode === "demo") chartData(); }
    }
    for (const id of ["fTx", "fTilt", "fLag", "fOcc", "fEnc"]) $(id).addEventListener("input", applyFaults);
    $("faultClear").addEventListener("click", () => { for (const id of ["fTx", "fTilt", "fLag"]) $(id).value = 0; $("fOcc").checked = $("fEnc").checked = false; applyFaults(); });

    // manual hands
    let hand = "R";
    segmented($("handTabs"), "hand", (h) => { hand = h; live.setActiveHand(h); });
    function showHand(h, s) {
      if (h !== hand) return;
      for (const [id, k, text] of [["X", "x", `${(s.x * 1000).toFixed(0)} mm`], ["Y", "y", `${(s.y * 1000).toFixed(0)} mm`], ["Z", "z", `${(s.z * 1000).toFixed(0)} mm`], ["Open", "open", `${s.open.toFixed(0)}°`]]) { $(`h${id}`).value = s[k]; $(`o${id}`).textContent = text; }
    }
    for (const [id, k] of [["hX", "x"], ["hY", "y"], ["hZ", "z"], ["hOpen", "open"]]) $(id).addEventListener("input", (e) => { if (live.mode !== "manual") setMode("manual"); live.setHand(hand, { [k]: Number(e.target.value) }); });

    // props
    options($("addSel"), a3d.catalog.filter((c) => c.category !== "hardware").map((c) => [c.id, c.name_zh]));
    $("addBtn").addEventListener("click", () => live.addProp($("addSel").value));
    $("chkMove").addEventListener("change", (e) => live.setTool(e.target.checked ? "move" : "orbit"));
    $("delProp").addEventListener("click", () => live.deleteSelected());
    function showProp(p) {
      for (const id of ["pX", "pY", "pRot", "pScale", "delProp"]) $(id).disabled = !p;
      $("propName").textContent = p ? `已选中：${p.name}` : "还没有选中物体。勾选上面的选项后，点场景里的物体。";
      const rows = p ? [["X", p.pos[0], `${(p.pos[0] * 1000).toFixed(0)} mm`], ["Y", p.pos[1], `${(p.pos[1] * 1000).toFixed(0)} mm`], ["Rot", p.rotDeg, `${p.rotDeg}°`], ["Scale", p.scale, `${p.scale.toFixed(2)}×`]] : [["X", 0, ""], ["Y", 0, ""], ["Rot", 0, ""], ["Scale", 1, ""]];
      for (const [k, v, text] of rows) { $(`p${k}`).value = v; $(`op${k}`).textContent = text; }
    }
    for (const [id, k] of [["pX", "x"], ["pY", "y"], ["pRot", "rotDeg"], ["pScale", "scale"]]) $(id).addEventListener("input", (e) => live.updateSelected({ [k]: Number(e.target.value) }));

    // readouts, ten times a second
    $("liveOrigin").innerHTML = tag("Synthetic");
    function readouts(s) {
      const late = s.spreadMs > syncLimit, f = faults(), over = s.mode === "demo" && s.t >= s.duration - 0.02;
      $("clockPill").innerHTML = pill(`最大时差 ${s.spreadMs.toFixed(1)} ms${late ? `，超过 ${syncLimit} ms` : ""}`, late ? "bad" : "ok");
      $("handDist").textContent = `两手相距 ${s.distMm.toFixed(0)} mm`;
      const say = s.mode === "manual" ? (s.stops.length ? `${s.stops.join("，")}，停住了` : "") : crash ? `按现在的摆放，${crash.t.toFixed(1)} 秒时${crash.text}。自动演示不会停下来。` : "";
      if ($("liveSay").textContent !== say) $("liveSay").textContent = say;
      $("liveSay").hidden = !say;
      $("taskStates").innerHTML = s.tasks.map((k) => {
        const lastFault = k.events.filter(isFault).pop();
        const state = k.fixed ? (k.done ? pill("在位", "ok") : pill("不在位", "warn")) : k.done ? pill(k.events.some((e) => e.event === "recovery") ? "恢复后完成" : "完成", "ok") : over ? pill(lastFault ? `没完成，${eventName(lastFault)}` : k.phase === "approach" ? "没完成，没碰到物体" : "没完成", "bad")
          : lastFault ? pill(`最近异常：${eventName(lastFault)}`, "warn") : pill("进行中");
        return `<div class="task"><div class="row"><strong>${esc(k.def.label_zh)}</strong><span class="spacer"></span><span class="mono dim">${k.distMm < 0 ? "物体已删除" : `距目标 ${k.distMm.toFixed(0)} mm`}</span>${state}</div>${k.fixed ? "" : phaseStrip(k.phase, k.done)}</div>`;
      }).join("");
      $("faultFacts").innerHTML = [
        [s.tipMm > EDL.gates.find(gates, "tcp").limit, `录下的右手指尖位置偏了 ${s.tipMm.toFixed(1)} mm（门槛 ${EDL.gates.find(gates, "tcp").limit} mm）`],
        [late, `右爪与其他通道的时间戳相差 ${Math.abs(s.clocks.find((c) => c.id === "r_enc").offMs).toFixed(0)} ms`],
        [f.encFrozen, f.encFrozen ? `编码器停在 ${s.R.reading.toFixed(1)}°，夹爪实际是 ${s.R.jaw.toFixed(1)}°` : "编码器读数正常"],
        [f.occlude, f.occlude ? "右爪 RGB 看不到物体" : "右爪 RGB 画面正常"],
      ].map(([bad, t]) => `<li class="${bad ? "bad" : ""}">${esc(t)}</li>`).join("");
      if (!document.querySelector('[data-pane="clock"]').hidden) $("clockTable").tBodies[0].innerHTML = s.clocks.map((c) => `<tr class="${Math.abs(c.offMs) > syncLimit ? "bad" : ""}"><td>${esc(c.label)}</td><td class="num">${c.hz} Hz</td><td class="num">${c.frame}</td><td class="num">${c.stampMs.toFixed(1)} ms</td><td class="num">${c.offMs >= 0 ? "+" : ""}${c.offMs.toFixed(1)} ms</td></tr>`).join("");
    }
    live.loadScene(sceneId);
    live.setActiveHand("R");
    tl.playing(true);
    applyFaults();
    let since = 1;
    return {
      live,
      tick(dt) {
        const s = live.tick(dt);
        if (s.mode === "demo") tl.time(s.t);
        since += dt;
        if (since > 0.1) { since = 0; if (s.mode === "manual") chartHistory(s); readouts(s); }
        chart.draw(s.t);
      },
      spawn(assetId) { live.addProp(assetId); showTab("props"); $("chkMove").checked = true; live.setTool("move"); },
    };
  };
})();
