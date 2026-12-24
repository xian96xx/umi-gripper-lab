(function () {
  const THEME_KEY = "umi_gripper_lab_theme_v2";
  const STATE_KEY = "umi_gripper_lab_review_state_v1";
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
  function applyTheme(mode) {
    document.documentElement.setAttribute("data-theme", mode);
    if (themeIcon) themeIcon.innerHTML = mode === "dark" ? SUN_SVG : MOON_SVG;
  }
  applyTheme(localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light");
  document.getElementById("themeBtn").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
    localStorage.setItem(THEME_KEY, next);
  });

  // ==================== Main View Switching ====================
  function switchView(view) {
    document.querySelectorAll(".view-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    document.querySelectorAll(".view-panel").forEach((p) => p.classList.toggle("active", p.id === `view-${view}`));
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  document.querySelectorAll(".view-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });
  document.getElementById("brandHome").addEventListener("click", (e) => {
    e.preventDefault();
    switchView("workbench");
  });

  // ==================== VIEW 1: Supplier Pilot QA Workbench ====================
  const STATUS_META = {
    auto_pass: { label: "自动放行", cls: "PASS" },
    manual_pass: { label: "人工放行", cls: "PASS" },
    pending_review: { label: "待复核", cls: "WARN" },
    intercepted: { label: "已拦截", cls: "FAIL" },
    device_locked: { label: "已锁机待重标", cls: "FAIL" },
    rejected: { label: "已打回重采", cls: "MUTED" },
  };

  function loadState() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return { overrides: {}, lockedDevices: {}, resolvedAlerts: {} };
  }
  function saveState() {
    localStorage.setItem(STATE_KEY, JSON.stringify(uiState));
  }

  let uiState = loadState();
  let curGroupMode = "device";
  let curGroupFilter = null; // { key, id, label }
  let curStatusFilter = "all";
  let activeDrawerSampleId = null;

  const samples = pilot.samples || [];
  const alerts = pilot.alerts || [];
  const unitPrice = Number(pilot.unit_price_yuan || 8);

  function getStatus(sample) {
    return uiState.overrides[sample.sample_id] || sample.initial_status;
  }

  function renderWorkbench() {
    // 1. Live KPI Strip
    const total = samples.length;
    const statusList = samples.map((s) => getStatus(s));
    const passCnt = statusList.filter((st) => st === "auto_pass" || st === "manual_pass").length;
    const pendingCnt = statusList.filter((st) => st === "pending_review" || st === "intercepted").length;
    const rejectedCnt = statusList.filter((st) => st === "rejected").length;
    const lockedDevCount = Object.values(uiState.lockedDevices).filter(Boolean).length;
    const savedYuan = lockedDevCount * Number(pilot.daily_device_quota || 200) * unitPrice + rejectedCnt * unitPrice;

    document.getElementById("wbStats").innerHTML = [
      { val: `${total} 条`, lbl: "本批试采样本（2 供应商 · 3 设备 · 4 任务）", cls: "" },
      { val: `${total ? Math.round((passCnt / total) * 100) : 0}% (${passCnt}/${total})`, lbl: "放行率（自动放行 + 人工改判通过）", cls: "pass" },
      { val: `${pendingCnt} 条`, lbl: "当前待处理异常 / 拦截样本", cls: pendingCnt > 0 ? "fail" : "pass" },
      { val: `¥${savedYuan.toLocaleString()}`, lbl: lockedDevCount ? `已锁机 ${lockedDevCount} 台 + 打回 ${rejectedCnt} 条预计止损` : "点击下方警报处置即可实时测算止损", cls: savedYuan > 0 ? "accent" : "" },
    ]
      .map((k) => `<div class="stat-cell"><div class="val ${k.cls}">${esc(k.val)}</div><div class="lbl">${esc(k.lbl)}</div></div>`)
      .join("");

    // 2. Alert Cards
    document.getElementById("alertCards").innerHTML = alerts
      .map((a) => {
        const done = !!uiState.resolvedAlerts[a.alert_id];
        const cardCls = done ? "alert-card resolved" : a.level === "warning" ? "alert-card warning" : "alert-card";
        const btnCls = a.level === "warning" ? "warn" : "fail";
        const doneTxt = a.action_type === "lock_device" ? "已锁机停采（等待重标验收）" : "已批量打回重采（已推培训）";
        return `<article class="${cardCls}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span class="pill ${done ? "PASS" : a.level === "warning" ? "WARN" : "FAIL"}">${done ? "已处置" : a.type === "device" ? "设备级警报" : "操作级警报"}</span>
            <span style="font-size:12px;color:var(--text-2);font-family:var(--font-mono);">${esc(a.alert_id)}</span>
          </div>
          <h3>${esc(a.title)}</h3>
          <p>${esc(a.reason)}</p>
          <div class="alert-foot">
            <span class="alert-save">${a.type === "device" ? `预计止损：${a.estimated_saved_clips} 条 ≈ ¥${a.estimated_saved_yuan}` : `涉及打回：${a.affected_sample_ids.length} 条（¥${a.estimated_saved_yuan}）`}</span>
            <button class="act-btn ${done ? "pass" : btnCls}" type="button" data-alert="${esc(a.alert_id)}" ${done ? "disabled" : ""}>${done ? doneTxt : esc(a.action_label)}</button>
          </div>
        </article>`;
      })
      .join("");

    document.querySelectorAll("[data-alert]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const alert = alerts.find((x) => x.alert_id === btn.dataset.alert);
        if (!alert) return;
        uiState.resolvedAlerts[alert.alert_id] = true;
        if (alert.action_type === "lock_device") {
          uiState.lockedDevices[alert.target_id] = true;
          alert.affected_sample_ids.forEach((sid) => {
            uiState.overrides[sid] = "device_locked";
          });
        } else if (alert.action_type === "reject_operator") {
          alert.affected_sample_ids.forEach((sid) => {
            uiState.overrides[sid] = "rejected";
          });
        }
        saveState();
        renderWorkbench();
      });
    });

    // 3. Group Summary Cards
    const groupMap = new Map();
    samples.forEach((s) => {
      let id, title, sub, field;
      if (curGroupMode === "device") {
        id = s.device_id;
        field = "device_id";
        title = s.device_id;
        const dev = (pilot.devices || {})[id] || {};
        sub = `${s.supplier_zh} · 标定 ${dev.calib_reproj_px || 0} px`;
      } else if (curGroupMode === "supplier") {
        id = s.supplier_id;
        field = "supplier_id";
        title = s.supplier_zh;
        sub = ((pilot.suppliers || {})[id] || {}).region_zh || "";
      } else {
        id = s.operator_id;
        field = "operator_id";
        title = `${s.operator_zh} (${s.operator_level_zh})`;
        sub = `${s.supplier_zh} · ${s.operator_id}`;
      }
      if (!groupMap.has(id)) {
        groupMap.set(id, { id, field, title, sub, total: 0, ok: 0, bad: 0, locked: false });
      }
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
        const badge = g.locked
          ? '<span class="pill FAIL">已锁机</span>'
          : g.bad === 0
            ? '<span class="pill PASS">健康</span>'
            : '<span class="pill WARN">有异常</span>';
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
        const field = card.dataset.gfield;
        const id = card.dataset.gid;
        const title = card.dataset.gtitle;
        if (curGroupFilter && curGroupFilter.field === field && curGroupFilter.id === id) {
          curGroupFilter = null;
        } else {
          curGroupFilter = { field, id, label: title };
        }
        renderWorkbench();
      });
    });

    // 4. Filtered Sample Table
    const filtered = samples.filter((s) => {
      if (curGroupFilter && s[curGroupFilter.field] !== curGroupFilter.id) return false;
      const st = getStatus(s);
      if (curStatusFilter === "all") return true;
      if (curStatusFilter === "attention") return st !== "auto_pass" && st !== "manual_pass";
      return st === curStatusFilter;
    });

    const clearBtn = document.getElementById("clearFilterBtn");
    clearBtn.style.display = curGroupFilter || curStatusFilter !== "all" ? "inline-block" : "none";
    document.getElementById("filterHint").textContent = curGroupFilter
      ? `当前筛选：${curGroupFilter.label}（显示 ${filtered.length} / ${total} 条样本）`
      : `当前显示 ${filtered.length} / ${total} 条试采样本`;

    document.querySelector("#sampleTable tbody").innerHTML = filtered
      .map((s) => {
        const st = getStatus(s);
        const sm = STATUS_META[st] || { label: st, cls: "MUTED" };
        const attrCls = s.attribution === "device" ? "FAIL" : s.attribution === "operator" ? "WARN" : "PASS";
        const dots = ["calib", "smoothness", "vision", "replay"]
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
          <td><span class="dots" title="标定 / 平滑度 / 视野 / 回放">${dots}</span></td>
          <td><span class="pill ${attrCls}">${esc(s.attribution_zh)}</span></td>
          <td><span class="pill ${sm.cls}">${esc(sm.label)}</span></td>
          <td class="num" style="color:var(--accent);font-weight:650;">复核 →</td>
        </tr>`;
      })
      .join("") || `<tr><td colspan="8" style="text-align:center;color:var(--text-2);padding:28px;">当前筛选下暂无样本</td></tr>`;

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
    curStatusFilter = "all";
    document.querySelectorAll("#statusFilterTabs .tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.status === "all"));
    renderWorkbench();
  });
  document.getElementById("resetDemoBtn").addEventListener("click", () => {
    uiState = { overrides: {}, lockedDevices: {}, resolvedAlerts: {} };
    saveState();
    curGroupFilter = null;
    curStatusFilter = "all";
    document.querySelectorAll("#statusFilterTabs .tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.status === "all"));
    renderWorkbench();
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

    const checksHtml = ["calib", "smoothness", "vision", "replay"]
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
      <div class="panel" style="padding:12px 14px;background:var(--surface-alt);">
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
        <div class="drawer-video-lbl">3. 四项自动体检结果</div>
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
    if (newStatus === "device_locked") {
      uiState.lockedDevices[s.device_id] = true;
    }
    saveState();
    renderWorkbench();
    openDrawer(activeDrawerSampleId);
  }
  document.getElementById("btnManualPass").addEventListener("click", () => applyDrawerDecision("manual_pass"));
  document.getElementById("btnManualReject").addEventListener("click", () => applyDrawerDecision("rejected"));
  document.getElementById("btnManualLock").addEventListener("click", () => applyDrawerDecision("device_locked"));

  renderWorkbench();

  // ==================== VIEW 2: Physics Lab (existing 4 steps) ====================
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
  const cadMap = {
    assembled: "assets/gripper_assembled.png",
    exploded: "assets/gripper_exploded.png",
    pilot_preview: "assets/pilot_tasks_preview.png",
  };
  document.querySelectorAll("#cadTabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#cadTabs .tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      cadImg.src = cadMap[btn.dataset.cad] || cadMap.assembled;
    });
  });

  const roleZh = {
    part_sensor_pod: ["倒 Y 形三目视觉仓", "珍珠白多面切面仓体，内置顶部广角 RGB + 双路 SLAM"],
    part_camera_optics: ["阶梯镜头环 ×3", "冷钛灰金属质感镜筒，包裹 1 颗广角与 2 颗 SLAM 镜头"],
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
      return `<tr>
        <td><strong>${esc(nm)}</strong></td>
        <td>${esc(desc)}</td>
        <td class="num">${(info.extents_mm || []).join(" × ")}</td>
        <td><span class="pill ${info.watertight ? "PASS" : "FAIL"}">${info.watertight ? "水密" : "破洞"}</span></td>
      </tr>`;
    })
    .join("");

  document.getElementById("calCards").innerHTML = `
    <div class="panel">
      <h3>标定前（假设视觉仓装歪 +5 mm / -2°）</h3>
      <p>棋盘格对准偏差：<strong>${before.reproj_error_px || 0} 像素</strong>（红叉明显偏离黑格角点）</p>
      <p>指尖实际位置误差：<strong>${before.tcp_pos_error_mm || 0} mm</strong></p>
      <p>夹爪倾斜角度误差：<strong>${before.tcp_rot_error_deg || 0}°</strong></p>
    </div>
    <div class="panel">
      <h3>标定后（OpenCV 解出相机与视觉仓 SLAM 关系）</h3>
      <p>有效标定照片：<strong>${cal.n_poses_valid || 0} / ${cal.n_poses_total || 16} 张</strong></p>
      <p>棋盘格对准偏差：<strong>${after.reproj_error_px || 0} 像素</strong>（蓝叉稳稳落在角点中心）</p>
      <p>指尖位置误差：<strong>${after.tcp_pos_error_mm || 0} mm</strong>（角度仅偏 <strong>${after.tcp_rot_error_deg || 0}°</strong>）</p>
    </div>`;

  const collectStage = document.getElementById("collectStage");
  function showCollect(task) {
    const d = demos[task];
    if (!d) return;
    const out = d.outcome || {};
    const title = task === "cup_pick_place" ? "抓水杯放托盘" : "圆销插孔（3 mm 间隙）";
    collectStage.innerHTML = `
      <video src="${esc(d.sync_mp4_rel)}" controls autoplay loop muted playsinline></video>
      <div class="demo-meta">
        <span><strong>${title}</strong> · 共录 ${d.n_samples} 帧（${d.duration_s} 秒）· 结果：<strong>${esc(out.label_zh || "")}</strong>（误差 ${out.target_error_mm} mm）</span>
        <span class="pill ${out.success ? "PASS" : "FAIL"}">${out.success ? "采集成功" : "失败"}</span>
      </div>`;
  }
  document.querySelectorAll("#collectTabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#collectTabs .tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      showCollect(btn.dataset.task);
    });
  });
  showCollect("cup_pick_place");

  let curTask = "cup_pick_place";
  let curCond = "calibrated";
  const conds = replay.conditions || [];
  const condTabs = document.getElementById("replayCondTabs");
  condTabs.innerHTML = conds
    .map((c, i) => `<button class="tab-btn ${i === 0 ? "active" : ""}" type="button" data-cond="${esc(c.id)}">${esc(c.label_zh)}</button>`)
    .join("");
  const replayStage = document.getElementById("replayStage");
  function renderReplay() {
    const list = (replay.replays || {})[curTask] || [];
    const item = list.find((x) => x.cond_id === curCond) || list[0];
    if (!item) return;
    const taskTitle = curTask === "cup_pick_place" ? "抓水杯放托盘" : "圆销插孔（3 mm 间隙）";
    replayStage.innerHTML = `
      <video src="${esc(item.video_rel)}" controls autoplay loop muted playsinline></video>
      <div class="demo-meta">
        <span><strong>${taskTitle} · ${esc(item.short_zh)}</strong> — ${esc(item.label_zh)}（距离目标中心 ${item.target_error_mm} mm）</span>
        <div style="display:flex;gap:8px;align-items:center;">
          <span class="pill INFO">指尖等效偏 ${item.effective_tip_shift_mm} mm</span>
          <span class="pill ${item.success ? "PASS" : "FAIL"}">${item.success ? "成功" : "翻车"}</span>
        </div>
      </div>`;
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
      const cr = cupMap[c.id] || {};
      const pr = pegMap[c.id] || {};
      return `<tr>
        <td><strong>${esc(c.label_zh)}</strong> <span style="color:var(--text-2);font-size:12px;">(${esc(c.short_zh)})</span></td>
        <td class="num">${cr.effective_tip_shift_mm != null ? cr.effective_tip_shift_mm + " mm" : "—"}</td>
        <td><span class="pill ${cr.success ? "PASS" : "FAIL"}">${cr.success ? "成功" : "翻车"}</span> ${esc(cr.label_zh || "")}</td>
        <td><span class="pill ${pr.success ? "PASS" : "FAIL"}">${pr.success ? "成功" : "翻车"}</span> ${esc(pr.label_zh || "")}</td>
      </tr>`;
    })
    .join("");
})();
