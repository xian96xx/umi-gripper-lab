/* Everything the Capture Designer hands over: camera and task files, per-frame table, comparison report, site notes.
 * Pure text and data. Numbers come from the visibility analysis; prices are assumptions. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports;
  const api = node ? factory(require("./camera_model.js"), require("./visibility.js"), require("./suggest.js"), require("./plans.js"), require("../core/format.js")) : factory(root.EDL.camera, root.EDL.visibility, root.EDL.suggest, root.EDL.plans, root.EDL.fmt);
  if (node) module.exports = api;
  else (root.EDL = root.EDL || {}).report = api;
})(typeof self !== "undefined" ? self : this, function (camera, vis, suggest, plans, fmt) {
  "use strict";
  const { esc } = fmt, r3 = (v) => Math.round(v * 1000) / 1000, r6 = (v) => Math.round(v * 1e6) / 1e6, pct = (v) => (v == null ? "不适用" : `${(100 * v).toFixed(1)}%`), sec = (v) => `${v.toFixed(1)} 秒`, yuan = (v) => `¥${Math.round(v).toLocaleString("en-US")}`;
  const MOUNT = { world: "固定在场地里", head: "头部", hand_l: "左手腕", hand_r: "右手腕", umi_l: "左手夹爪", umi_r: "右手夹爪" };
  const FRAME = { world: "x 和 y 在地面上，z 向上，单位米，原点在场地左下角", camera: "OpenCV：x 向右，y 向下，z 向前", rotation: "欧拉角，单位度，依次绕 X（横滚）、Y（俯仰，向下为正）、Z（水平）旋转；全为 0 时看向 +x" };

  function cameraConfig(P, plan) {
    return {
      schema: "capture_cameras/1", origin: "Synthetic", project: P.name, scene: P.layout.name, plan: plan.name, frames: FRAME, lens_model: "针孔模型，没有畸变",
      cameras: plan.cams.map((c) => ({
        camera_id: c.id, type: c.type, mount: c.mount, enabled: c.on, position_m: c.p.map(r3), rotation_deg: c.r.map(r3), hfov_deg: r3(c.hfov), vfov_deg: r3(camera.vfov(c)), focal_mm: r3(camera.focalMm(c)), sensor_width_mm: c.sensor_mm,
        resolution: c.resolution, fps: c.fps, near_m: c.near, far_m: c.far, time_offset_ms: c.offset_ms, intrinsics: camera.K(c).map((row) => row.map(r3)), unit_price_cny: { value: c.unit_price, origin: "Estimated" },
      })),
    };
  }
  /** 4x4 per camera. Cameras worn by the person also get their path through the task. */
  function extrinsics(P, plan, F) {
    return {
      schema: "capture_extrinsics/1", origin: "Synthetic", project: P.name, plan: plan.name, frames: FRAME, sampling_hz: F.hz,
      cameras: plan.cams.map((c) => {
        const own = camera.extrinsics(camera.pose(c)).T_world_camera.map((row) => row.map(r6));
        if (c.mount === "world") return { camera_id: c.id, mount: "world", T_world_camera: own };
        return { camera_id: c.id, mount: c.mount, T_mount_camera: own, trajectory: Array.from({ length: F.n }, (_, f) => ({ t: r3(F.t[f]), T_world_camera: camera.extrinsics(vis.framePose(c, F, f)).T_world_camera.map((row) => row.map(r6)) })) };
      }),
    };
  }
  function taskConfig(P, motion) {
    const L = P.layout;
    return {
      schema: "capture_task/1", origin: "Synthetic", project: P.name, scene: L.name, task: L.task.name, duration_s: r3(motion.duration), person: L.person, steps: L.task.steps,
      phases: motion.phases.map((p) => ({ step: p.i + 1, action: p.type, label: p.label, start_s: r3(p.t0), action_start_s: r3(p.a0), end_s: r3(p.t1) })), contacts: motion.contacts.map((c) => ({ hand: c.side, object: c.id, start_s: r3(c.t0), end_s: r3(c.t1) })),
      route: motion.route.map(([x, y, t]) => ({ t: r3(t), x: r3(x), y: r3(y) })), objects: L.objects.map((o) => ({ id: o.id, label: o.label, size_m: o.size, start_place: o.place })), furniture: L.groups.map((g) => ({ id: g.id, label: g.label, position_m: g.p, yaw_deg: r3((g.yaw * 180) / Math.PI) })),
      motion_note: "程序生成的运动学动作，不是动作捕捉，也没有受力计算",
    };
  }

  const PARTS = [["body", null], ["left_hand", vis.HAND_L], ["right_hand", vis.HAND_R], ["object", vis.OBJECT], ["interaction", vis.CONTACT]], KEYS = ["body", "hand_l", "hand_r", "object", "contact"];
  const COLUMNS = ["time_s", "phase", "camera_id", ...PARTS.flatMap(([n]) => [`${n}_visible`, `${n}_occluded`, `${n}_out_of_frame`]), "left_hand_px", "right_hand_px", "object_px", "body_px", "body_blocked_by", "lens_inside", "origin"];
  /** One row per frame and camera, plus one row per frame for all cameras together. */
  function frameRows(cams, results, joint, F, motion, S) {
    const rows = [COLUMNS], T = vis.T, n4 = (v) => (v !== v || v == null ? "" : Math.round(v * 1e4) / 1e4), who = (i) => vis.nameOf(i, F, S);
    for (let f = 0; f < F.n; f++) {
      const t = r3(F.t[f]), phase = motion.phases[motion.phaseAt(t)].label, touch = F.hold[2 * f] !== -1 || F.hold[2 * f + 1] !== -1, given = (k) => (k === vis.OBJECT ? F.focus[f] >= 0 : k === vis.CONTACT ? touch : true);
      cams.forEach((c, i) => {
        const r = results[i], cell = (k) => { if (k == null) { const v = [0, 0, 0]; for (let g = 0; g < vis.SEG; g++) { const q = (f * T + g) * 4; v[0] += F.share[g] * r.share[q]; v[1] += F.share[g] * (r.share[q + 1] + r.share[q + 2]); v[2] += F.share[g] * r.share[q + 3]; } return v.map(n4); } if (!given(k)) return ["", "", ""]; const q = (f * T + k) * 4; return [n4(r.share[q]), n4(r.share[q + 1] + r.share[q + 2]), n4(r.share[q + 3])]; };
        rows.push([t, phase, c.id, ...PARTS.flatMap(([, k]) => cell(k)), ...[0, 1, 2, 3].map((k) => Math.round(r.px[4 * f + k])), who(r.blame[f * T]), who(r.clash[f]), "Synthetic"]);
      });
      rows.push([t, phase, "ALL", ...KEYS.flatMap((k) => { const s = joint.series[k]; return [n4(s.vis[f]), n4(s.occ[f]), n4(s.out[f])]; }), "", "", "", "", "", "", "Synthetic"]);
    }
    return rows;
  }

  /* ---------------- site notes ---------------- */
  const dirName = (deg) => ["+x", "+x +y", "+y", "−x +y", "−x", "−x −y", "−y", "+x −y"][Math.round((((deg % 360) + 360) % 360) / 45) % 8];
  /** What the middle of the picture points at. */
  function facing(c, world, S) { const P = camera.pose(c), d = P.f.map((v) => v * c.far), i = vis.castStatic(S, ...P.o, ...d, 1), floor = d[2] < 0 ? -P.o[2] / d[2] : 2; let t = 1; if (i >= 0) for (let k = 0; k < S.count; k++) if (S.prim[10 * k + 9] === i) t = Math.min(t, vis.hitPrim(S.prim, 10 * k, ...P.o, ...d)); return floor < t ? `地面（${(P.o[0] + d[0] * floor).toFixed(1)}, ${(P.o[1] + d[1] * floor).toFixed(1)}）` : i >= 0 ? S.owners[i].label : "空处"; }
  /** Mounting line for one camera. */
  function mounting(c, world, S) {
    const spec = `水平视场角 ${c.hfov.toFixed(0)}°（垂直 ${camera.vfov(c).toFixed(0)}°，焦距 ${camera.focalMm(c).toFixed(1)} mm），${c.resolution.join("×")}，${c.fps} fps`;
    if (c.mount !== "world") return { id: c.id, where: `戴在${MOUNT[c.mount]}，相对安装点前 ${(c.p[0] * 100).toFixed(1)}、左 ${(c.p[1] * 100).toFixed(1)}、上 ${(c.p[2] * 100).toFixed(1)} 厘米`, aim: `向下 ${c.r[1].toFixed(0)}°`, spec };
    const [x0, y0, x1, y1] = world.size, side = [["西墙", c.p[0] - x0], ["东墙", x1 - c.p[0]]].sort((a, b) => a[1] - b[1])[0], end = [["南墙", c.p[1] - y0], ["北墙", y1 - c.p[1]]].sort((a, b) => a[1] - b[1])[0];
    return { id: c.id, where: `离${side[0]} ${side[1].toFixed(2)} 米，离${end[0]} ${end[1].toFixed(2)} 米，镜头高 ${c.p[2].toFixed(2)} 米`, aim: `水平 ${c.r[2].toFixed(0)}°（朝 ${dirName(c.r[2])}），向下 ${c.r[1].toFixed(0)}°，画面中心对着${facing(c, world, S)}`, spec };
  }
  /** How much a badly mounted camera costs: worst result over 5 degrees and 10 cm in each direction. Generator. */
  function* tolerance(cams, results, F, S, gates) {
    const base = vis.combine(results, F, gates, S), out = [];
    for (let i = 0; i < cams.length; i++) {
      const c = cams[i]; if (c.mount !== "world") continue;
      let turn = 0, shift = 0; const loss = (change) => { const r = vis.finish(vis.analyse({ ...c, ...change }, F, S)), m = vis.combine(results.map((q, j) => (j === i ? r : q)), F, gates, S); return Math.max(base.body.vis - m.body.vis, base.contact.vis == null ? 0 : base.contact.vis - m.contact.vis); };
      for (const d of [-5, 5]) { turn = Math.max(turn, loss({ r: [c.r[0], c.r[1], c.r[2] + d] })); yield 0; turn = Math.max(turn, loss({ r: [c.r[0], c.r[1] + d, c.r[2]] })); yield 0; }
      for (const d of [-0.1, 0.1]) { shift = Math.max(shift, loss({ p: [c.p[0], c.p[1], c.p[2] + d] })); yield 0; }
      out.push({ id: c.id, turn, shift });
    }
    return out;
  }
  /** Everything the installer needs, each number computed for this very plan. */
  function siteNotes({ P, plan, world, S, F, results, joint, accept, motion, improve, tolerances, best }) {
    const on = plans.active(plan.cams), L = [], phase = (t) => motion.phases[motion.phaseAt(t)].label, thing = (e) => { const i = F.focus[Math.round(((e.t0 + e.t1) / 2) * F.hz)]; return i >= 0 ? `（${F.things[i].label}）` : ""; }, K = { body: () => "人体", hand_l: () => "左手", hand_r: () => "右手", object: (e) => `目标物体${thing(e)}` };
    L.push(`# 采集现场部署建议`, "", `项目：${P.name}  `, `方案：${plan.name}，${on.length} 台相机，设备单价合计 ${yuan(plans.cost(plan.cams))}（Estimated，单价是假设值）  `, `依据：${F.n} 帧、每秒 ${F.hz} 帧的射线可见性分析（Synthetic，来自仿真，不是现场实测）`, "");
    L.push("## 1. 安装位置", "", "坐标原点在场地左下角，x 向右，y 向上（俯视图方向），z 是离地高度。", "", "| 相机 | 位置 | 朝向 | 镜头 |", "|---|---|---|---|");
    for (const c of on) { const m = mounting(c, world, S); L.push(`| ${m.id} | ${m.where} | ${m.aim} | ${m.spec} |`); }
    L.push("", "## 2. 安装误差有多大影响", "");
    if (tolerances.length) for (const t of tolerances) L.push(`- ${t.id}：装偏 5° 时，全身或手物交互可见率最多降低 ${(100 * t.turn).toFixed(1)} 个百分点；高度差 10 厘米时最多降低 ${(100 * t.shift).toFixed(1)} 个百分点。`); else L.push("- 这个方案没有固定机位。");
    L.push("", "## 3. 哪些时段要当心", "");
    const ev = joint.events.filter((e) => e.t1 - e.t0 >= 1).sort((a, b) => b.t1 - b.t0 - (a.t1 - a.t0)).slice(0, 8);
    if (ev.length) for (const e of ev) L.push(`- ${e.t0.toFixed(1)}–${e.t1.toFixed(1)} 秒（${phase((e.t0 + e.t1) / 2)}）：${K[e.target](e)}${e.kind === "out" ? "在每台相机里都出画" : `没有一台相机能看全，挡住它的主要是${e.by || "其他物体"}`}，最多 ${(100 * e.peak).toFixed(0)}% ${e.kind === "out" ? "在画面外" : "被挡"}。`); else L.push("- 没有超过 1 秒的整体遮挡或出画。");
    on.forEach((c, i) => { const hit = vis.clashes(results[i], F, S), s = hit.reduce((a, x) => a + x.s, 0); if (s > 0) L.push(`- ${c.id}：镜头位置和${hit.slice(0, 3).map((x) => x.label).join("、")} 重合 ${sec(s)}，现场支架会撞上。换安装位置，或者换更薄的支架。`); });
    L.push("", "## 4. 建议的调整", "", "下面每一条都把改动后的方案重新算过一遍（每秒 1 帧粗算，和第 5 节的数字会差零点几个百分点）。", "");
    if (improve.length) for (const x of improve) L.push(`- ${x.text}：全身可见率 ${pct(x.before.body.vis)} → ${pct(x.after.body.vis)}，手物交互 ${pct(x.before.contact.vis)} → ${pct(x.after.contact.vis)}，多机位覆盖 ${pct(x.before.multi_view)} → ${pct(x.after.multi_view)}。`); else L.push("- 试过升降 0.4 米、转动 10 度、改视场角，没有找到明显更好的位置。");
    if (best) L.push(best.ok ? `- 在这 ${on.length} 台相机的 ${best.tried} 种组合里，达标且最便宜的是 ${best.cams.map((c) => c.id).join(" + ")}，合计 ${yuan(best.cost)}。` : `- 这 ${on.length} 台相机无论怎么组合都没有全部达标，需要加机位或改位置。`);
    L.push("", "## 5. 验收结论", "", "| 指标 | 结果 | 要求 | 是否达标 |", "|---|---|---|---|");
    for (const a of accept.items) L.push(`| ${a.label} | ${a.id === "out" ? sec(a.value) : pct(a.value)} | ${a.id === "out" ? `不超过 ${sec(a.limit)}` : `不低于 ${pct(a.limit)}`} | ${a.ok ? "达标" : "未达标"} |`);
    L.push("", "## 6. 到现场还要确认", "", "- 用卷尺或激光测距仪量一遍相机位置和家具尺寸（Measured）；和图纸不一致时，把实际尺寸填回工具再算一次。", "- 每台相机拍一张空场画面，对照工具里的相机预览，检查朝向和视场角。", "- 正式采集前录一段完整任务，核对上面列出的遮挡时段。", "- 分析用的是没有畸变的针孔模型，也没有考虑反光、过曝、运动模糊和人员之间的互相遮挡。", "");
    return L.join("\n");
  }

  /* ---------------- comparison report ---------------- */
  function compareHtml({ P, rows, best, cheapest, layout, notes, meta, gates }) {
    const L = P.limits, tick = (v, ok) => `<td class="n ${ok ? "ok" : "no"}">${v}</td>`, plain = (v) => `<td class="n">${v}</td>`;
    const body = rows.map((r) => { const m = r.metrics, g = Object.fromEntries(r.accept.items.map((x) => [x.id, x.ok])); return `<tr${cheapest && cheapest.id === r.id ? ' class="best"' : ""}><th>${esc(r.name)}</th>${plain(r.cameras)}${tick(pct(m.body.vis), g.body)}${tick(pct(m.hands), g.hands)}${tick(pct(m.contact.vis), g.contact)}${plain(pct(m.object.vis))}${tick(pct(m.multi_view), g.multi_view)}${plain(sec(m.occluded_s))}${tick(sec(m.out_s), g.out)}${plain(`${m.touch_ok_s.toFixed(1)} / ${sec(m.touch_s)}`)}${plain(m.px.hand == null ? "不适用" : `${m.px.hand.toFixed(0)} px`)}${plain(yuan(r.cost))}<td>${r.ok ? "达标" : `未达标：${r.accept.items.filter((x) => !x.ok).map((x) => x.label).join("、")}`}</td></tr>`; }).join("");
    const md = (t) => { let table = false; return t.split("\n").map((s) => { s = s.trim(); const cells = s.startsWith("|") ? s.slice(1, -1).split("|").map((x) => x.trim()) : null; if (cells && cells.every((x) => /^-+$/.test(x))) return ""; const row = cells ? `${table ? "" : "<table>"}<tr>${cells.map((x) => `<${table ? "td" : "th"}>${esc(x)}</${table ? "td" : "th"}>`).join("")}</tr>` : `${table ? "</table>" : ""}${s.startsWith("## ") ? `<h3>${esc(s.slice(3))}</h3>` : s.startsWith("# ") ? "" : s.startsWith("- ") ? `<p>· ${esc(s.slice(2))}</p>` : s ? `<p>${esc(s)}</p>` : ""}`; table = !!cells; return row; }).join("\n") + (table ? "</table>" : ""); };
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(P.name)} 采集方案对比报告</title><style>
body{font:14px/1.65 "Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#15181c;max-width:1120px;margin:28px auto;padding:0 20px}h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:26px 0 8px;border-bottom:1px solid #cfd4da;padding-bottom:4px}h3{font-size:14px;margin:16px 0 4px}p{margin:4px 0}
table{border-collapse:collapse;width:100%;font-size:12.5px;margin:6px 0}th,td{border:1px solid #cfd4da;padding:5px 8px;text-align:left;vertical-align:top}thead th{background:#f4f5f7}td.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}td.ok{color:#17703a}td.no{color:#b3261e}tr.best th,tr.best td{background:#e1f2e7}img{max-width:100%;border:1px solid #cfd4da}.dim{color:#525b66}.wide{overflow-x:auto}@media print{body{margin:0;max-width:none}h2{break-after:avoid}}
</style></head><body><h1>采集方案对比报告</h1><p class="dim">${esc(P.name)}　场景：${esc(P.layout.name)}　任务时长 ${sec(meta.duration)}　生成时间 ${esc(meta.time)}</p>
<h2>结论</h2><p>${cheapest ? `在已保存的方案里，<b>${esc(cheapest.name)}</b> 是达标方案中设备成本最低的：${cheapest.cameras} 台相机，${yuan(cheapest.cost)}。` : "已保存的方案都没有全部达标，需要加机位、换位置，或者和客户重新确认验收要求。"}</p>${best ? `<p>${best.ok ? `把这些方案里的相机重新组合，${best.tried} 种组合中达标且最便宜的是 ${esc(best.cams.map((c) => c.id).join(" + "))}，${yuan(best.cost)}。` : `把这些方案里的相机重新组合，${best.tried} 种组合也都没有全部达标。`}</p>` : ""}
<p class="dim">可见性结果由三维仿真计算（Synthetic），不是现场实测。设备单价是假设值（Estimated），可以在工具里修改。</p>
<h2>对比</h2><div class="wide"><table><thead><tr><th>方案</th><th>相机</th><th>全身可见率<br>≥ ${pct(L.body_min)}</th><th>双手有效可见率<br>≥ ${pct(L.hands_min)}</th><th>手物交互可见率<br>≥ ${pct(L.interaction_min)}</th><th>目标物体可见率</th><th>多机位覆盖率<br>≥ ${pct(L.multi_view_min)}</th><th>遮挡时间</th><th>出画时间<br>≤ ${sec(L.out_of_frame_s_max)}</th><th>有效交互时长</th><th>手部像素（中位数）</th><th>设备成本</th><th>结论</th></tr></thead><tbody>${body}</tbody></table></div>
<h2>机位布局</h2><p>${esc(meta.plan)}</p>${layout ? `<img alt="俯视机位布局图" src="${layout}">` : ""}
<h2>指标怎么算、有什么用</h2><table><thead><tr><th>指标</th><th>计算方法</th><th>业务含义</th></tr></thead><tbody>${gates.metrics.map((d) => `<tr><th>${esc(d.label_zh)} ${d.origin}</th><td>${esc(d.formula_zh)}</td><td>${esc(d.business_zh)}</td></tr>`).join("")}</tbody></table>
<p class="dim">采样 ${meta.hz} 次/秒，共 ${meta.frames} 帧。有效像素下限：手 ${gates.effective.hand_px_min}、物体 ${gates.effective.object_px_min}、人体高 ${gates.effective.body_px_min} 像素。</p>
<h2>部署建议（${esc(meta.plan)}）</h2>${md(notes.split("\n").slice(6).join("\n"))}</body></html>`;
  }
  return { cameraConfig, extrinsics, taskConfig, frameRows, COLUMNS, mounting, facing, tolerance, siteNotes, compareHtml, MOUNT, pct, sec, yuan };
});
