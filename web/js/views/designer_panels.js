/* HTML of the Capture Designer panels: project tree on the left, properties on the right, result strip, comparison table.
 * Pure functions from state to markup; designer_view.js listens to the data-* attributes. */
(function () {
  "use strict";
  const EDL = (window.EDL = window.EDL || {}), { esc, tag } = EDL.fmt, { camera, plans, project, scenes } = EDL;
  const deg = (r) => Math.round((r * 1800) / Math.PI) / 10, r2 = (v) => Math.round(v * 100) / 100, pct = (v) => (v == null ? "—" : `${(100 * v).toFixed(1)}%`), yuan = (v) => `¥${Math.round(v).toLocaleString("en-US")}`;
  const num = (key, label, value, step, o) => `<label class="nf"><span>${label}</span><input type="number" data-k="${key}" value="${value}" step="${step}"${o && o.min != null ? ` min="${o.min}"` : ""}${o && o.max != null ? ` max="${o.max}"` : ""}${o && o.off ? " disabled" : ""} /></label>`;
  const sel = (key, label, value, items) => `<label class="nf wide"><span>${label}</span><select data-k="${key}">${items.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(value) ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`;
  const txt = (key, label, value) => `<label class="nf wide"><span>${label}</span><input type="text" data-k="${key}" value="${esc(value)}" maxlength="40" /></label>`;
  const act = (name, label, o) => `<button type="button" class="btn${o && o.main ? " primary" : ""}" data-act="${name}"${o && o.arg != null ? ` data-arg="${esc(o.arg)}"` : ""}${o && o.off ? " disabled" : ""}${o && o.title ? ` title="${esc(o.title)}"` : ""}>${label}</button>`;
  const block = (title, body, note) => `<section class="pb"><h3>${title}${note ? `<span class="dim">${note}</span>` : ""}</h3>${body}</section>`;

  /* ---------------- left ---------------- */
  function tree({ P, sel: s, motion, open }) {
    const L = P.layout, cams = project.plan(P).cams, on = (k, id) => (s && s.kind === k && String(s.id) === String(id) ? ' aria-current="true"' : ""), bad = new Set(motion.warnings.map((w) => w.step));
    const sec = (id, title, n, body, add) => `<details class="sec" data-sec="${id}"${open[id] === false ? "" : " open"}><summary>${title}<i>${n}</i></summary>${add || ""}${body}</details>`;
    const row = (k, id, name, extra, lead) => `<button type="button" class="it" data-sel="${k}:${esc(id)}"${on(k, id)}>${lead || ""}<span class="nm">${esc(name)}</span>${extra ? `<span class="ex">${extra}</span>` : ""}</button>`;
    const types = Object.entries(EDL.captureConfig.camera_types).map(([k, t]) => [k, t.label]);
    return sec("cams", "相机", cams.length,
      cams.map((c) => `<div class="cr"><input type="checkbox" data-on="${esc(c.id)}"${c.on ? " checked" : ""} aria-label="启用 ${esc(c.id)}" title="启用或停用" />${row("camera", c.id, c.id, esc(EDL.captureConfig.camera_types[c.type].label), `<b class="sw" style="background:${c.on ? c.color : "var(--line)"}"></b>`)}</div>`).join("") || `<p class="hint">这个方案还没有相机。</p>`,
      `<div class="addrow"><select id="cadAddCam" aria-label="添加相机"><option value="">添加相机…</option>${types.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select>${act("suggest", "推荐机位", { title: "沿墙逐个试候选位置，找出加哪一台固定机位提升最大" })}</div>`)
      + sec("people", "人员", 1, row("person", "person", L.person.label, `${L.person.stature.toFixed(2)} m`))
      + sec("task", `任务：${esc(L.task.name)}`, L.task.steps.length, `<ol class="steps">${motion.phases.map((p, i) => `<li>${row("step", i, p.label, bad.has(i) ? '<em class="bad">有问题</em>' : `${p.t0.toFixed(0)}s`, `<b class="idx">${i + 1}</b>`)}</li>`).join("")}</ol>`, `<div class="addrow">${act("add-step", "添加步骤")}${act("clear-task", "清空，重新编排")}</div>`)
      + sec("objects", "操作物体", L.objects.length + L.carts.length, L.carts.map((c) => row("cart", c.id, c.label, "推车")).join("") + L.objects.map((o) => row("object", o.id, o.label, `${o.size.map((v) => Math.round(v * 100)).join("×")} cm`)).join(""))
      + sec("groups", "场景对象", L.groups.length, L.groups.map((g) => row("group", g.id, g.label, g.movable === false ? "固定" : "")).join(""))
      + sec("assets", "物体资产", scenes.ADDABLE.length, `<p class="hint">点一下放进场景，再拖到位置。</p><div class="chips">${scenes.ADDABLE.map(([k, l]) => `<button type="button" class="btn" data-act="add-group" data-arg="${k}">${l}</button>`).join("")}</div>`);
  }

  /* ---------------- right ---------------- */
  const matrix = (M, d) => `<table class="mx">${M.map((r) => `<tr>${r.map((v) => `<td>${v.toFixed(d)}</td>`).join("")}</tr>`).join("")}</table>`;
  function cameraForm(c, W) {
    const world = c.mount === "world", res = [[3840, 2160], [2560, 1440], [1920, 1080], [1600, 1200], [1280, 960], [1280, 800], [1280, 720], [640, 480]], has = res.some((r) => r[0] === c.resolution[0] && r[1] === c.resolution[1]);
    return `<div class="ph"><b class="sw" style="background:${c.color}"></b><h2>${esc(c.id)}</h2><span class="dim">${esc(EDL.captureConfig.camera_types[c.type].label)}，${EDL.report.MOUNT[c.mount]}</span></div>`
      + block("基本", `<div class="g2">${txt("id", "Camera ID", c.id)}${sel("on", "状态", c.on, [[true, "启用"], [false, "停用"]])}</div><div class="row">${act("look", "看它的画面")}${world ? act("aim", "对准任务") : ""}${act("copy-cam", "复制")}${act("del-cam", "删除")}</div>`)
      + block("位置（米）", `<div class="g3">${num("p.0", "X", r2(c.p[0]), world ? 0.05 : 0.005)}${num("p.1", "Y", r2(c.p[1]), world ? 0.05 : 0.005)}${num("p.2", world ? "Z 高度" : "Z", r2(c.p[2]), world ? 0.05 : 0.005)}</div>`, world ? "场地坐标" : `相对${EDL.report.MOUNT[c.mount]}`)
      + block("旋转（度）", `<div class="g3">${num("r.0", "X 横滚", r2(c.r[0]), 1)}${num("r.1", "Y 俯仰", r2(c.r[1]), 1)}${num("r.2", "Z 水平", r2(c.r[2]), 1)}</div>`, "俯仰向下为正")
      + block("镜头", `<div class="g3">${num("hfov", "水平 FOV °", r2(c.hfov), 1, { min: 5, max: 160 })}${num("vfov", "垂直 FOV °", r2(camera.vfov(c)), 1)}${num("mm", "焦距 mm", r2(camera.focalMm(c)), 0.1)}${num("sensor_mm", "传感器宽 mm", c.sensor_mm, 0.1)}${num("near", "近裁剪 m", c.near, 0.01)}${num("far", "远裁剪 m", c.far, 0.5)}</div>`, "针孔模型")
      + block("成像与同步", `<div class="g3">${sel("resolution", "分辨率", c.resolution.join("×"), [...(has ? [] : [[c.resolution.join("×"), c.resolution.join("×")]]), ...res.map((r) => [r.join("×"), r.join("×")])])}${num("fps", "FPS", c.fps, 1, { min: 1, max: 240 })}${num("offset_ms", "时间偏移 ms", c.offset_ms, 5)}${num("unit_price", "单价 元", c.unit_price, 100, { min: 0 })}</div><p class="hint" id="cadSync"></p>`)
      + `<div id="cadCamResult"></div><details class="pb fold2" id="cadMats"${W.mats ? " open" : ""}><summary>内参和外参</summary><div id="cadMatBody"></div></details>`;
  }
  const mats = (c, P) => { const e = camera.extrinsics(P); return `<p class="hint">内参 K（像素）</p>${matrix(camera.K(c), 1)}<p class="hint">外参 T_world_camera（OpenCV：x 右、y 下、z 前）${c.mount === "world" ? "" : "，随人体运动，显示当前时刻"}</p>${matrix(e.T_world_camera, 3)}`; };
  /** What this one camera sees over the task. */
  function cameraResult(c, m, blockers, clash, check) {
    if (!m) return block("这台相机单独的结果", `<p class="hint">${c.on ? "计算中…" : "相机已停用，不参与分析。"}</p>`);
    const row = (l, v) => `<tr><th>${l}</th><td>${pct(v && v.vis)}</td><td>${pct(v && v.occ)}</td><td>${pct(v && v.out)}</td><td>${v && v.small > 0.0005 ? pct(v.small) : "—"}</td></tr>`;
    return block("这台相机单独的结果", `<table class="mini"><tr><th></th><th>可见</th><th>遮挡</th><th>出画</th><th title="看得见，但在画面里太小">像素不足</th></tr>${row("全身", m.body)}${row("左手", m.hand_l)}${row("右手", m.hand_r)}${row("物体", m.object)}${row("手物交互", m.contact.vis == null ? null : m.contact)}</table>
      <p class="hint">画面里的大小（中位数）：手 ${m.px.hand == null ? "—" : m.px.hand.toFixed(0)} px，物体 ${m.px.object == null ? "—" : m.px.object.toFixed(0)} px，人高 ${m.px.body == null ? "—" : m.px.body.toFixed(0)} px</p>
      ${blockers.length ? `<p class="hint">主要遮挡：${blockers.map((b) => `${esc(b.label)} ${b.s.toFixed(1)} 秒`).join("、")}</p>` : ""}
      ${clash.length ? `<p class="hint bad">镜头位置和物体重合：${clash.slice(0, 3).map((x) => `${esc(x.label)} ${x.s.toFixed(1)} 秒`).join("、")}。现场支架会撞上，需要换位置</p>` : ""}
      <div class="row">${act("pixel", "用像素复核", { title: "另走一条路：把画面渲染出来数人体像素，和射线结果对比" })}</div>${check ? `<p class="hint">${check}</p>` : ""}`, tag("Synthetic"));
  }
  function groupForm(g, warn) {
    const lock = g.movable === false;
    return `<div class="ph"><h2>${esc(g.label)}</h2><span class="dim">场景对象</span></div>` + block("名称", `<div class="g2">${txt("label", "名称", g.label)}</div>`)
      + block("位置", `<div class="g3">${num("p.0", "X 米", r2(g.p[0]), 0.05, { off: lock })}${num("p.1", "Y 米", r2(g.p[1]), 0.05, { off: lock })}${num("yaw", "朝向 °", deg(g.yaw), 5, { off: lock })}</div>${lock ? '<p class="hint">隔墙属于房屋结构，不能移动。</p>' : `<div class="row">${act("turn-group", "转 90°")}${act("del-group", "删除", { off: g.places && g.places.length > 0, title: g.places && g.places.length ? "任务会用到上面的位置，不能删除" : "" })}</div>`}`) + (warn || "");
  }
  function objectForm(o, L) {
    const names = project.places(L), taken = new Set(L.objects.filter((q) => q.id !== o.id).map((q) => q.place)), own = new Set((o.places || []).map((p) => p.id));
    return `<div class="ph"><h2>${esc(o.label)}</h2><span class="dim">操作物体</span></div>` + block("属性", `<div class="g2">${txt("label", "名称", o.label)}${sel("place", "开始时放在", o.place, names.filter(([id]) => id === o.place || (!taken.has(id) && !own.has(id))))}</div><p class="hint">尺寸 ${o.size.map((v) => (v * 100).toFixed(0)).join(" × ")} 厘米</p>`);
  }
  const cartForm = (c) => `<div class="ph"><h2>${esc(c.label)}</h2><span class="dim">推车</span></div>` + block("开始位置", `<div class="g3">${num("p.0", "X 米", r2(c.p[0]), 0.05)}${num("p.1", "Y 米", r2(c.p[1]), 0.05)}${num("yaw", "朝向 °", deg(c.yaw), 5)}</div><p class="hint">平台 ${c.length} × ${c.width} 米，扶手高 ${c.handle} 米</p>`);
  const personForm = (h, L) => `<div class="ph"><h2>${esc(h.label)}</h2><span class="dim">人员</span></div>` + block("身体", `<div class="g3">${num("stature", "身高 米", h.stature, 0.01, { min: 1.45, max: 2.0 })}${sel("outfit", "着装", L.outfit, [["warehouse", "反光背心"], ["retail", "门店制服"], ["home", "便装"]])}</div><p class="hint">体段比例按 Drillis 和 Contini（1966）的人体测量比例生成，不是扫描模型。动作由程序生成，不是动作捕捉。</p>`)
    + block("开始位置", `<div class="g3">${num("start.x", "X 米", r2(h.start.x), 0.05)}${num("start.y", "Y 米", r2(h.start.y), 0.05)}${num("start.yaw", "朝向 °", deg(h.start.yaw), 5)}</div>`);
  function stepForm(s, i, L, motion, drawing) {
    const k = project.STEPS[s.type], p = motion.phases[i], names = project.places(L), things = L.objects.map((o) => [o.id, o.label]), w = motion.warnings.filter((x) => x.step === i);
    const target = [...L.objects.map((o) => [`o:${o.id}`, o.label]), ...names.map(([id, l]) => [`p:${id}`, l])], f = [];
    if (k.object) f.push(sel("object", "物体", s.object, things)); if (k.to) f.push(sel("to", "放到", s.to, names)); if (k.target) f.push(sel("target", "对象", s.object ? `o:${s.object}` : `p:${s.at}`, target)); if (k.cart) f.push(sel("cart", "推车", s.cart, L.carts.map((c) => [c.id, c.label])));
    if (k.hand) f.push(sel("hand", "用哪只手", s.hand || "", s.type === "reach" ? [["r", "右手"], ["l", "左手"]] : [["", "双手"], ["r", "右手"], ["l", "左手"]])); if (k.posture) f.push(sel("posture", "姿势", s.posture || "", [["", "自动"], ["squat", "蹲下"], ["bend", "弯腰"]])); if (k.style) f.push(sel("style", "动作", s.style, Object.entries(project.STYLES)));
    if (k.duration) f.push(num("duration", "持续 秒", s.duration || 1, 0.5, { min: 0.5, max: 60 })); if (s.type === "turn") f.push(num("by", "转角 °", deg(s.by == null ? Math.PI : s.by), 15));
    return `<div class="ph"><b class="idx">${i + 1}</b><h2>${esc(p.label)}</h2><span class="dim">${p.t0.toFixed(1)}–${p.t1.toFixed(1)} 秒</span></div>${w.map((x) => `<p class="warnline">${esc(x.text)}</p>`).join("")}`
      + block("动作", `<div class="g2">${sel("type", "类型", s.type, Object.entries(project.STEPS).filter(([t]) => t !== "hold" && t !== "release" || L.carts.length).map(([t, q]) => [t, q.label]))}${txt("label", "名称", s.label || p.label)}${f.join("")}</div>`)
      + (k.path ? block("路径点", `<div class="pts">${(s.path || []).map((q, j) => `<div><b>${j + 1}</b><input type="number" step="0.1" data-k="path.${j}.0" value="${r2(q[0])}" aria-label="第 ${j + 1} 点 X" /><input type="number" step="0.1" data-k="path.${j}.1" value="${r2(q[1])}" aria-label="第 ${j + 1} 点 Y" /><button type="button" class="btn" data-act="del-point" data-arg="${j}" aria-label="删除第 ${j + 1} 点">×</button></div>`).join("") || '<p class="hint">还没有路径点。</p>'}</div><div class="row"><button type="button" class="btn" data-act="draw" aria-pressed="${drawing}">${drawing ? "画完了" : "在地面点路径"}</button></div><p class="hint">会自动绕开家具。后面是取放动作时，会自己走到合适的位置。</p>`) : "")
      + `<div class="row pad">${act("step-up", "上移", { off: i === 0 })}${act("step-down", "下移", { off: i === L.task.steps.length - 1 })}${act("add-step", "在后面加一步")}${act("del-step", "删除")}</div>`;
  }
  /** Shown when nothing is selected: limits, advice, definitions. */
  function planForm(P, plan, W) {
    const A = P.limits, lim = (k, l, unit) => num(`limits.${k}`, l, unit === "%" ? Math.round(A[k] * 1000) / 10 : A[k], unit === "%" ? 1 : 0.5, { min: 0 }), adv = W.advice;
    return `<div class="ph"><h2>${esc(plan.name)}</h2><span class="dim">当前方案</span></div>`
      + block("验收要求", `<div class="g3">${lim("body_min", "全身 ≥ %", "%")}${lim("hands_min", "双手 ≥ %", "%")}${lim("interaction_min", "手物交互 ≥ %", "%")}${lim("multi_view_min", "多机位 ≥ %", "%")}${lim("out_of_frame_s_max", "出画 ≤ 秒", "s")}</div>`, "可以改成客户的标准")
      + block("调整建议", `<div class="row">${act("advise", adv ? "重新计算" : "算一算怎么改", { title: "逐台试升降、转动和视场角，把改动后的方案重新分析一遍" })}</div>${!adv ? "" : adv.length ? `<ul class="adv">${adv.map((x, i) => `<li><span>${esc(x.text)}</span><span class="dim">全身 ${pct(x.before.body.vis)} → ${pct(x.after.body.vis)}，交互 ${pct(x.before.contact.vis)} → ${pct(x.after.contact.vis)}，多机位 ${pct(x.before.multi_view)} → ${pct(x.after.multi_view)}</span>${act("apply", "应用", { arg: i })}</li>`).join("")}</ul>` : '<p class="hint">每台都试过小幅升降、转动和改视场角，没有明显更好的位置。</p>'}`)
      + block("指标怎么算", `<dl class="defs">${EDL.captureConfig.metrics.map((d) => `<dt>${esc(d.label_zh)} ${tag(d.origin)}</dt><dd>${esc(d.formula_zh)}<br><span class="dim">用途：${esc(d.business_zh)}</span></dd>`).join("")}</dl>`)
      + `<div class="row pad">${act("reset-scene", W.sure ? "再点一次，恢复默认" : "恢复这个场景的默认设置")}</div>`;
  }

  /* ---------------- strip and comparison ---------------- */
  function strip(m, accept, plan) {
    const cell = (l, v, need, ok) => `<div class="${ok == null ? "" : ok ? "ok" : "no"}"><span>${l}</span><b>${v}</b><i>${need}</i></div>`;
    if (!m) return `<div><span>分析结果</span><b>…</b><i>计算中</i></div>`;
    return accept.items.map((a) => cell(a.label, a.id === "out" ? `${a.value.toFixed(1)} s` : pct(a.value), a.value == null ? "任务里没有接触" : a.id === "out" ? `要求 ≤ ${a.limit} s` : `要求 ≥ ${pct(a.limit)}`, a.value == null ? null : a.ok)).join("")
      + cell("人体遮挡时间", `${m.occluded_s.toFixed(1)} s`, "≥30% 被挡") + cell("有效交互", `${m.touch_ok_s.toFixed(1)} s`, `共 ${m.touch_s.toFixed(1)} s`) + cell("设备成本", yuan(plans.cost(plan.cams)), `${plans.active(plan.cams).length} 台，假设单价`);
  }
  function compare({ P, rows, cheapest, best, busy }) {
    if (!rows) return `<p class="pad">正在用同一条任务轨迹分析每个方案… ${busy || ""}</p>`;
    const L = P.limits, bar = (v, need, ok) => `<td class="b ${ok ? "ok" : "no"}"><i style="width:${Math.round(100 * Math.min(1, v || 0))}%"></i><u style="left:${100 * need}%"></u><span>${ok ? "✓" : "✕"} ${pct(v)}</span></td>`;
    return `<div class="scroll"><table class="grid cmp"><thead><tr><th>方案</th><th class="num">相机</th><th>全身可见 ≥${pct(L.body_min)}</th><th>双手可见 ≥${pct(L.hands_min)}</th><th>手物交互 ≥${pct(L.interaction_min)}</th><th>多机位 ≥${pct(L.multi_view_min)}</th><th class="num">物体可见</th><th class="num">遮挡</th><th class="num">出画 ≤${L.out_of_frame_s_max} s</th><th class="num">有效交互</th><th class="num">成本</th><th>结论</th><th></th></tr></thead><tbody>${rows.map((r) => {
      const m = r.metrics, ok = Object.fromEntries(r.accept.items.map((x) => [x.id, x.ok]));
      return `<tr class="${cheapest && cheapest.id === r.id ? "best" : ""}"><td class="who">${esc(r.name)}${P.active === r.id ? ' <span class="dim">（当前）</span>' : ""}</td><td class="num">${r.cameras}</td>${bar(m.body.vis, L.body_min, ok.body)}${bar(m.hands, L.hands_min, ok.hands)}${bar(m.contact.vis, L.interaction_min, ok.contact)}${bar(m.multi_view, L.multi_view_min, ok.multi_view)}<td class="num">${pct(m.object.vis)}</td><td class="num">${m.occluded_s.toFixed(1)} s</td><td class="num ${ok.out ? "" : "no"}">${m.out_s.toFixed(1)} s</td><td class="num">${m.touch_ok_s.toFixed(1)} / ${m.touch_s.toFixed(1)} s</td><td class="num">${yuan(r.cost)}</td><td>${r.ok ? '<span class="pill ok">达标</span>' : `<span class="pill bad">差 ${r.accept.items.filter((x) => !x.ok).length} 项</span>`}</td><td class="acts">${act("use-plan", "打开", { arg: r.id, off: P.active === r.id })}${P.plans.find((p) => p.id === r.id).builtin ? "" : act("del-plan", "删除", { arg: r.id })}</td></tr>`;
    }).join("")}</tbody></table></div>
      <div class="pad verdict">${cheapest ? `<p><b>${esc(cheapest.name)}</b> 达标，而且是达标方案里设备成本最低的：${cheapest.cameras} 台，${yuan(cheapest.cost)}。</p>` : "<p>现有方案都没有全部达标。可以关掉这个窗口，用左侧的“推荐机位”加一台，或者调整验收要求。</p>"}
      ${best ? `<p>把所有方案里的相机打散重新组合，一共试了 ${best.tried} 种：${best.ok ? `达标且最便宜的是 <b>${best.cams.map((c) => esc(c.id)).join(" + ")}</b>，${yuan(best.cost)}。 ${act("save-best", "存成新方案")}` : "没有一种全部达标。"}</p>` : ""}
      <p class="dim">可见性是仿真结果 ${tag("Synthetic")}，成本按假设单价合计 ${tag("Estimated")}，单价在每台相机的参数里改。</p></div>`;
  }
  EDL.designerPanels = { tree, cameraForm, cameraResult, mats, groupForm, objectForm, cartForm, personForm, stepForm, planForm, strip, compare, pct, yuan };
})();
