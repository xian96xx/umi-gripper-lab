(function () {
  const THEME_KEY = "umi_gripper_lab_theme_v1";
  const data = window.UMI_LAB || {};
  const gripper = data.gripper || {};
  const cal = data.calibration || {};
  const demos = data.demos || {};
  const replay = data.replay || {};

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // Theme toggle with persistence & sun/moon icon swap
  const MOON_SVG = '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>';
  const SUN_SVG = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>';
  const themeIcon = document.getElementById("themeIcon");
  function applyTheme(mode) {
    document.documentElement.setAttribute("data-theme", mode);
    if (themeIcon) themeIcon.innerHTML = mode === "dark" ? SUN_SVG : MOON_SVG;
  }
  const saved = localStorage.getItem(THEME_KEY);
  applyTheme(saved === "dark" ? "dark" : "light");
  document.getElementById("themeBtn").addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme");
    const next = cur === "dark" ? "light" : "dark";
    applyTheme(next);
    localStorage.setItem(THEME_KEY, next);
  });

  // Top 4 plain-language numbers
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

  // Step 1: CAD view switch & parts table
  const cadImg = document.getElementById("cadImg");
  document.querySelectorAll("#cadTabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#cadTabs .tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const mode = btn.getAttribute("data-cad");
      cadImg.src = mode === "exploded" ? "assets/gripper_exploded.png" : "assets/gripper_assembled.png";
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

  // Step 2: Calibration cards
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

  // Step 3: Handheld collection video switch
  const collectStage = document.getElementById("collectStage");
  function showCollect(task) {
    const d = demos[task];
    if (!d) return;
    const out = d.outcome || {};
    const title = task === "cup_pick_place" ? "抓水杯放托盘" : "圆销插孔（3 mm 间隙）";
    collectStage.innerHTML = `
      <video src="${esc(d.sync_mp4_rel)}" controls autoplay loop muted playsinline></video>
      <div class="demo-meta">
        <span><strong>${title}</strong> · 共录 ${d.n_samples} 帧（${d.duration_s} 秒）· 结果：<strong>${esc(out.label_zh || "")}</strong>（对准误差 ${out.target_error_mm} mm）</span>
        <span class="pill ${out.success ? "PASS" : "FAIL"}">${out.success ? "采集成功" : "失败"}</span>
      </div>`;
  }
  document.querySelectorAll("#collectTabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#collectTabs .tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      showCollect(btn.getAttribute("data-task"));
    });
  });
  showCollect("cup_pick_place");

  // Step 4: Interactive replay explorer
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
      curTask = btn.getAttribute("data-rtask");
      renderReplay();
    });
  });
  condTabs.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      condTabs.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      curCond = btn.getAttribute("data-cond");
      renderReplay();
    });
  });
  renderReplay();

  // Summary 6x2 table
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
