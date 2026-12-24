(function () {
  const THEME_KEY = "umi_lab_theme_v5";
  const STATE_KEY = "umi_lab_qa_state_v4";
  const a3d = window.UMI_ASSETS_3D || {};
  const lab = window.UMI_LAB || {};
  const pilot = lab.pilot || {};

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  // ==================== Theme Toggle ====================
  const MOON_SVG = '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>';
  const SUN_SVG = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>';
  const themeIcon = document.getElementById("themeIcon");
  let studio = null;

  function applyTheme(mode) {
    document.documentElement.setAttribute("data-theme", mode);
    if (themeIcon) themeIcon.innerHTML = mode === "dark" ? SUN_SVG : MOON_SVG;
    if (studio) studio.setTheme(mode);
  }
  applyTheme(localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light");
  document.getElementById("themeBtn").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next); localStorage.setItem(THEME_KEY, next);
  });

  // ==================== 3-Module View Switch ====================
  function switchView(view) {
    document.querySelectorAll(".view-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    document.querySelectorAll(".view-panel").forEach((p) => p.classList.toggle("active", p.id === `view-${view}`));
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  document.querySelectorAll(".view-btn").forEach((btn) => btn.addEventListener("click", () => switchView(btn.dataset.view)));
  document.getElementById("brandHome").addEventListener("click", (e) => { e.preventDefault(); switchView("live"); });

  // ==================== In-Studio Quick Prop Add & Property Bar ====================
  const catalog = a3d.catalog || [];
  const quickItems = catalog.filter((x) => x.category !== "hardware");
  document.getElementById("quickAddRow").innerHTML = quickItems
    .map((it) => `<button class="quick-add-btn" type="button" data-add="${esc(it.id)}">+ ${esc(it.name_zh)}</button>`)
    .join("");
  document.querySelectorAll("[data-add]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (studio) {
        studio.addProp(btn.dataset.add);
        // Switch automatically to drag tool so user can immediately reposition it!
        studio.setTool("move_prop");
        document.querySelectorAll("#toolToggle .tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tool === "move_prop"));
      }
    });
  });

  const slPropX = document.getElementById("slPropX");
  const slPropY = document.getElementById("slPropY");
  const slPropRot = document.getElementById("slPropRot");
  const slPropScale = document.getElementById("slPropScale");
  const btnDelProp = document.getElementById("btnDelProp");

  function syncPropEditor(list, selId) {
    const sp = list.find((p) => p.id === selId);
    const lbl = document.getElementById("selPropLbl");
    const dis = !sp;
    [slPropX, slPropY, slPropRot, slPropScale, btnDelProp].forEach((el) => { el.disabled = dis; });
    if (!sp) {
      lbl.textContent = "未选中物体";
      lbl.className = "pill MUTED";
      document.getElementById("lblPropX").textContent = "0.00";
      document.getElementById("lblPropY").textContent = "0.00";
      document.getElementById("lblPropRot").textContent = "0°";
      document.getElementById("lblPropScale").textContent = "1.00×";
      return;
    }
    lbl.textContent = `已选中：${sp.name_zh} (${sp.id})`;
    lbl.className = "pill INFO";
    slPropX.value = sp.x.toFixed(2);
    slPropY.value = sp.y.toFixed(2);
    slPropRot.value = Math.round(sp.rotDeg);
    slPropScale.value = sp.scale.toFixed(2);
    document.getElementById("lblPropX").textContent = sp.x.toFixed(2);
    document.getElementById("lblPropY").textContent = sp.y.toFixed(2);
    document.getElementById("lblPropRot").textContent = `${Math.round(sp.rotDeg)}°`;
    document.getElementById("lblPropScale").textContent = `${sp.scale.toFixed(2)}×`;
  }
  function pushPropTune() {
    if (!studio) return;
    studio.updateSelectedProp({
      x: slPropX.value, y: slPropY.value, rotDeg: slPropRot.value, scale: slPropScale.value,
    });
  }
  [slPropX, slPropY, slPropRot, slPropScale].forEach((el) => el.addEventListener("input", pushPropTune));
  btnDelProp.addEventListener("click", () => { if (studio) studio.deleteSelectedProp(); });

  // ==================== Live Telemetry & Task Checklist ====================
  const scopeCanvas = document.getElementById("biScopeCanvas");
  const scopeCtx = scopeCanvas ? scopeCanvas.getContext("2d") : null;
  let lastTelDraw = 0;

  function drawTelemetry(tel) {
    const now = performance.now();
    if (now - lastTelDraw < 90) return;
    lastTelDraw = now;

    document.getElementById("biDistBadge").textContent = `双手间距 ${tel.handDistMm.toFixed(0)} mm`;
    const tipPill = document.getElementById("lblTipShift");
    tipPill.textContent = `甩尾 ${tel.tipShiftMm.toFixed(1)} mm`;
    tipPill.className = `pill ${tel.tipShiftMm > 3.0 ? "FAIL" : "INFO"}`;

    // Live task completion checklist
    const taskBox = document.getElementById("liveTaskList");
    if (taskBox && tel.tasks) {
      taskBox.innerHTML = tel.tasks.map((t) => `
        <div class="task-row ${t.done ? "done" : ""}">
          <span>${t.done ? "✓ " : "○ "}${esc(t.label_zh)}</span>
          <span class="pill ${t.done ? "PASS" : "MUTED"}">${t.done ? "已达成" : `距目标 ${t.distMm} mm`}</span>
        </div>`).join("");
    }

    const off = {
      L_rgb_cam: ((tel.tMs % 5) - 2.0), L_slam_l_cam: ((tel.tMs % 3) - 1.2),
      L_slam_r_cam: ((tel.tMs % 4) - 1.6), L_enc: ((tel.tMs % 2) - 0.5),
      R_rgb_cam: (tel.faultSyncDrift ? 68.0 : 0) + ((tel.tMs % 5) - 2.1),
      R_slam_l_cam: (tel.faultSyncDrift ? 66.8 : 0) + ((tel.tMs % 3) - 1.1),
      R_slam_r_cam: (tel.faultSyncDrift ? 67.4 : 0) + ((tel.tMs % 4) - 1.5),
      R_enc: (tel.faultSyncDrift ? 64.5 : 0) + ((tel.tMs % 2) - 0.4),
    };
    const maxDt = Math.max(...Object.values(off).map((v) => Math.abs(v)));
    const dtBadge = document.getElementById("biMaxDtBadge");
    dtBadge.textContent = `max Δt = ${maxDt.toFixed(1)} ms${maxDt > 15 ? " · 错帧告警" : " · 同步正常"}`;
    dtBadge.className = `pill ${maxDt > 15 ? "FAIL" : "PASS"}`;

    const chMeta = [
      ["L_rgb_cam", "左爪 RGB", "30Hz", "#3b82f6"], ["L_slam_l_cam", "左爪 SLAM-L", "60Hz", "#16a34a"],
      ["L_slam_r_cam", "左爪 SLAM-R", "60Hz", "#0ea5e9"], ["L_enc", "左爪 磁编", "100Hz", "#6366f1"],
      ["R_rgb_cam", "右爪 RGB", "30Hz", "#f59e0b"], ["R_slam_l_cam", "右爪 SLAM-L", "60Hz", "#16a34a"],
      ["R_slam_r_cam", "右爪 SLAM-R", "60Hz", "#0ea5e9"], ["R_enc", "右爪 磁编", "100Hz", "#6366f1"],
    ];
    document.getElementById("biSyncGrid").innerHTML = chMeta.map(([k, lbl, hz, col]) => {
      const o = off[k], bad = Math.abs(o) > 15.0;
      const pct = Math.min(100, (Math.abs(o) / 75.0) * 100);
      return `<div class="sync-row ${bad ? "bad" : ""}">
        <span class="sync-name"><i style="background:${col};"></i>${lbl}<small>${hz}</small></span>
        <span class="sync-ts">${(tel.tMs + o).toFixed(0)} ms (${o >= 0 ? "+" : ""}${o.toFixed(1)})</span>
        <div class="sync-bar"><b style="width:${pct}%;background:${bad ? "#dc2626" : "#16a34a"};"></b></div>
      </div>`;
    }).join("");

    if (scopeCtx && scopeCanvas && tel.scopeHistory.length > 1) {
      const hArr = tel.scopeHistory, w = scopeCanvas.width, h = scopeCanvas.height;
      const dark = document.documentElement.getAttribute("data-theme") === "dark";
      scopeCtx.fillStyle = dark ? "#0f172a" : "#f8fafc"; scopeCtx.fillRect(0, 0, w, h);
      scopeCtx.strokeStyle = dark ? "#1e293b" : "#e2e8f0"; scopeCtx.lineWidth = 1;
      for (let i = 1; i < 4; i++) { const gy = (h / 4) * i; scopeCtx.beginPath(); scopeCtx.moveTo(0, gy); scopeCtx.lineTo(w, gy); scopeCtx.stroke(); }
      const midY = h * 0.54;
      scopeCtx.fillStyle = dark ? "#94a3b8" : "#64748b"; scopeCtx.font = "11px sans-serif";
      scopeCtx.fillText("开合角 (0°~110°)  蓝=左爪  橙=右爪", 10, 14);
      scopeCtx.fillText("实时急动度 (m/s³)  红虚线=60", 10, midY + 14);
      function plot(getter, yT, yB, maxV, col) {
        scopeCtx.strokeStyle = col; scopeCtx.lineWidth = 2; scopeCtx.beginPath();
        hArr.forEach((pt, idx) => {
          const x = (idx / Math.max(1, hArr.length - 1)) * (w - 16) + 8;
          const y = yB - (Math.min(maxV, Math.max(0, getter(pt))) / maxV) * (yB - yT);
          if (idx === 0) scopeCtx.moveTo(x, y); else scopeCtx.lineTo(x, y);
        });
        scopeCtx.stroke();
      }
      plot((p) => p.lOpen, 20, midY - 8, 110, "#3b82f6");
      plot((p) => p.rOpen, 20, midY - 8, 110, "#f59e0b");
      plot((p) => p.jL, midY + 20, h - 8, 85, "#0ea5e9");
      plot((p) => p.jR, midY + 20, h - 8, 85, "#f97316");
      const thrY = (h - 8) - (60 / 85) * (h - 8 - (midY + 20));
      scopeCtx.setLineDash([4, 4]); scopeCtx.strokeStyle = "#dc2626"; scopeCtx.lineWidth = 1;
      scopeCtx.beginPath(); scopeCtx.moveTo(8, thrY); scopeCtx.lineTo(w - 8, thrY); scopeCtx.stroke();
      scopeCtx.setLineDash([]);
    }
  }

  let curHand = "R";
  function syncManualSliders(hand, st) {
    document.getElementById("slManX").value = st.x.toFixed(2);
    document.getElementById("slManY").value = st.y.toFixed(2);
    document.getElementById("slManZ").value = st.z.toFixed(3);
    document.getElementById("slManOpen").value = Math.round(st.open);
    document.getElementById("lblManX").textContent = `${st.x.toFixed(2)} m`;
    document.getElementById("lblManY").textContent = `${st.y.toFixed(2)} m`;
    document.getElementById("lblManZ").textContent = `${st.z.toFixed(2)} m`;
    document.getElementById("lblManOpen").textContent = `${Math.round(st.open)}°`;
  }

  studio = window.createUnifiedStudio && window.createUnifiedStudio({
    onTelemetry: drawTelemetry,
    onPropsChange: syncPropEditor,
    onManualSync: (h, st) => { if (h === curHand) syncManualSliders(h, st); },
    onSceneChange: (sc) => {
      document.getElementById("biDesc").innerHTML = `<strong>${esc(sc.name_zh)}：</strong>${esc(sc.desc_zh)}（支持直接添加/拖动 3D 物品，右侧 8 路 Ego/Exo/三目实时同步）`;
    },
  });

  // Live view controls
  document.querySelectorAll("#modeToggle .tab-btn").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll("#modeToggle .tab-btn").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    if (studio) studio.setMode(b.dataset.mode);
    document.getElementById("replayTransport").style.opacity = b.dataset.mode === "replay" ? "1" : "0.45";
  }));
  document.querySelectorAll("#scenarioTabs .tab-btn").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll("#scenarioTabs .tab-btn").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    if (studio) studio.setScene(b.dataset.sc);
  }));
  document.querySelectorAll("#toolToggle .tab-btn").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll("#toolToggle .tab-btn").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    if (studio) studio.setTool(b.dataset.tool);
  }));
  document.querySelectorAll("[data-preset]").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll("[data-preset]").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    if (studio) studio.setPreset(b.dataset.preset);
  }));
  document.getElementById("toggleAvatarBtn").addEventListener("click", (e) => {
    const on = !e.currentTarget.classList.contains("active");
    e.currentTarget.classList.toggle("active", on);
    e.currentTarget.textContent = on ? "隐藏采集员" : "显示采集员";
    if (studio) studio.setAvatarVisible(on);
  });
  document.getElementById("toggleFrustumBtn").addEventListener("click", (e) => {
    const on = !e.currentTarget.classList.contains("active");
    e.currentTarget.classList.toggle("active", on);
    e.currentTarget.textContent = on ? "隐藏视锥" : "显示视锥";
    if (studio) studio.setShowFrustums(on);
  });
  document.getElementById("btnResetScene").addEventListener("click", () => { if (studio) studio.resetScene(); });

  let isPlaying = true;
  document.getElementById("biPlayBtn").addEventListener("click", (e) => {
    isPlaying = !isPlaying; e.currentTarget.textContent = isPlaying ? "暂停" : "播放";
    if (studio) studio.setPlaying(isPlaying);
  });
  document.getElementById("biScrub").addEventListener("input", (e) => { if (studio) studio.setSimTime(Number(e.target.value)); });
  document.getElementById("biSpeedSel").addEventListener("change", (e) => { if (studio) studio.setSpeed(Number(e.target.value)); });

  document.querySelectorAll("#handSelTabs .tab-btn").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll("#handSelTabs .tab-btn").forEach((x) => x.classList.remove("active"));
    b.classList.add("active"); curHand = b.dataset.hand;
    if (studio) { studio.setControlHand(curHand); syncManualSliders(curHand, studio.getManualHand(curHand)); }
  }));
  [["slManX", "x"], ["slManY", "y"], ["slManZ", "z"], ["slManOpen", "open"]].forEach(([id, key]) => {
    document.getElementById(id).addEventListener("input", (e) => {
      if (!studio) return;
      studio.setMode("manual");
      document.querySelectorAll("#modeToggle .tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === "manual"));
      studio.setManualHand(curHand, { [key]: Number(e.target.value) });
      syncManualSliders(curHand, studio.getManualHand(curHand));
    });
  });

  // Fault injection
  let fOcc = false, fSync = false, fEnc = false;
  function updateFaults() {
    document.getElementById("lblErrTx").textContent = `${Number(document.getElementById("slErrTx").value).toFixed(1)} mm`;
    document.getElementById("lblErrTilt").textContent = `${Number(document.getElementById("slErrTilt").value).toFixed(1)}°`;
    if (studio) studio.setFaults({ txMm: document.getElementById("slErrTx").value, tiltDeg: document.getElementById("slErrTilt").value, occlude: fOcc, syncDrift: fSync, encFreeze: fEnc });
  }
  document.getElementById("slErrTx").addEventListener("input", updateFaults);
  document.getElementById("slErrTilt").addEventListener("input", updateFaults);
  document.getElementById("btnFaultOcclude").addEventListener("click", (e) => { fOcc = !fOcc; e.currentTarget.classList.toggle("active", fOcc); e.currentTarget.textContent = fOcc ? "解除镜头遮挡" : "注入镜头遮挡"; updateFaults(); });
  document.getElementById("btnFaultSync").addEventListener("click", (e) => { fSync = !fSync; e.currentTarget.classList.toggle("active", fSync); e.currentTarget.textContent = fSync ? "帧头时间戳重对齐" : "注入时钟漂移 (68 ms)"; updateFaults(); });
  document.getElementById("btnFaultEnc").addEventListener("click", (e) => { fEnc = !fEnc; e.currentTarget.classList.toggle("active", fEnc); e.currentTarget.textContent = fEnc ? "解除磁编冻结" : "注入磁编冻结"; updateFaults(); });
  document.getElementById("btnFaultClear").addEventListener("click", () => {
    fOcc = fSync = fEnc = false;
    document.getElementById("slErrTx").value = 0; document.getElementById("slErrTilt").value = 0;
    ["btnFaultOcclude", "btnFaultSync", "btnFaultEnc"].forEach((id) => document.getElementById(id).classList.remove("active"));
    document.getElementById("btnFaultOcclude").textContent = "注入镜头遮挡";
    document.getElementById("btnFaultSync").textContent = "注入时钟漂移 (68 ms)";
    document.getElementById("btnFaultEnc").textContent = "注入磁编冻结";
    updateFaults();
  });

  // ==================== VIEW 2: Interactive 3D Asset Library ====================
  let curAssetCat = "all", selectedAssetId = "umi_f3_full", wireOn = false, bboxOn = false, flangeOn = false;
  function renderAssetLibrary() {
    const items = catalog.filter((x) => curAssetCat === "all" || x.category === curAssetCat);
    document.getElementById("assetCardList").innerHTML = items.map((it) => `
      <button class="asset-item ${it.id === selectedAssetId ? "active" : ""}" type="button" data-aid="${esc(it.id)}">
        <div class="a-top"><span>${esc(it.name_zh)}</span><span class="pill ${it.category === "hardware" ? "INFO" : it.category === "graspable" ? "PASS" : "WARN"}">${esc(it.cat_zh)}</span></div>
        <div class="a-sub">${(it.extents_mm || []).join("×")} mm · ${it.faces} 面 · ${it.watertight ? "水密" : "非水密"}</div>
      </button>`).join("");
    document.querySelectorAll("[data-aid]").forEach((b) => b.addEventListener("click", () => {
      selectedAssetId = b.dataset.aid; if (studio) studio.selectAsset(selectedAssetId); renderAssetLibrary(); renderAssetMeta();
    }));
  }
  function renderAssetMeta() {
    const it = catalog.find((x) => x.id === selectedAssetId) || catalog[0]; if (!it) return;
    const isFull = it.id === "umi_f3_full";
    document.getElementById("assetGripperCtrls").style.display = isFull ? "block" : "none";
    document.getElementById("btnAssetFlange").style.display = isFull ? "inline-block" : "none";
    document.getElementById("btnSpawnToLive").style.display = it.category !== "hardware" ? "inline-block" : "none";
    document.getElementById("assetMetaBox").innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
        <strong>${esc(it.name_zh)}</strong><span class="pill PASS">${(it.extents_mm || []).join(" × ")} mm · ${it.faces} 面</span>
      </div>
      <div style="font-size:13px;color:var(--text-2);">${esc(it.role_zh || "")}</div>
      ${it.check_zh ? `<div style="font-size:12.5px;margin-top:6px;padding-top:6px;border-top:1px dashed var(--border);">${esc(it.check_zh)}</div>` : ""}`;
  }
  document.querySelectorAll("#assetCatTabs .tab-btn").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll("#assetCatTabs .tab-btn").forEach((x) => x.classList.remove("active"));
    b.classList.add("active"); curAssetCat = b.dataset.cat; renderAssetLibrary();
  }));
  document.getElementById("btnAssetWire").addEventListener("click", (e) => { wireOn = !wireOn; e.currentTarget.classList.toggle("active", wireOn); if (studio) studio.setAssetWireframe(wireOn); });
  document.getElementById("btnAssetBbox").addEventListener("click", (e) => { bboxOn = !bboxOn; e.currentTarget.classList.toggle("active", bboxOn); if (studio) studio.setAssetBbox(bboxOn); });
  document.getElementById("btnAssetFlange").addEventListener("click", (e) => { flangeOn = !flangeOn; e.currentTarget.textContent = flangeOn ? "切换：手持指套" : "切换：机械臂法兰"; if (studio) studio.setAssetRobotMode(flangeOn); });
  document.getElementById("slAssetOpen").addEventListener("input", (e) => { document.getElementById("lblAssetOpen").textContent = `${e.target.value}°`; if (studio) studio.setAssetOpenDeg(e.target.value); });
  document.getElementById("slAssetExp").addEventListener("input", (e) => { document.getElementById("lblAssetExp").textContent = `${e.target.value}%`; if (studio) studio.setAssetExplode(e.target.value); });
  document.getElementById("btnSpawnToLive").addEventListener("click", () => {
    if (studio) { studio.addProp(selectedAssetId); studio.setTool("move_prop"); }
    switchView("live");
  });
  renderAssetLibrary(); renderAssetMeta();

  // ==================== VIEW 3: Full-Pipeline QA & SOP Work Orders ====================
  const CHECK_KEYS = ["encoder", "calib", "sync", "smoothness", "vision", "replay"];
  const STATUS_META = {
    auto_pass: { label: "自动放行", cls: "PASS" }, manual_pass: { label: "人工放行", cls: "PASS" },
    pending_review: { label: "待复核", cls: "WARN" }, intercepted: { label: "已拦截", cls: "FAIL" },
    device_locked: { label: "已锁机/隔离", cls: "PIPE" }, rejected: { label: "已打回重采", cls: "MUTED" },
  };
  function defState() { return { overrides: {}, lockedDevices: {}, resolvedAlerts: {}, unlockedAlerts: {}, sopChecked: {} }; }
  let uiState = (() => { try { return { ...defState(), ...JSON.parse(localStorage.getItem(STATE_KEY) || "{}") }; } catch (_) { return defState(); } })();
  const saveState = () => localStorage.setItem(STATE_KEY, JSON.stringify(uiState));
  const samples = pilot.samples || [], alerts = pilot.alerts || [], stages = pilot.pipeline_stages || [], unitPrice = Number(pilot.unit_price_yuan || 8);
  let curStageId = null, curStatusFilter = "all", activeDrawerId = null, activeSopId = null;
  const getStatus = (s) => uiState.overrides[s.sample_id] || s.initial_status;

  function renderQA() {
    const total = samples.length;
    const passCnt = samples.filter((s) => ["auto_pass", "manual_pass"].includes(getStatus(s))).length;
    const pendingCnt = samples.filter((s) => ["pending_review", "intercepted"].includes(getStatus(s))).length;
    const rejCnt = samples.filter((s) => getStatus(s) === "rejected").length;
    const lockCnt = Object.values(uiState.lockedDevices).filter(Boolean).length;
    const saved = lockCnt * Number(pilot.daily_device_quota || 200) * unitPrice + rejCnt * unitPrice;

    document.getElementById("wbStats").innerHTML = [
      { val: `${total} 条`, lbl: "全链路试采样本", cls: "" },
      { val: `${total ? Math.round((passCnt / total) * 100) : 0}% (${passCnt}/${total})`, lbl: "放行率", cls: "pass" },
      { val: `${pendingCnt} 条`, lbl: "待处理异常 / 拦截", cls: pendingCnt ? "fail" : "pass" },
      { val: `¥${saved.toLocaleString()}`, lbl: "预计止损返工成本", cls: saved ? "accent" : "" },
    ].map((k) => `<div class="stat-cell"><div class="val ${k.cls}">${esc(k.val)}</div><div class="lbl">${esc(k.lbl)}</div></div>`).join("");

    document.getElementById("stageStrip").innerHTML = stages.map((st) => `
      <button class="stage-card ${st.bad_count ? "has-err" : ""} ${curStageId === st.stage_id ? "active" : ""}" type="button" data-stage="${esc(st.stage_id)}">
        <div class="stage-step"><span>环节 ${st.step}</span><span style="color:${st.bad_count ? "var(--fail)" : "var(--pass)"}">${st.bad_count ? `异常 ${st.bad_count}` : "全绿"}</span></div>
        <div class="stage-name">${esc(st.name_zh)}</div><div class="stage-gate">${esc(st.gate_zh)}</div>
      </button>`).join("");
    document.querySelectorAll("[data-stage]").forEach((b) => b.addEventListener("click", () => { curStageId = curStageId === b.dataset.stage ? null : b.dataset.stage; renderQA(); }));
    const det = document.getElementById("stageDetail"); const stObj = stages.find((x) => x.stage_id === curStageId);
    det.hidden = !stObj;
    if (stObj) det.innerHTML = `<div><strong>常见故障</strong>${esc(stObj.common_faults_zh)}</div><div><strong>门禁统计</strong>通过 ${stObj.ok_count} / 异常 ${stObj.bad_count}</div><div><strong>解决方法</strong>${esc(stObj.solution_zh)}</div>`;

    document.getElementById("alertCards").innerHTML = alerts.map((a) => {
      const res = !!uiState.resolvedAlerts[a.alert_id], unl = !!uiState.unlockedAlerts[a.alert_id];
      const cls = res || unl ? "alert-card resolved" : a.level === "pipeline" ? "alert-card pipeline" : a.level === "warning" ? "alert-card warning" : "alert-card";
      const btnCls = a.level === "pipeline" ? "pipe" : a.level === "warning" ? "warn" : "fail";
      return `<article class="${cls}">
        <div style="display:flex;justify-content:space-between;align-items:center;"><span class="pill ${unl ? "PASS" : res ? "INFO" : a.level === "pipeline" ? "PIPE" : a.level === "warning" ? "WARN" : "FAIL"}">${unl ? "已复验闭环" : res ? "已处置待复验" : a.type === "device" ? "设备标定警报" : a.type === "pipeline" ? "固件/链路警报" : "操作级警报"}</span><span style="font-size:11px;color:var(--text-2);font-family:var(--font-mono);">${esc(a.alert_id)}</span></div>
        <h3>${esc(a.title)}</h3><p>${esc(a.reason)}</p>
        <div class="alert-foot"><span class="alert-save">止损：¥${a.estimated_saved_yuan}</span>
        <div class="alert-btns"><button class="btn-ghost" type="button" data-sop="${esc(a.alert_id)}">${unl ? "查看工单" : "修复工单 SOP"}</button>
        <button class="act-btn ${res || unl ? "pass" : btnCls}" type="button" data-alert="${esc(a.alert_id)}" ${res || unl ? "disabled" : ""}>${unl ? "已恢复" : res ? "已隔离" : esc(a.action_label)}</button></div></div>
      </article>`;
    }).join("");
    document.querySelectorAll("[data-alert]").forEach((b) => b.addEventListener("click", () => {
      const a = alerts.find((x) => x.alert_id === b.dataset.alert); if (!a) return;
      uiState.resolvedAlerts[a.alert_id] = true;
      if (a.action_type === "lock_device" || a.action_type === "isolate_device") { uiState.lockedDevices[a.target_id] = true; a.affected_sample_ids.forEach((sid) => { uiState.overrides[sid] = "device_locked"; }); }
      else { a.affected_sample_ids.forEach((sid) => { uiState.overrides[sid] = "rejected"; }); }
      saveState(); renderQA();
    }));
    document.querySelectorAll("[data-sop]").forEach((b) => b.addEventListener("click", () => openSop(b.dataset.sop)));

    const filtered = samples.filter((s) => {
      if (curStageId === "assembly" && s.checks.encoder.pass) return false;
      if (curStageId === "calib_sync" && s.checks.calib.pass && s.checks.sync.pass) return false;
      if (curStageId === "capture" && s.checks.smoothness.pass && s.checks.vision.pass) return false;
      if (curStageId === "attribution" && s.checks.replay.pass) return false;
      const st = getStatus(s);
      if (curStatusFilter === "attention") return st !== "auto_pass" && st !== "manual_pass";
      if (curStatusFilter !== "all" && st !== curStatusFilter) return false;
      return true;
    });
    document.querySelector("#sampleTable tbody").innerHTML = filtered.map((s) => {
      const sm = STATUS_META[getStatus(s)] || { label: getStatus(s), cls: "MUTED" };
      const attrCls = s.attribution === "device" ? "FAIL" : s.attribution === "pipeline" ? "PIPE" : s.attribution === "operator" ? "WARN" : "PASS";
      const dots = CHECK_KEYS.map((k) => `<span class="dot ${s.checks[k].pass ? "ok" : "bad"}" title="${esc(s.checks[k].label_zh)}: ${esc(s.checks[k].value)}"></span>`).join("");
      return `<tr class="clickable" data-sid="${esc(s.sample_id)}"><td style="font-family:var(--font-mono);font-weight:700;">${esc(s.sample_id)}</td><td><strong>${esc(s.task_zh)}</strong> <span class="pill MUTED">${esc(s.difficulty_zh)}</span></td><td>${esc(s.supplier_zh)} · <span style="font-family:var(--font-mono);font-size:11.5px;">${esc(s.device_id)}</span></td><td>${esc(s.operator_zh)}</td><td><span class="dots">${dots}</span></td><td><span class="pill ${attrCls}">${esc(s.attribution_zh)}</span></td><td><span class="pill ${sm.cls}">${esc(sm.label)}</span></td><td class="num" style="color:var(--accent);font-weight:650;">复核 →</td></tr>`;
    }).join("") || `<tr><td colspan="8" style="text-align:center;color:var(--text-2);padding:24px;">暂无匹配样本</td></tr>`;
    document.querySelectorAll("[data-sid]").forEach((r) => r.addEventListener("click", () => openDrawer(r.dataset.sid)));
  }

  document.querySelectorAll("#statusFilterTabs .tab-btn").forEach((b) => b.addEventListener("click", () => { document.querySelectorAll("#statusFilterTabs .tab-btn").forEach((x) => x.classList.remove("active")); b.classList.add("active"); curStatusFilter = b.dataset.status; renderQA(); }));
  document.getElementById("resetDemoBtn").addEventListener("click", () => { uiState = defState(); saveState(); curStageId = null; curStatusFilter = "all"; renderQA(); });

  function downloadFile(name, content, mime) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([content], { type: mime })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
  document.getElementById("exportCsvBtn").addEventListener("click", () => {
    const hdr = ["样本编号", "任务", "设备", "采集员", "磁编", "标定", "同步", "平滑", "视野", "回放", "归因", "状态"];
    const rows = samples.map((s) => [s.sample_id, s.task_zh, s.device_id, s.operator_zh, ...CHECK_KEYS.map((k) => s.checks[k].value), s.attribution_zh, (STATUS_META[getStatus(s)] || {}).label || ""]);
    downloadFile("umi_qa_report.csv", "\ufeff" + [hdr, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n"), "text/csv;charset=utf-8");
  });
  document.getElementById("exportJsonBtn").addEventListener("click", () => {
    downloadFile("umi_qa_report.json", JSON.stringify({ exported_at: new Date().toISOString(), state: uiState, samples: samples.map((s) => ({ ...s, current_status: getStatus(s) })) }, null, 2), "application/json");
  });

  const sopModal = document.getElementById("sopModal"), sopBg = document.getElementById("sopBackdrop"), sopBtn = document.getElementById("sopUnlockBtn");
  function openSop(aid) {
    const a = alerts.find((x) => x.alert_id === aid); if (!a) return; activeSopId = aid;
    document.getElementById("sopAlertId").textContent = `${a.alert_id} · ${a.target_name}`;
    document.getElementById("sopTitle").textContent = a.title;
    const ck = uiState.sopChecked[aid] || {}, unl = !!uiState.unlockedAlerts[aid];
    document.getElementById("sopBody").innerHTML = `<div class="sop-list">${(a.sop_steps || []).map((t, i) => `<label class="sop-item ${unl || ck[i] ? "done" : ""}"><input type="checkbox" data-si="${i}" ${unl || ck[i] ? "checked" : ""} ${unl ? "disabled" : ""}/><span><strong>步骤 ${i + 1}：</strong>${esc(t)}</span></label>`).join("")}</div>`;
    const refresh = () => { const done = (a.sop_steps || []).filter((_, i) => unl || !!(uiState.sopChecked[aid] || {})[i]).length; sopBtn.disabled = unl || done < (a.sop_steps || []).length; sopBtn.textContent = unl ? "已复验闭环" : done === (a.sop_steps || []).length ? a.unlock_label : `请先勾选全部步骤（${done}/${a.sop_steps.length}）`; };
    refresh();
    document.querySelectorAll("[data-si]").forEach((cb) => cb.addEventListener("change", () => { uiState.sopChecked[aid] = uiState.sopChecked[aid] || {}; uiState.sopChecked[aid][cb.dataset.si] = cb.checked; cb.closest(".sop-item").classList.toggle("done", cb.checked); saveState(); refresh(); }));
    sopModal.hidden = sopBg.hidden = false;
  }
  const closeSop = () => { sopModal.hidden = sopBg.hidden = true; activeSopId = null; };
  document.getElementById("sopCloseBtn").addEventListener("click", closeSop); sopBg.addEventListener("click", closeSop);
  sopBtn.addEventListener("click", () => { const a = alerts.find((x) => x.alert_id === activeSopId); if (!a) return; uiState.resolvedAlerts[a.alert_id] = uiState.unlockedAlerts[a.alert_id] = true; if (a.type === "device" || a.type === "pipeline") uiState.lockedDevices[a.target_id] = false; saveState(); renderQA(); closeSop(); });

  const dr = document.getElementById("reviewDrawer"), drBg = document.getElementById("drawerBackdrop");
  function openDrawer(sid) {
    const s = samples.find((x) => x.sample_id === sid); if (!s) return; activeDrawerId = sid;
    const sm = STATUS_META[getStatus(s)] || { label: getStatus(s), cls: "MUTED" };
    document.getElementById("drSampleId").textContent = `${s.sample_id} · ${s.device_id} · ${s.supplier_zh}`;
    document.getElementById("drTitle").textContent = `${s.task_zh}（${s.operator_zh}）`;
    document.getElementById("drawerBody").innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;"><span class="pill ${sm.cls}">状态：${esc(sm.label)}</span><button class="btn-primary-soft" type="button" id="btnReproduce3d">在 3D 实时台复现该故障 →</button></div>
      <div style="font-size:13px;background:var(--surface-alt);padding:10px 12px;border-radius:8px;"><strong>诊断：</strong>${esc(s.fault_summary_zh)}</div>
      <div class="checks-grid">${CHECK_KEYS.map((k) => { const c = s.checks[k]; return `<div class="check-card ${c.pass ? "" : "bad"}"><div class="c-top"><span>${esc(c.label_zh)}</span><span class="pill ${c.pass ? "PASS" : "FAIL"}">${c.pass ? "通过" : "不通过"}</span></div><div class="c-val">${esc(c.value)}</div><div class="c-thr">${esc(c.threshold)}</div></div>`; }).join("")}</div>`;
    document.getElementById("btnReproduce3d").addEventListener("click", () => {
      dr.hidden = drBg.hidden = true; switchView("live"); document.getElementById("btnFaultClear").click();
      if (s.fault_mode === "device_drift") { document.getElementById("slErrTx").value = 5; document.getElementById("slErrTilt").value = -2; updateFaults(); }
      else if (s.fault_mode === "cam_occluded") document.getElementById("btnFaultOcclude").click();
      else if (s.fault_mode === "sync_drift") document.getElementById("btnFaultSync").click();
      else if (s.fault_mode === "stuck_encoder") document.getElementById("btnFaultEnc").click();
    });
    dr.hidden = drBg.hidden = false;
  }
  const closeDr = () => { dr.hidden = drBg.hidden = true; activeDrawerId = null; };
  document.getElementById("drawerCloseBtn").addEventListener("click", closeDr); drBg.addEventListener("click", closeDr);
  [["btnManualPass", "manual_pass"], ["btnManualReject", "rejected"], ["btnManualLock", "device_locked"]].forEach(([id, st]) => {
    document.getElementById(id).addEventListener("click", () => { if (!activeDrawerId) return; uiState.overrides[activeDrawerId] = st; saveState(); renderQA(); openDrawer(activeDrawerId); });
  });
  renderQA();
})();
