(function () {
  const THEME_KEY = "umi_gripper_lab_theme_v3";
  const STATE_KEY = "umi_gripper_lab_review_state_v2";
  const data = window.UMI_LAB || {};
  const gripper = data.gripper || {};
  const cal = data.calibration || {};
  const demos = data.demos || {};
  const replay = data.replay || {};
  const pilot = data.pilot || {};

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ==================== Theme Toggle (default light) ====================
  const MOON_SVG = '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>';
  const SUN_SVG = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>';
  const themeIcon = document.getElementById("themeIcon");
  let viewer3d = null;
  let biStudio = null;

  function applyTheme(mode) {
    document.documentElement.setAttribute("data-theme", mode);
    if (themeIcon) themeIcon.innerHTML = mode === "dark" ? SUN_SVG : MOON_SVG;
    if (viewer3d) viewer3d.setTheme(mode);
    if (biStudio) biStudio.setTheme(mode);
  }
  applyTheme(localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light");
  document.getElementById("themeBtn").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
    localStorage.setItem(THEME_KEY, next);
  });

  // ==================== 3D Interactive Viewer (lazy init) ====================
  function renderLivePred(shiftMm) {
    const tasks = [
      { name: "抓水杯放托盘", max: 12.0 },
      { name: "水瓶入收纳盒", max: 9.0 },
      { name: "物料块入分格", max: 5.5 },
      { name: "圆销插孔(3mm)", max: 3.0 },
    ];
    const grid = document.getElementById("livePredGrid");
    if (!grid) return;
    grid.innerHTML = tasks
      .map((t) => {
        const ok = shiftMm <= t.max;
        return `<div class="pred-chip ${ok ? "" : "bad"}"><span>${esc(t.name)}</span><span>${ok ? "通过" : "翻车"}</span></div>`;
      })
      .join("");
  }

  function ensure3DViewer() {
    if (viewer3d) {
      setTimeout(() => viewer3d.resize(), 20);
      return;
    }
    const mount = document.getElementById("viewer3dMount");
    if (!mount || !window.initGripper3DViewer) return;

    viewer3d = window.initGripper3DViewer({
      mount,
      onOpenDegChange(deg) {
        const sl = document.getElementById("slOpenDeg");
        const lb = document.getElementById("lblOpenDeg");
        if (sl) sl.value = deg;
        if (lb) lb.textContent = `${deg}°`;
      },
      onTipShift(shiftMm) {
        const pill = document.getElementById("lblTipShift");
        if (pill) {
          pill.textContent = `甩尾 ${shiftMm.toFixed(1)} mm`;
          pill.className = `pill ${shiftMm > 3.0 ? "FAIL" : "INFO"}`;
        }
        renderLivePred(shiftMm);
      },
      onSelectPart(name, info) {
        const box = document.getElementById("partInspector");
        if (!box || !info) return;
        box.innerHTML = `
          <div class="pi-tag">已选中零件 · ${esc(name)}</div>
          <div class="pi-title">${esc(info.name_zh)}</div>
          <div class="pi-desc">${esc(info.desc_zh)}</div>
          <div class="pi-check">${esc(info.check_zh)}</div>`;
      },
    });
    renderLivePred(0);
    setTimeout(() => viewer3d && viewer3d.resize(), 30);
  }

  const slOpenDeg = document.getElementById("slOpenDeg");
  const slExplode = document.getElementById("slExplode");
  const slErrTx = document.getElementById("slErrTx");
  const slErrTilt = document.getElementById("slErrTilt");
  let autoOpenOn = false;
  let robotMode3d = false;

  slOpenDeg.addEventListener("input", () => {
    autoOpenOn = false;
    document.getElementById("lblOpenDeg").textContent = `${slOpenDeg.value}°`;
    if (viewer3d) viewer3d.setOpenDeg(slOpenDeg.value);
  });
  slExplode.addEventListener("input", () => {
    document.getElementById("lblExplode").textContent = `${slExplode.value}%`;
    if (viewer3d) viewer3d.setExplode(slExplode.value);
  });
  function sync3dErr() {
    document.getElementById("lblErrTx").textContent = `${Number(slErrTx.value).toFixed(1)} mm`;
    document.getElementById("lblErrTilt").textContent = `${Number(slErrTilt.value).toFixed(1)}°`;
    if (viewer3d) viewer3d.setError(slErrTx.value, slErrTilt.value);
  }
  slErrTx.addEventListener("input", sync3dErr);
  slErrTilt.addEventListener("input", sync3dErr);

  document.getElementById("btnAutoOpen").addEventListener("click", (e) => {
    autoOpenOn = !autoOpenOn;
    e.currentTarget.textContent = autoOpenOn ? "暂停开合动画" : "自动演示开合";
    if (viewer3d) viewer3d.setAutoPlay(autoOpenOn);
  });
  document.getElementById("btnReset3d").addEventListener("click", () => {
    autoOpenOn = false;
    document.getElementById("btnAutoOpen").textContent = "自动演示开合";
    slOpenDeg.value = 28; document.getElementById("lblOpenDeg").textContent = "28°";
    slExplode.value = 0; document.getElementById("lblExplode").textContent = "0%";
    slErrTx.value = 0; slErrTilt.value = 0; sync3dErr();
    if (viewer3d) {
      viewer3d.setOpenDeg(28);
      viewer3d.setExplode(0);
      viewer3d.setPreset("hero");
    }
  });
  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-preset]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      if (viewer3d) viewer3d.setPreset(btn.dataset.preset);
    });
  });
  document.getElementById("toggleModeBtn").addEventListener("click", (e) => {
    robotMode3d = !robotMode3d;
    e.currentTarget.textContent = robotMode3d ? "切换：手持指套形态" : "切换：机械臂法兰形态";
    e.currentTarget.classList.toggle("active", robotMode3d);
    if (viewer3d) viewer3d.setRobotMode(robotMode3d);
  });

  // ==================== Main View Switching ====================
  function ensureBimanual() {
    if (biStudio) {
      setTimeout(() => biStudio.resize(), 20);
      return;
    }
    if (window.initBimanualStudio) {
      biStudio = window.initBimanualStudio();
      setTimeout(() => biStudio && biStudio.resize(), 30);
    }
  }

  function switchView(view) {
    document.querySelectorAll(".view-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    document.querySelectorAll(".view-panel").forEach((p) => p.classList.toggle("active", p.id === `view-${view}`));
    if (view === "viewer3d") ensure3DViewer();
    if (view === "bimanual") ensureBimanual();
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  document.querySelectorAll(".view-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });
  document.getElementById("brandHome").addEventListener("click", (e) => {
    e.preventDefault();
    switchView("workbench");
  });
  document.getElementById("jump3dBtn").addEventListener("click", () => switchView("viewer3d"));
  const jumpBiBtn = document.getElementById("jumpBiBtn");
  if (jumpBiBtn) jumpBiBtn.addEventListener("click", () => switchView("bimanual"));

  // ==================== VIEW 1: Full-Pipeline Workbench ====================
  const CHECK_KEYS = ["encoder", "calib", "sync", "smoothness", "vision", "replay"];
  const STATUS_META = {
    auto_pass: { label: "自动放行", cls: "PASS" },
    manual_pass: { label: "人工放行", cls: "PASS" },
    pending_review: { label: "待复核", cls: "WARN" },
    intercepted: { label: "已拦截", cls: "FAIL" },
    device_locked: { label: "已锁机/隔离", cls: "PIPE" },
    rejected: { label: "已打回重采", cls: "MUTED" },
  };

  function defaultState() {
    return { overrides: {}, lockedDevices: {}, resolvedAlerts: {}, unlockedAlerts: {}, sopChecked: {} };
  }
  function loadState() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (raw) return { ...defaultState(), ...JSON.parse(raw) };
    } catch (_) {}
    return defaultState();
  }
  function saveState() {
    localStorage.setItem(STATE_KEY, JSON.stringify(uiState));
  }

  let uiState = loadState();
  let curGroupMode = "device";
  let curGroupFilter = null;
  let curStageId = null;
  let curStatusFilter = "all";
  let activeDrawerSampleId = null;
  let activeSopAlertId = null;

  const samples = pilot.samples || [];
  const alerts = pilot.alerts || [];
  const stages = pilot.pipeline_stages || [];
  const unitPrice = Number(pilot.unit_price_yuan || 8);

  function getStatus(sample) {
    return uiState.overrides[sample.sample_id] || sample.initial_status;
  }

  function matchStage(sample, stageId) {
    if (!stageId) return true;
    const c = sample.checks || {};
    if (stageId === "assembly") return !c.encoder.pass;
    if (stageId === "calib_sync") return !c.calib.pass || !c.sync.pass;
    if (stageId === "capture") return !c.smoothness.pass || !c.vision.pass;
    if (stageId === "attribution") return !c.replay.pass;
    if (stageId === "settlement") return getStatus(sample) !== "auto_pass" && getStatus(sample) !== "manual_pass";
    return true;
  }

  function renderWorkbench() {
    const total = samples.length;
    const statusList = samples.map((s) => getStatus(s));
    const passCnt = statusList.filter((st) => st === "auto_pass" || st === "manual_pass").length;
    const pendingCnt = statusList.filter((st) => st === "pending_review" || st === "intercepted").length;
    const rejectedCnt = statusList.filter((st) => st === "rejected").length;
    const lockedDevCount = Object.values(uiState.lockedDevices).filter(Boolean).length;
    const savedYuan = lockedDevCount * Number(pilot.daily_device_quota || 200) * unitPrice + rejectedCnt * unitPrice;

    document.getElementById("wbStats").innerHTML = [
      { val: `${total} 条`, lbl: "全链路试采样本（2 供应商 · 4 设备 · 4 任务）", cls: "" },
      { val: `${total ? Math.round((passCnt / total) * 100) : 0}% (${passCnt}/${total})`, lbl: "放行率（自动放行 + 人工改判通过）", cls: "pass" },
      { val: `${pendingCnt} 条`, lbl: "待处理异常 / 拦截样本", cls: pendingCnt > 0 ? "fail" : "pass" },
      { val: `¥${savedYuan.toLocaleString()}`, lbl: lockedDevCount ? `已锁机/隔离 ${lockedDevCount} 台 + 打回 ${rejectedCnt} 条止损` : "处置警报即可实时测算止损金额", cls: savedYuan > 0 ? "accent" : "" },
    ]
      .map((k) => `<div class="stat-cell"><div class="val ${k.cls}">${esc(k.val)}</div><div class="lbl">${esc(k.lbl)}</div></div>`)
      .join("");

    // 5-stage pipeline strip
    document.getElementById("stageStrip").innerHTML = stages
      .map((st) => {
        const active = curStageId === st.stage_id;
        return `<button class="stage-card ${st.bad_count > 0 ? "has-err" : ""} ${active ? "active" : ""}" type="button" data-stage="${esc(st.stage_id)}">
          <div class="stage-step"><span>环节 ${esc(st.step)}</span><span style="color:${st.bad_count ? "var(--fail)" : "var(--pass)"}">${st.bad_count ? `异常 ${st.bad_count}` : "全绿"}</span></div>
          <div class="stage-name">${esc(st.name_zh)}</div>
          <div class="stage-gate">${esc(st.gate_zh)}</div>
        </button>`;
      })
      .join("");

    document.querySelectorAll("[data-stage]").forEach((btn) => {
      btn.addEventListener("click", () => {
        curStageId = curStageId === btn.dataset.stage ? null : btn.dataset.stage;
        renderWorkbench();
      });
    });

    const stageDetail = document.getElementById("stageDetail");
    const activeStage = stages.find((x) => x.stage_id === curStageId);
    if (activeStage) {
      stageDetail.hidden = false;
      stageDetail.innerHTML = `
        <div><strong>常见故障</strong>${esc(activeStage.common_faults_zh)}</div>
        <div><strong>自动门禁</strong>${esc(activeStage.gate_zh)}（通过 ${activeStage.ok_count} / 异常 ${activeStage.bad_count}）</div>
        <div><strong>本系统怎么解决</strong>${esc(activeStage.solution_zh)}</div>`;
    } else {
      stageDetail.hidden = true;
    }

    // 3 Root-cause Alert Cards + SOP Button
    document.getElementById("alertCards").innerHTML = alerts
      .map((a) => {
        const resolved = !!uiState.resolvedAlerts[a.alert_id];
        const unlocked = !!uiState.unlockedAlerts[a.alert_id];
        const cls = unlocked ? "alert-card resolved" : resolved ? "alert-card resolved" : a.level === "pipeline" ? "alert-card pipeline" : a.level === "warning" ? "alert-card warning" : "alert-card";
        const pillCls = unlocked ? "PASS" : resolved ? "INFO" : a.level === "pipeline" ? "PIPE" : a.level === "warning" ? "WARN" : "FAIL";
        const pillTxt = unlocked ? "已复验闭环" : resolved ? "已处置待复验" : a.type === "device" ? "设备标定警报" : a.type === "pipeline" ? "固件/链路警报" : "操作级警报";
        const btnCls = a.level === "pipeline" ? "pipe" : a.level === "warning" ? "warn" : "fail";
        return `<article class="${cls}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span class="pill ${pillCls}">${pillTxt}</span>
            <span style="font-size:11.5px;color:var(--text-2);font-family:var(--font-mono);">${esc(a.alert_id)}</span>
          </div>
          <h3>${esc(a.title)}</h3>
          <p>${esc(a.reason)}</p>
          <div class="alert-foot">
            <span class="alert-save">${a.type === "operator" ? `打回 ${a.affected_sample_ids.length} 条（¥${a.estimated_saved_yuan}）` : `预计止损：${a.estimated_saved_clips} 条 ≈ ¥${a.estimated_saved_yuan}`}</span>
            <div class="alert-btns">
              <button class="btn-ghost" type="button" data-sop="${esc(a.alert_id)}">${unlocked ? "查看工单" : "修复工单 SOP"}</button>
              <button class="act-btn ${resolved || unlocked ? "pass" : btnCls}" type="button" data-alert="${esc(a.alert_id)}" ${resolved || unlocked ? "disabled" : ""}>${unlocked ? "已恢复上线" : resolved ? "已隔离/处置" : esc(a.action_label)}</button>
            </div>
          </div>
        </article>`;
      })
      .join("");

    document.querySelectorAll("[data-alert]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const a = alerts.find((x) => x.alert_id === btn.dataset.alert);
        if (!a) return;
        uiState.resolvedAlerts[a.alert_id] = true;
        if (a.action_type === "lock_device" || a.action_type === "isolate_device") {
          uiState.lockedDevices[a.target_id] = true;
          a.affected_sample_ids.forEach((sid) => { uiState.overrides[sid] = "device_locked"; });
        } else if (a.action_type === "reject_operator") {
          a.affected_sample_ids.forEach((sid) => { uiState.overrides[sid] = "rejected"; });
        }
        saveState();
        renderWorkbench();
      });
    });
    document.querySelectorAll("[data-sop]").forEach((btn) => {
      btn.addEventListener("click", () => openSopModal(btn.dataset.sop));
    });

    // Group Summary Cards
    const groupMap = new Map();
    samples.forEach((s) => {
      let id, title, sub, field;
      if (curGroupMode === "device") {
        id = s.device_id; field = "device_id"; title = s.device_id;
        const dev = (pilot.devices || {})[id] || {};
        sub = `${s.supplier_zh} · 标定 ${dev.calib_reproj_px || 0}px · 同步 ${dev.sync_offset_ms || 0}ms`;
      } else if (curGroupMode === "supplier") {
        id = s.supplier_id; field = "supplier_id"; title = s.supplier_zh;
        sub = ((pilot.suppliers || {})[id] || {}).region_zh || "";
      } else {
        id = s.operator_id; field = "operator_id"; title = `${s.operator_zh} (${s.operator_level_zh})`;
        sub = `${s.supplier_zh} · ${s.operator_id}`;
      }
      if (!groupMap.has(id)) groupMap.set(id, { id, field, title, sub, total: 0, ok: 0, bad: 0, locked: false });
      const g = groupMap.get(id);
      g.total += 1;
      const st = getStatus(s);
      if (st === "auto_pass" || st === "manual_pass") g.ok += 1;
      else g.bad += 1;
      if (curGroupMode === "device" && uiState.lockedDevices[id]) g.locked = true;
    });

    document.getElementById("groupSummary").innerHTML = Array.from(groupMap.values())
      .map((g) => {
        const okPct = g.total ? Math.round((g.ok / g.total) * 100) : 0;
        const isActive = curGroupFilter && curGroupFilter.field === g.field && curGroupFilter.id === g.id;
        const badge = g.locked ? '<span class="pill PIPE">已锁机/隔离</span>' : g.bad === 0 ? '<span class="pill PASS">健康</span>' : '<span class="pill WARN">有异常</span>';
        return `<button class="sum-card ${isActive ? "active" : ""}" type="button" data-gfield="${esc(g.field)}" data-gid="${esc(g.id)}" data-gtitle="${esc(g.title)}">
          <div class="s-title"><span>${esc(g.title)}</span>${badge}</div>
          <div class="s-sub">${esc(g.sub)}</div>
          <div class="s-bar"><i style="width:${okPct}%;background:#16a34a;"></i><i style="width:${100 - okPct}%;background:#dc2626;"></i></div>
          <div class="s-meta"><span>共 ${g.total} 条</span><span>放行 ${okPct}% · 异常 ${g.bad}</span></div>
        </button>`;
      })
      .join("");

    document.querySelectorAll(".sum-card").forEach((card) => {
      card.addEventListener("click", () => {
        const { gfield, gid, gtitle } = card.dataset;
        curGroupFilter = (curGroupFilter && curGroupFilter.field === gfield && curGroupFilter.id === gid) ? null : { field: gfield, id: gid, label: gtitle };
        renderWorkbench();
      });
    });

    // Filtered Sample Table
    const filtered = samples.filter((s) => {
      if (curGroupFilter && s[curGroupFilter.field] !== curGroupFilter.id) return false;
      if (!matchStage(s, curStageId)) return false;
      const st = getStatus(s);
      if (curStatusFilter === "all") return true;
      if (curStatusFilter === "attention") return st !== "auto_pass" && st !== "manual_pass";
      return st === curStatusFilter;
    });

    const hasFilter = curGroupFilter || curStageId || curStatusFilter !== "all";
    document.getElementById("clearFilterBtn").style.display = hasFilter ? "inline-block" : "none";
    const hints = [];
    if (activeStage) hints.push(`环节：${activeStage.name_zh}`);
    if (curGroupFilter) hints.push(curGroupFilter.label);
    document.getElementById("filterHint").textContent = hints.length
      ? `当前筛选：${hints.join(" / ")}（显示 ${filtered.length} / ${total} 条样本）`
      : `当前显示 ${filtered.length} / ${total} 条试采样本`;

    document.querySelector("#sampleTable tbody").innerHTML = filtered
      .map((s) => {
        const st = getStatus(s);
        const sm = STATUS_META[st] || { label: st, cls: "MUTED" };
        const attrCls = s.attribution === "device" ? "FAIL" : s.attribution === "pipeline" ? "PIPE" : s.attribution === "operator" ? "WARN" : "PASS";
        const dots = CHECK_KEYS
          .map((k) => {
            const c = s.checks[k];
            return `<span class="dot ${c.pass ? "ok" : "bad"}" title="${esc(c.label_zh)}: ${esc(c.value)}"></span>`;
          })
          .join("");
        return `<tr class="clickable" data-sid="${esc(s.sample_id)}">
          <td style="font-family:var(--font-mono);font-weight:700;">${esc(s.sample_id)}</td>
          <td><strong>${esc(s.task_zh)}</strong> <span class="pill MUTED">${esc(s.difficulty_zh)}</span></td>
          <td>${esc(s.supplier_zh)}<br/><span style="font-size:11.5px;color:var(--text-2);font-family:var(--font-mono);">${esc(s.device_id)}</span></td>
          <td>${esc(s.operator_zh)} <span style="font-size:11.5px;color:var(--text-2);">(${esc(s.operator_level_zh)})</span></td>
          <td><span class="dots" title="磁编 / 标定 / 同步 / 平滑 / 视野 / 回放">${dots}</span></td>
          <td><span class="pill ${attrCls}">${esc(s.attribution_zh)}</span></td>
          <td><span class="pill ${sm.cls}">${esc(sm.label)}</span></td>
          <td class="num" style="color:var(--accent);font-weight:650;">复核 →</td>
        </tr>`;
      })
      .join("") || `<tr><td colspan="8" style="text-align:center;color:var(--text-2);padding:26px;">当前筛选下暂无样本</td></tr>`;

    document.querySelectorAll("#sampleTable tbody tr.clickable").forEach((row) => {
      row.addEventListener("click", () => openDrawer(row.dataset.sid));
    });
  }

  document.querySelectorAll("#groupTabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#groupTabs .tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      curGroupMode = btn.dataset.group;
      curGroupFilter = null;
      renderWorkbench();
    });
  });
  document.querySelectorAll("#statusFilterTabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#statusFilterTabs .tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      curStatusFilter = btn.dataset.status;
      renderWorkbench();
    });
  });
  document.getElementById("clearFilterBtn").addEventListener("click", () => {
    curGroupFilter = null;
    curStageId = null;
    curStatusFilter = "all";
    document.querySelectorAll("#statusFilterTabs .tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.status === "all"));
    renderWorkbench();
  });
  document.getElementById("resetDemoBtn").addEventListener("click", () => {
    uiState = defaultState();
    saveState();
    curGroupFilter = null;
    curStageId = null;
    curStatusFilter = "all";
    document.querySelectorAll("#statusFilterTabs .tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.status === "all"));
    renderWorkbench();
  });

  // Export CSV / JSON
  function downloadText(filename, text, mime) {
    const blob = new Blob([text], { type: mime });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 500);
  }
  document.getElementById("exportCsvBtn").addEventListener("click", () => {
    const headers = ["样本编号", "任务", "难度", "供应商", "设备", "采集员", "磁编跨度", "标定误差", "时间同步", "平滑度", "视野遮挡", "回放结果", "归因", "处置状态"];
    const rows = samples.map((s) => [
      s.sample_id, s.task_zh, s.difficulty_zh, s.supplier_zh, s.device_id, s.operator_zh,
      s.checks.encoder.value, s.checks.calib.value, s.checks.sync.value,
      s.checks.smoothness.value, s.checks.vision.value, s.checks.replay.value,
      s.attribution_zh, (STATUS_META[getStatus(s)] || {}).label || getStatus(s),
    ]);
    const csv = "\ufeff" + [headers, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    downloadText("umi_pilot_qa_report.csv", csv, "text/csv;charset=utf-8");
  });
  document.getElementById("exportJsonBtn").addEventListener("click", () => {
    const report = {
      exported_at: new Date().toISOString(),
      batch_id: pilot.batch_id,
      state: uiState,
      samples: samples.map((s) => ({ ...s, current_status: getStatus(s) })),
    };
    downloadText("umi_pilot_qa_report.json", JSON.stringify(report, null, 2), "application/json;charset=utf-8");
  });

  // SOP Repair Modal
  const sopModal = document.getElementById("sopModal");
  const sopBackdrop = document.getElementById("sopBackdrop");
  const sopUnlockBtn = document.getElementById("sopUnlockBtn");

  function openSopModal(alertId) {
    const a = alerts.find((x) => x.alert_id === alertId);
    if (!a) return;
    activeSopAlertId = alertId;
    document.getElementById("sopAlertId").textContent = `${a.alert_id} · ${a.target_name}`;
    document.getElementById("sopTitle").textContent = a.title;

    const checked = uiState.sopChecked[alertId] || {};
    const unlocked = !!uiState.unlockedAlerts[alertId];

    document.getElementById("sopBody").innerHTML = `
      <div class="panel" style="padding:11px 13px;background:var(--surface-alt);">
        <p style="margin:0;color:var(--text);"><strong>根因诊断：</strong>${esc(a.reason)}</p>
      </div>
      <div style="font-size:12.5px;font-weight:700;color:var(--text-2);">标准修复与复验清单（逐项勾选后解锁恢复上线）：</div>
      <div class="sop-list">
        ${(a.sop_steps || []).map((step, idx) => {
          const isDone = unlocked || !!checked[idx];
          return `<label class="sop-item ${isDone ? "done" : ""}">
            <input type="checkbox" data-sop-idx="${idx}" ${isDone ? "checked" : ""} ${unlocked ? "disabled" : ""} />
            <span><strong>步骤 ${idx + 1}：</strong>${esc(step)}</span>
          </label>`;
        }).join("")}
      </div>`;

    const updateUnlockState = () => {
      const doneCnt = (a.sop_steps || []).filter((_, i) => unlocked || !!(uiState.sopChecked[alertId] || {})[i]).length;
      const allDone = doneCnt === (a.sop_steps || []).length;
      if (unlocked) {
        sopUnlockBtn.disabled = true;
        sopUnlockBtn.textContent = "已复验闭环 · 设备/人员恢复正常";
      } else if (allDone) {
        sopUnlockBtn.disabled = false;
        sopUnlockBtn.textContent = a.unlock_label || "复验通过 · 解锁恢复上线";
      } else {
        sopUnlockBtn.disabled = true;
        sopUnlockBtn.textContent = `请先勾选全部排查步骤（${doneCnt}/${(a.sop_steps || []).length}）`;
      }
    };
    updateUnlockState();

    document.querySelectorAll("[data-sop-idx]").forEach((cb) => {
      cb.addEventListener("change", () => {
        if (!uiState.sopChecked[alertId]) uiState.sopChecked[alertId] = {};
        uiState.sopChecked[alertId][cb.dataset.sopIdx] = cb.checked;
        cb.closest(".sop-item").classList.toggle("done", cb.checked);
        saveState();
        updateUnlockState();
      });
    });

    sopModal.hidden = false;
    sopBackdrop.hidden = false;
  }
  function closeSopModal() {
    sopModal.hidden = true;
    sopBackdrop.hidden = true;
    activeSopAlertId = null;
  }
  document.getElementById("sopCloseBtn").addEventListener("click", closeSopModal);
  sopBackdrop.addEventListener("click", closeSopModal);
  sopUnlockBtn.addEventListener("click", () => {
    if (!activeSopAlertId) return;
    const a = alerts.find((x) => x.alert_id === activeSopAlertId);
    if (!a) return;
    uiState.resolvedAlerts[a.alert_id] = true;
    uiState.unlockedAlerts[a.alert_id] = true;
    if (a.type === "device" || a.type === "pipeline") {
      uiState.lockedDevices[a.target_id] = false;
    }
    saveState();
    renderWorkbench();
    closeSopModal();
  });

  // Review Drawer
  const drawer = document.getElementById("reviewDrawer");
  const backdrop = document.getElementById("drawerBackdrop");
  function openDrawer(sid) {
    const s = samples.find((x) => x.sample_id === sid);
    if (!s) return;
    activeDrawerSampleId = sid;
    const st = getStatus(s);
    const sm = STATUS_META[st] || { label: st, cls: "MUTED" };
    document.getElementById("drSampleId").textContent = `${s.sample_id} · ${s.device_id} · ${s.supplier_zh}`;
    document.getElementById("drTitle").textContent = `${s.task_zh}（${s.operator_zh}）`;

    const checksHtml = CHECK_KEYS
      .map((k) => {
        const c = s.checks[k];
        return `<div class="check-card ${c.pass ? "" : "bad"}">
          <div class="c-top"><span>${esc(c.label_zh)}</span><span class="pill ${c.pass ? "PASS" : "FAIL"}">${c.pass ? "通过" : "不通过"}</span></div>
          <div class="c-val">${esc(c.value)}</div>
          <div class="c-thr">门槛：${esc(c.threshold)}</div>
        </div>`;
      })
      .join("");

    document.getElementById("drawerBody").innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <span class="pill ${sm.cls}">当前状态：${esc(sm.label)}</span>
        <span class="pill INFO">指尖甩尾 ${s.effective_tip_shift_mm} mm · 偏差 ${s.target_error_mm} mm</span>
      </div>
      <div class="panel" style="padding:11px 13px;background:var(--surface-alt);">
        <p style="margin:0;color:var(--text);"><strong>系统诊断：</strong>${esc(s.fault_summary_zh)}</p>
      </div>
      <div>
        <div class="drawer-video-lbl">1. 双视角手持采集画面（第三视角 + 顶部广角 RGB）</div>
        <video src="${esc(s.collect_rel || "")}" controls autoplay loop muted playsinline></video>
      </div>
      <div>
        <div class="drawer-video-lbl">2. 机械臂法兰回放校验画面</div>
        <video src="${esc(s.replay_rel || "")}" controls loop muted playsinline></video>
      </div>
      <div>
        <div class="drawer-video-lbl">3. 六项全链路自动体检结果</div>
        <div class="checks-grid">${checksHtml}</div>
      </div>`;

    drawer.hidden = false;
    backdrop.hidden = false;
  }
  function closeDrawer() {
    drawer.hidden = true;
    backdrop.hidden = true;
    activeDrawerSampleId = null;
  }
  document.getElementById("drawerCloseBtn").addEventListener("click", closeDrawer);
  backdrop.addEventListener("click", closeDrawer);

  function applyDrawerDecision(newStatus) {
    if (!activeDrawerSampleId) return;
    const s = samples.find((x) => x.sample_id === activeDrawerSampleId);
    if (!s) return;
    uiState.overrides[s.sample_id] = newStatus;
    if (newStatus === "device_locked") uiState.lockedDevices[s.device_id] = true;
    saveState();
    renderWorkbench();
    openDrawer(activeDrawerSampleId);
  }
  document.getElementById("btnManualPass").addEventListener("click", () => applyDrawerDecision("manual_pass"));
  document.getElementById("btnManualReject").addEventListener("click", () => applyDrawerDecision("rejected"));
  document.getElementById("btnManualLock").addEventListener("click", () => applyDrawerDecision("device_locked"));

  renderWorkbench();

  // ==================== VIEW 3: Calibration & Tolerance Lab ====================
  const after = cal.after_calibration || {};
  const before = cal.before_calibration || {};
  const pegReplays = (replay.replays || {}).peg_in_hole || [];
  const pegPassCnt = pegReplays.filter((r) => r.success).length;
  const cupReplays = (replay.replays || {}).cup_pick_place || [];
  const cupPassCnt = cupReplays.filter((r) => r.success).length;

  document.getElementById("statStrip").innerHTML = [
    { val: `${Object.keys(gripper.parts || {}).length} 个零件`, lbl: "蓝白 UMI-F3 造型，全部封闭水密" },
    { val: `${gripper.lever_arm_mm || 126.5} mm`, lbl: "顶部视觉仓到指尖的杠杆臂" },
    { val: `${(before.reproj_error_px || 0).toFixed(1)} → ${(after.reproj_error_px || 0).toFixed(2)} px`, lbl: "标定前后棋盘格对准偏差" },
    { val: `水杯 ${cupPassCnt}/6 · 插孔 ${pegPassCnt}/6`, lbl: "6 档误差测试下的任务成功率" },
  ]
    .map((k) => `<div class="stat-cell"><div class="val">${esc(k.val)}</div><div class="lbl">${esc(k.lbl)}</div></div>`)
    .join("");

  const cadImg = document.getElementById("cadImg");
  const cadMap = { assembled: "assets/gripper_assembled.png", exploded: "assets/gripper_exploded.png", pilot_preview: "assets/pilot_tasks_preview.png" };
  document.querySelectorAll("#cadTabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#cadTabs .tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      cadImg.src = cadMap[btn.dataset.cad] || cadMap.assembled;
    });
  });

  const roleZh = {
    part_sensor_pod: ["倒 Y 形三目视觉仓", "珍珠白多面切面仓体，内置顶部广角 RGB + 双路 SLAM"],
    part_camera_optics: ["阶梯镜头环 ×3", "冷钛灰金属镜筒，包裹 1 颗广角与 2 颗 SLAM 镜头"],
    part_hinge_hub: ["后置圆柱铰链轴座", "Ø28 mm 倒角转轴座，支持剪刀臂最大 130° 开合"],
    part_jaw_left: ["左剪刀式夹爪臂", "珍珠白倒角收窄双臂（拇指操控侧）"],
    part_jaw_right: ["右剪刀式夹爪臂", "珍珠白倒角收窄双臂（食/中指操控侧）"],
    part_pad_left: ["左钴蓝弧面触觉指垫", "贴合圆柱面的弧形防滑垫，带双排/三排触觉圆点纹"],
    part_pad_right: ["右钴蓝弧面触觉指垫", "贴合圆柱面的弧形防滑垫，带双排/三排触觉圆点纹"],
    part_strap_left: ["左拇指魔术贴指套", "腕下卡槽支架 + 深海蓝紧凑拇指套环"],
    part_strap_right: ["右食中指魔术贴指套", "腕下卡槽支架 + 深海蓝加宽双指套环"],
  };
  document.querySelector("#partsTable tbody").innerHTML = Object.entries(gripper.parts || {})
    .map(([key, info]) => {
      const [nm, desc] = roleZh[key] || [info.label, info.role];
      return `<tr><td><strong>${esc(nm)}</strong></td><td>${esc(desc)}</td><td class="num">${(info.extents_mm || []).join(" × ")}</td><td><span class="pill ${info.watertight ? "PASS" : "FAIL"}">${info.watertight ? "水密" : "破洞"}</span></td></tr>`;
    })
    .join("");

  document.getElementById("calCards").innerHTML = `
    <div class="panel"><h3>标定前（假设视觉仓装歪 +5 mm / -2°）</h3><p>棋盘格对准偏差：<strong>${before.reproj_error_px || 0} 像素</strong></p><p>指尖实际位置误差：<strong>${before.tcp_pos_error_mm || 0} mm</strong></p><p>夹爪倾斜角度误差：<strong>${before.tcp_rot_error_deg || 0}°</strong></p></div>
    <div class="panel"><h3>标定后（OpenCV 解出相机与 SLAM 关系）</h3><p>有效标定照片：<strong>${cal.n_poses_valid || 0} / ${cal.n_poses_total || 16} 张</strong></p><p>棋盘格对准偏差：<strong>${after.reproj_error_px || 0} 像素</strong></p><p>指尖位置误差：<strong>${after.tcp_pos_error_mm || 0} mm</strong>（角度仅偏 <strong>${after.tcp_rot_error_deg || 0}°</strong>）</p></div>`;

  const collectStage = document.getElementById("collectStage");
  function showCollect(task) {
    const d = demos[task];
    if (!d) return;
    const out = d.outcome || {};
    const title = task === "cup_pick_place" ? "抓水杯放托盘" : "圆销插孔（3 mm 间隙）";
    collectStage.innerHTML = `<video src="${esc(d.sync_mp4_rel)}" controls autoplay loop muted playsinline></video><div class="demo-meta"><span><strong>${title}</strong> · 共录 ${d.n_samples} 帧（${d.duration_s} 秒）· 结果：<strong>${esc(out.label_zh || "")}</strong>（误差 ${out.target_error_mm} mm）</span><span class="pill ${out.success ? "PASS" : "FAIL"}">${out.success ? "采集成功" : "失败"}</span></div>`;
  }
  document.querySelectorAll("#collectTabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#collectTabs .tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      showCollect(btn.dataset.task);
    });
  });
  showCollect("cup_pick_place");

  let curTask = "cup_pick_place", curCond = "calibrated";
  const conds = replay.conditions || [];
  const condTabs = document.getElementById("replayCondTabs");
  condTabs.innerHTML = conds.map((c, i) => `<button class="tab-btn ${i === 0 ? "active" : ""}" type="button" data-cond="${esc(c.id)}">${esc(c.label_zh)}</button>`).join("");
  const replayStage = document.getElementById("replayStage");
  function renderReplay() {
    const list = (replay.replays || {})[curTask] || [];
    const item = list.find((x) => x.cond_id === curCond) || list[0];
    if (!item) return;
    const taskTitle = curTask === "cup_pick_place" ? "抓水杯放托盘" : "圆销插孔（3 mm 间隙）";
    replayStage.innerHTML = `<video src="${esc(item.video_rel)}" controls autoplay loop muted playsinline></video><div class="demo-meta"><span><strong>${taskTitle} · ${esc(item.short_zh)}</strong> — ${esc(item.label_zh)}（距离目标中心 ${item.target_error_mm} mm）</span><div style="display:flex;gap:8px;align-items:center;"><span class="pill INFO">指尖等效偏 ${item.effective_tip_shift_mm} mm</span><span class="pill ${item.success ? "PASS" : "FAIL"}">${item.success ? "成功" : "翻车"}</span></div></div>`;
  }
  document.querySelectorAll("#replayTaskTabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#replayTaskTabs .tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      curTask = btn.dataset.rtask;
      renderReplay();
    });
  });
  condTabs.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      condTabs.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      curCond = btn.dataset.cond;
      renderReplay();
    });
  });
  renderReplay();

  const cupMap = Object.fromEntries(cupReplays.map((r) => [r.cond_id, r]));
  const pegMap = Object.fromEntries(pegReplays.map((r) => [r.cond_id, r]));
  document.querySelector("#replayTable tbody").innerHTML = conds
    .map((c) => {
      const cr = cupMap[c.id] || {}, pr = pegMap[c.id] || {};
      return `<tr><td><strong>${esc(c.label_zh)}</strong> <span style="color:var(--text-2);font-size:12px;">(${esc(c.short_zh)})</span></td><td class="num">${cr.effective_tip_shift_mm != null ? cr.effective_tip_shift_mm + " mm" : "—"}</td><td><span class="pill ${cr.success ? "PASS" : "FAIL"}">${cr.success ? "成功" : "翻车"}</span> ${esc(cr.label_zh || "")}</td><td><span class="pill ${pr.success ? "PASS" : "FAIL"}">${pr.success ? "成功" : "翻车"}</span> ${esc(pr.label_zh || "")}</td></tr>`;
    })
    .join("");
})();
