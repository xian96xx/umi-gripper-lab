/* Capture Designer: one project (work area, task, camera plans), a 3D workbench around it and live analysis.
 * Geometry and numbers live in js/camera and js/task; this file connects them to the page. */
(function () {
  "use strict";
  const EDL = (window.EDL = window.EDL || {}), STORE = "umi_lab_capture_v1", FRAME = 1 / 30, D = Math.PI / 180;

  EDL.createDesignerView = function ({ gl, a3d, human, config, navigate }) {
    EDL.captureConfig = config;
    const { ui: { $, segmented, options }, fmt: { esc, download, csv, stamp }, camera, visibility: vis, project: PR, plans, report, suggest, designerPanels: H, scenes } = EDL;
    const root = $("view-designer"), canvas = $("cadCanvas"), ctx = canvas.getContext("2d"), stage = EDL.createDesignerScene(human, a3d, gl.partGeos), over = EDL.createDesignerOverlay(stage), A = EDL.analyser.create(human, config), view = new EDL.RoomView(), past = new PR.History();
    const S = { t: 0, playing: true, speed: 1, mode: "persp", tool: "move", show: { cones: true, path: true, heat: false, labels: true }, hz: config.sampling_hz, open: {}, draw: false, res: null, again: false, job: null, W: {}, mats: false, note: "" };
    let line = null, P = null, sel = null, poses = new Map(), cells = [], pose = null, editing = "", saveTimer = 0, sayTimer = 0;
    const plan = () => PR.plan(P), cams = () => plan().cams, L = () => P.layout, G = () => ({ ...config, acceptance: P.limits }), selCam = () => (sel && sel.kind === "camera" ? cams().find((c) => c.id === sel.id) : null);
    const find = (s) => (!s ? null : s.kind === "camera" ? cams().find((c) => c.id === s.id) : s.kind === "group" ? L().groups.find((g) => g.id === s.id) : s.kind === "cart" ? L().carts.find((c) => c.id === s.id) : s.kind === "object" ? L().objects.find((o) => o.id === s.id) : s.kind === "person" ? L().person : s.kind === "step" ? L().task.steps[Number(s.id)] : null);
    const held = () => { const u = plans.active(cams()).filter((c) => c.mount.startsWith("umi")); return ["l", "r"].filter((s) => u.some((c) => c.mount === `umi_${s}`)).join(""); };

    /* ---------------- loading and saving ---------------- */
    const stored = (id) => { try { return PR.parse(localStorage.getItem(`${STORE}:${id}`) || "null", config); } catch (_) { return null; } };
    function save() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { localStorage.setItem(`${STORE}:${P.scene}`, JSON.stringify(P)); } catch (_) { say("浏览器不允许保存，关掉页面后改动会丢失"); } }, 300); }
    function load(project, keep) {
      P = project; if (!keep) { past.clear(); sel = null; S.t = 0; }
      S.W = {}; S.job = null; S.draw = false;
      if (sel && !find(sel)) sel = null;
      $("cadName").value = P.name; $("cadScene").value = P.scene;
      world(!keep); listPlans(); refresh(); analyse();
    }
    /** Rebuild room and motion after the layout or the task changed. */
    function world(fresh) {
      A.load(L(), held()); stage.setWorld(A.world); if (fresh) { view.home(A.world.size); view.jump(); }
      S.t = Math.min(S.t, A.motion.duration); S.res = null; over.setHeat(null); path(); gl.shadows();
    }
    /** Remember the state for undo, change it, then update what depends on it. what: cams | layout | task | meta */
    function edit(what, change, key) {
      if (!key || key !== editing) past.push(P); editing = key || "";
      change(); S.W.advice = null; S.W.check = null; S.job = null; touched(what);
    }
    function touched(what) {
      if (what === "layout" || what === "task") world(); else if (what === "cams" && held() !== A.tools) world();
      listPlans(); save(); analyse();
    }
    function restore(next) { if (!next) return say("没有可以撤销或重做的改动"); const t = S.t, s = sel; load(next, true); S.t = Math.min(t, A.motion.duration); sel = s && find(s) ? s : null; refresh(); save(); }
    /** A short message over the 3D view, and the quiet line about the analysis in the bar. */
    function say(text, tone) { const b = $("cadSay"); b.textContent = text; b.className = `cad-say ${tone || ""}`; b.hidden = !text; clearTimeout(sayTimer); sayTimer = setTimeout(() => { b.hidden = true; }, 9000); }
    const status = (text) => { $("cadStatus").textContent = text; };

    /* ---------------- analysis ---------------- */
    function analyse(quick) {
      if (quick && A.busy) { S.again = true; return; }
      const list = plans.active(cams()).map(camera.clone), hz = quick ? config.live_sampling_hz : S.hz; S.again = false;
      A.request(list, hz, (ms) => {
        const F = A.bake(hz, 0), rs = list.map((c) => A.get(c, hz)), joint = vis.combine(rs, F, G(), A.occluders);
        S.res = { hz, F, cams: list, rs, joint, accept: vis.accept(joint, G()), quick: !!quick };
        const rays = rs.reduce((s, r) => s + r.rays, 0); status(quick ? `拖动中，每秒 ${hz} 帧粗算` : `${F.n} 帧，${(rays / 1e4).toFixed(1)} 万条射线${ms > 1 ? `，用时 ${(ms / 1000).toFixed(2)} 秒` : ""}`);
        shown(); if (S.again) analyse(true);
      }, true);
    }
    /** Put a finished analysis on the page. */
    function shown() {
      const r = S.res; $("cadStrip").innerHTML = H.strip(r && r.joint, r && r.accept, plan());
      const map = r && A.ground(r.cams); S.map = map; over.setHeat(S.show.heat ? map : null); legend(); path(); timeline(); camResult();
    }
    function path() { const F = A.bake(config.sampling_hz, 0), n = F.n, pts = Array.from({ length: n }, (_, f) => [F.root[3 * f], F.root[3 * f + 1]]), r = S.res; let cls = null; if (r) { const c = vis.pathClasses(r.rs, r.cams, r.F, config); cls = pts.map((_, f) => c[Math.min(c.length - 1, Math.round((f * r.hz) / config.sampling_hz))]); } over.setPath(pts, cls); over.groups.path.visible = S.show.path; }
    function legend() {
      const m = S.map, box = $("cadLegend"); box.hidden = !(S.show.heat || S.show.path) || S.mode === "cam"; const area = (i) => (S.show.heat && m ? ` ${(m.count[i] * m.cell * m.cell).toFixed(0)} m²` : "");
      box.innerHTML = `<b style="background:#2a9a3a"></b>覆盖充分${area(2)}<b style="background:#e0a92b"></b>部分遮挡或单机位${area(1)}<b style="background:#d23b30"></b>严重遮挡或出画${area(0)}`; box.title = "只算固定机位。绿色：至少两台能看到站立人体的八成；黄色：最好的一台看到四成以上；红色：更少。";
    }
    const timeline = () => { line.set({ duration: A.motion.duration, phases: A.motion.phases, joint: S.res && S.res.joint, F: S.res && S.res.F, limit: P.limits.body_min, selected: sel && sel.kind === "step" ? Number(sel.id) : -1 }); };
    /** Work that takes seconds, in slices. */
    function job(label, gen, done) { S.job = { label, gen, done, id: Symbol(label) }; say(""); status(`${label}…`); }
    function work() {
      const j = S.job; if (!j) return; const end = performance.now() + 13;
      while (performance.now() < end) { const r = j.gen.next(); if (S.job !== j) return; if (r.done) { S.job = null; status(""); j.done(r.value); return; } if (typeof r.value === "number" && r.value > 0) status(`${j.label} ${Math.round(100 * r.value)}%`); }
    }

    /* ---------------- panels ---------------- */
    function listPlans() { options($("cadPlan"), P.plans.map((p) => [p.id, p.name + (p.builtin && PR.changed(P, p.id, config) ? "（已改动）" : "")])); $("cadPlan").value = plan().id; const p = plan(); $("cadReset").disabled = !(p.builtin && PR.changed(P, p.id, config)); }
    function refresh() { left(); right(); previews(); over.setCameras(cams(), sel && sel.kind === "camera" ? sel.id : "", A.world.size); marks(); timeline(); $("cadStrip").innerHTML = H.strip(S.res && S.res.joint, S.res && S.res.accept, plan()); }
    function left() { $("cadTree").innerHTML = H.tree({ P, sel, motion: A.motion, open: S.open }); }
    function right() {
      const o = find(sel), box = $("cadProps"), k = o ? sel.kind : "";
      box.innerHTML = k === "camera" ? H.cameraForm(o, S) : k === "group" ? H.groupForm(o) : k === "cart" ? H.cartForm(o) : k === "object" ? H.objectForm(o, L()) : k === "person" ? H.personForm(o, L()) : k === "step" ? H.stepForm(o, Number(sel.id), L(), A.motion, S.draw) : (plan().builtin ? "" : `<section class="pb"><div class="g2"><label class="nf wide"><span>方案名称</span><input type="text" data-k="plan.name" value="${esc(plan().name)}" maxlength="40" /></label></div></section>`) + H.planForm(P, plan(), S.W);
      camResult(); sync();
    }
    function camResult() {
      const c = selCam(), box = $("cadCamResult"); if (!c || !box) return;
      const r = S.res, i = r ? r.cams.findIndex((q) => q.id === c.id) : -1; let m = null; const block = [];
      if (i >= 0) {
        m = vis.combine([r.rs[i]], r.F, G(), A.occluders); const sum = {}; for (let f = 0; f < r.F.n; f++) { const b = r.rs[i].blame[f * vis.T]; if (m.series.body.occ[f] >= config.events.ratio_min && b >= 0) sum[b] = (sum[b] || 0) + r.F.dt; }
        for (const [b, s] of Object.entries(sum).sort((p, q) => q[1] - p[1]).slice(0, 3)) block.push({ label: vis.nameOf(Number(b), r.F, A.occluders), s });
      }
      box.innerHTML = H.cameraResult(c, m, block, i >= 0 ? vis.clashes(r.rs[i], r.F, A.occluders) : [], S.W.check && S.W.check.id === c.id ? S.W.check.text : ""); $("cadSync").textContent = `任务里手最快时，两帧之间移动 ${mm(handShift(1 / c.fps))}${c.offset_ms ? `；时间偏移会让手错开最多 ${mm(handShift(Math.abs(c.offset_ms) / 1000))}` : ""}。`;
    }
    const mm = (m) => (m < 1 ? `${(1000 * m).toFixed(0)} 毫米` : `${m.toFixed(2)} 米`);
    /** How far a hand gets within some seconds, at most. Palms are sampled at 25 Hz once per motion. */
    function handShift(s) {
      if (S.palmsOf !== A.motion) { S.palmsOf = A.motion; S.palms = []; for (let t = 0; t <= A.motion.duration; t += 0.04) { const h = A.motion.solve(t).reach.hands; S.palms.push([...h.l.palm, ...h.r.palm]); } }
      const P0 = S.palms, n = Math.max(1, Math.round(s / 0.04)), k = Math.min(1, s / 0.04); let best = 0;
      for (let i = 0; i + n < P0.length; i++) for (const j of [0, 3]) best = Math.max(best, Math.hypot(P0[i + n][j] - P0[i][j], P0[i + n][j + 1] - P0[i][j + 1], P0[i + n][j + 2] - P0[i][j + 2]));
      return best * k;
    }
    /** Keep the numbers in the form in step without taking the focus away. */
    function sync() {
      const o = find(sel); if (!o) return; const r2 = (v) => Math.round(v * 100) / 100, set = (k, v) => { const e = $("cadProps").querySelector(`[data-k="${k}"]`); if (e && e !== document.activeElement && Number(e.value) !== v) e.value = v; };
      if (sel.kind === "camera") { o.p.forEach((v, i) => set(`p.${i}`, r2(v))); o.r.forEach((v, i) => set(`r.${i}`, r2(v))); set("hfov", r2(o.hfov)); set("vfov", r2(camera.vfov(o))); set("mm", r2(camera.focalMm(o))); } else if (sel.kind === "group" || sel.kind === "cart") { set("p.0", r2(o.p[0])); set("p.1", r2(o.p[1])); set("yaw", Math.round((o.yaw / D) * 10) / 10); } else if (sel.kind === "person") { set("start.x", r2(o.start.x)); set("start.y", r2(o.start.y)); set("start.yaw", Math.round((o.start.yaw / D) * 10) / 10); }
    }
    function select(s) { const same = (sel && `${sel.kind}:${sel.id}`) === (s && `${s.kind}:${s.id}`); sel = s && find(s) ? s : null; editing = ""; if (!sel || sel.kind !== "step") S.draw = false; if (!same) refresh(); }
    /** Way points of the chosen step and a frame around the chosen thing. */
    function marks() {
      const o = find(sel), g = sel && (sel.kind === "group" ? A.world.groups.find((q) => q.id === sel.id) : sel.kind === "object" ? A.world.objects.find((q) => q.id === sel.id) : null);
      over.setMarks(sel && sel.kind === "step" && o.path ? o.path : null, g ? { size: g.size } : null); if (g && sel.kind === "group") over.poseBox(g.p, g.yaw, g.size[2] / 2 + (sel.id === "cupboard" ? 0 : 0.005)); canvas.style.cursor = S.draw ? "crosshair" : "";
    }
    function previews() {
      const box = $("cadCams"), list = cams(), key = list.map((c) => `${c.id}|${c.resolution}|${c.color}|${c.on}`).join(";") + (sel && sel.kind === "camera" ? sel.id : ""); if (key === box.dataset.key) return; box.dataset.key = key;
      box.innerHTML = list.map((c, i) => `<figure data-cam="${i}"${sel && sel.kind === "camera" && sel.id === c.id ? ' aria-current="true"' : ""}${c.on ? "" : ' class="off"'}><canvas style="aspect-ratio:${c.resolution[0]}/${c.resolution[1]}" aria-label="${esc(c.id)} 实时画面"></canvas><figcaption><b style="background:${c.color}"></b>${esc(c.id)}<span></span></figcaption></figure>`).join("") || '<p class="hint">当前方案没有相机。从左侧添加，或者点“推荐机位”。</p>';
      cells = [...box.querySelectorAll("figure")].map((f, i) => ({ c: list[i], cv: f.querySelector("canvas"), g: f.querySelector("canvas").getContext("2d"), info: f.querySelector("span"), last: "" }));
    }

    /* ---------------- editing cameras ---------------- */
    const inRoom = (p) => { const [a, b, c, d] = A.world.size; return [Math.min(c - 0.03, Math.max(a + 0.03, p[0])), Math.min(d - 0.03, Math.max(b + 0.03, p[1])), Math.min(A.world.height - 0.03, Math.max(0.05, p[2]))]; };
    const center = () => { const F = A.bake(1, 0); let x = 0, y = 0; for (let f = 0; f < F.n; f++) { x += F.root[3 * f] / F.n; y += F.root[3 * f + 1] / F.n; } return [x, y, 0.9]; };
    function addCam(type, opt) {
      const c = camera.create(config.camera_types, type, { id: plans.freeId(cams(), config.camera_types[type].short), color: camera.COLORS.find((q) => !cams().some((k) => k.color === q)) || camera.COLORS[0], ...opt });
      if (type === "exo" && !opt) {                       // the free corner farthest from the other fixed cameras
        const [a, b, u, d] = A.world.size, spots = [[a + 0.3, b + 0.3], [u - 0.3, b + 0.3], [a + 0.3, d - 0.3], [u - 0.3, d - 0.3]], far = (s) => Math.min(99, ...cams().filter((k) => k.mount === "world").map((k) => Math.hypot(k.p[0] - s[0], k.p[1] - s[1]))), s = spots.sort((p, q) => far(q) - far(p))[0];
        c.p = [s[0], s[1], Math.min(2.4, A.world.height - 0.3)]; c.r = camera.aim(c.p, center()).map((v) => Math.round(v * 10) / 10);
      }
      if (cams().length >= 12) return say("一个方案最多 12 台相机", "warn");
      edit("cams", () => cams().push(c)); sel = { kind: "camera", id: c.id }; refresh();
      if (c.mount.startsWith("umi") && L().task.steps.some((q) => (q.type === "pick" || q.type === "work") && !q.hand)) say("这个任务有双手搬运，UMI 夹爪在这些步骤里会和物体重叠，画面仅供参考", "warn");
    }
    function setCam(c, k, raw) {
      const v = Number(raw), [f, i] = k.split(".");
      if (k === "id") { const id = String(raw).trim(); if (!id || cams().some((q) => q !== c && q.id === id)) return say("Camera ID 不能为空，也不能重复", "warn"); c.id = id; sel = { kind: "camera", id }; return "all"; }
      if (k === "on") { c.on = raw === "true" || raw === true; return "all"; }
      if (k === "resolution") { const v0 = camera.vfov(c); c.resolution = raw.split("×").map(Number); void v0; return "all"; }
      if (!isFinite(v) || raw === "") return null;
      if (f === "p" && i) { const p = [...c.p]; p[i] = v; c.p = c.mount === "world" ? inRoom(p) : p; } else if (f === "r" && i) c.r[i] = v;
      else if (k === "vfov") { if (v > 2 && v < 150) c.hfov = camera.hfovFromV(c, v); } else if (k === "mm") { if (v > 0.2) c.hfov = camera.hfovFromMm(c, v); } else if (k === "sensor_mm") { if (v > 0.5) c.sensor_mm = v; } else c[k] = v;
      const bad = camera.check(c); if (bad.length) say(bad[0], "warn"); return f === "p" || f === "r" ? "move" : "lens";
    }
    function setField(o, k, raw) {
      const v = Number(raw), kind = sel.kind;
      if (kind === "group" || kind === "cart") { if (k === "label") o.label = String(raw).slice(0, 40) || o.label; else if (!isFinite(v)) return; else if (k === "yaw") o.yaw = v * D; else o.p[k.slice(2)] = v; return "layout"; }
      if (kind === "object") { o[k] = k === "label" ? String(raw).slice(0, 40) || o.label : raw; return "layout"; }
      if (kind === "person") { if (k === "outfit") L().outfit = raw; else if (!isFinite(v)) return; else if (k === "stature") o.stature = Math.min(2, Math.max(1.45, v)); else o.start[k.slice(6)] = k === "start.yaw" ? v * D : v; return "layout"; }
      if (kind === "step") {
        if (k === "type") { const s = PR.step(raw, L()); for (const q of Object.keys(o)) delete o[q]; Object.assign(o, s); S.draw = raw === "walk"; } else if (k === "target") { delete o.object; delete o.at; o[raw[0] === "o" ? "object" : "at"] = raw.slice(2); } else if (k === "duration") { if (v > 0) o.duration = Math.min(60, v); } else if (k === "by") { delete o.yaw; o.by = v * D; }
        else if (k.startsWith("path.")) { const [, j, a] = k.split("."); if (isFinite(v)) o.path[j][a] = v; } else if (raw === "") delete o[k]; else o[k] = raw;
        return "task";
      }
    }
    function onField(e, live) {
      const el = e.target, k = el.dataset && el.dataset.k; if (!k) return; const raw = el.value, number = el.type === "number";
      if (live !== number) return;                       // numbers react while typing, everything else when it is done
      if (k === "plan.name") { if (raw.trim()) edit("meta", () => { plan().name = raw.trim(); }, k); return; }
      if (k.startsWith("limits.")) { const v = Number(raw), q = k.slice(7); if (raw !== "" && isFinite(v)) { edit("meta", () => { P.limits[q] = q === "out_of_frame_s_max" ? Math.max(0, v) : Math.min(1, Math.max(0, v / 100)); }, k); } return; }
      const o = find(sel); if (!o) return;
      if (sel.kind === "camera") {
        const mark = `${sel.kind}:${sel.id}:${k}`; if (editing !== mark) past.push(P); editing = mark; const how = setCam(o, k, raw); if (!how) return; S.job = null; S.W.advice = S.W.check = null; if (held() !== A.tools) world();
        if (how !== "move") over.setCameras(cams(), sel.id, A.world.size); listPlans(); save(); analyse(); if (how === "all") refresh(); else sync();
      } else { const mark = `${sel.kind}:${sel.id}:${k}`; if (editing !== mark) past.push(P); editing = mark; const what = setField(o, k, raw); if (!what) return; if (k.startsWith("path.") && !number) return; touched(what); if (sel.kind === "step") { left(); if (!number) right(); } else if (!number) refresh(); else left(); marks(); timeline(); }
    }

    /* ---------------- handles and mouse ---------------- */
    const point = (e) => { const b = canvas.getBoundingClientRect(), k = canvas.width / b.width; return [(e.clientX - b.left) * k, (e.clientY - b.top) * k]; };
    /** What the handles act on: { kind, p, r, yaw, frame }. */
    function target() {
      const o = find(sel); if (!o || S.mode === "cam") return null;
      if (sel.kind === "camera") { const P0 = poses.get(o.id); return P0 ? { o, p: P0.o, r: o.r, frame: o.mount === "world" ? null : [...mount(o.mount)], cam: true } : null; }
      if (sel.kind === "group" && o.movable !== false) return { o, p: [o.p[0], o.p[1], S.mode === "top" ? 0.05 : 0.12], r: [0, 0, o.yaw / D] };
      if (sel.kind === "cart") return { o, p: [o.p[0], o.p[1], 0.12], r: [0, 0, o.yaw / D] };
      if (sel.kind === "person") return { o, p: [o.start.x, o.start.y, 0.05], r: [0, 0, o.start.yaw / D], person: true };
      return null;
    }
    const mount = (m) => vis.mountFrame(A.motion.body, m, pose.reach);
    function handles(hot) {
      const g = target(); if (!g) return over.gizmo("", [0, 0, 0]);
      const top = S.mode === "top", size = top ? view.half() * 0.17 * 1.1 : Math.hypot(...[0, 1, 2].map((i) => g.p[i] - [view.persp.position.x, -view.persp.position.z, view.persp.position.y][i])) * 0.115;
      over.gizmo(S.tool === "move" ? (g.cam && !top ? "xyz" : "xy") : g.cam && !top ? "YPR" : "Y", g.p, g.frame, g.r, size, hot);
    }
    /** Ray in the axes in which p and r are given. */
    function localRay(g, x, y) {
      const r = view.rayAt(x, y); if (!g.frame) return r; const F = g.frame, o = [F[9], F[10], F[11]], inv = (v) => [0, 1, 2].map((j) => F[j] * v[0] + F[3 + j] * v[1] + F[6 + j] * v[2]);
      return { o: inv(r.o.map((v, i) => v - o[i])), d: inv(r.d) };
    }
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    /** Value of a handle under the pointer: metres along an axis, a point in the plane, or an angle. */
    function measure(g, part, x, y, p, r) {
      const R = localRay(g, x, y), i = "xyz".indexOf(part);
      if (part.length === 1) { const e = [0, 0, 0]; e[i] = 1; const w = p.map((v, j) => v - R.o[j]), b = dot(e, R.d), k = 1 - b * b; return k < 0.02 ? null : (b * dot(R.d, w) - dot(e, w)) / k; }
      const c = Math.cos(r[2] * D), s = Math.sin(r[2] * D), cp = Math.cos(r[1] * D), sp = Math.sin(r[1] * D), n = part === "pitch" ? [-s, c, 0] : part === "roll" ? [c * cp, s * cp, -sp] : [0, 0, 1], k = dot(n, R.d);
      if (Math.abs(k) < 0.08) return null; const t = dot(n, p.map((v, j) => v - R.o[j])) / k; if (t <= 0) return null; const q = R.o.map((v, j) => v + t * R.d[j] - p[j]);
      if (part === "xy") return [q[0], q[1]]; if (part === "yaw") return Math.atan2(q[1], q[0]) / D; if (part === "pitch") return Math.atan2(-q[2], q[0] * c + q[1] * s) / D;
      return Math.atan2(q[0] * c * sp + q[1] * s * sp + q[2] * cp, -q[0] * s + q[1] * c) / D;
    }
    /** Is the pointer over the selected furniture, seen from above? */
    function overSelected(x, y) {
      const o = find(sel); if (!o || (sel.kind !== "group" && sel.kind !== "cart") || o.movable === false) return false;
      const q = EDL.rayPlane(view.rayAt(x, y), 0), s = sel.kind === "cart" ? [o.length, o.width] : A.world.groups.find((g) => g.id === sel.id).size, d = EDL.taskMotion.turn([q[0] - o.p[0], q[1] - o.p[1], 0], -o.yaw);
      return Math.abs(d[0]) < s[0] / 2 && Math.abs(d[1]) < s[1] / 2;
    }
    let drag = null;
    function startHandle(part, x, y) {
      const g = target(); if (!g) return false; const o = g.o, p = g.cam ? [...o.p] : g.p, r = [...g.r];
      drag = { how: "handle", part, g, p, r, from: measure(g, part, x, y, p, r), x, y, before: JSON.stringify(P), moved: false }; if (g.cam && o.mount !== "world") play(false); return true;
    }
    function moveHandle(x, y) {
      const { part, g, p, r, from } = drag, o = g.o, now = measure(g, part, x, y, p, r), px = (2 * (S.mode === "top" ? view.half() : view.cur.radius * 0.4)) / view.h, wrap = (a) => ((a + 540) % 360) - 180, cm = (v) => Math.round(v * 100) / 100, half = (v) => Math.round(v * 2) / 2;
      drag.moved = true;
      if (part === "yaw" || part === "pitch" || part === "roll") {
        const d = now == null || from == null ? (part === "pitch" ? y - drag.y : x - drag.x) * 0.25 : wrap(now - from), i = { roll: 0, pitch: 1, yaw: 2 }[part], a = half(r[i] + d);
        if (g.cam) o.r[i] = part === "pitch" ? Math.max(-89, Math.min(89, a)) : Math.round(wrap(a) * 10) / 10; else if (g.person) o.start.yaw = a * D; else o.yaw = a * D;
      } else {
        const q = [...p]; if (part === "xy") { if (!now || !from) return; q[0] += now[0] - from[0]; q[1] += now[1] - from[1]; } else { const i = "xyz".indexOf(part); q[i] += now == null || from == null ? -(y - drag.y) * px : now - from; }
        if (g.cam) o.p = (o.mount === "world" ? inRoom(q) : q.map((v, i) => Math.min(p[i] + 1, Math.max(p[i] - 1, v)))).map((v) => (o.mount === "world" ? cm(v) : Math.round(v * 1000) / 1000)); else if (g.person) { const k = inRoom([q[0], q[1], 1]); o.start.x = cm(k[0]); o.start.y = cm(k[1]); } else { const k = inRoom([q[0], q[1], 1]); o.p = [cm(k[0]), cm(k[1])]; }
      }
      sync(); if (g.cam) analyse(true); else if (sel.kind === "group") { stage.placeGroup(sel.id, o.p, o.yaw); over.poseBox(o.p, o.yaw, A.world.groups.find((q) => q.id === sel.id).size[2] / 2); status("松开后重新计算"); }
    }
    function endDrag() {
      const d = drag; drag = null; if (!d || !d.moved || d.how === "view") return;
      const now = P; if (d.before) { past.push(JSON.parse(d.before)); S.W.advice = S.W.check = null; }
      void now; if (d.how === "handle" && d.g.cam) touched("cams"); else if (d.how === "turn") touched("cams"); else { touched(d.how === "point" ? "task" : "layout"); refresh(); }
    }
    function down(e) {
      const [x, y] = point(e); canvas.setPointerCapture(e.pointerId); canvas.focus({ preventScroll: true });
      const plain = e.button === 0 && !e.shiftKey, c = selCam();
      if (S.mode === "cam") { if (c && c.mount === "world" && plain) drag = { how: "turn", c, x, y, r: [...c.r], before: JSON.stringify(P), moved: false }; return; }
      if (plain) {
        const h = over.pick(view, x, y);
        if (h && h.kind === "gizmo" && startHandle(h.part, x, y)) return;
        if (h && h.kind === "point") { drag = { how: "point", i: h.index, before: JSON.stringify(P), moved: false, x, y }; return; }
        if (h && h.kind === "camera" && !S.draw) { select({ kind: "camera", id: h.id }); const o = selCam(); if (o && o.mount === "world") { handles(); startHandle("xy", x, y); drag.moved = false; } return; }
        // In the plan view a selected piece of furniture (or the start of the person) can be dragged directly.
        if (S.mode === "top" && !S.draw && !(h && h.kind === "camera") && overSelected(x, y) && startHandle("xy", x, y)) return;
        drag = { how: "view", x, y, x0: x, y0: y, hit: h, moved: false }; return;
      }
      drag = { how: "view", x, y, x0: x, y0: y, pan: true, moved: false };
    }
    function move(e) {
      const [x, y] = point(e);
      if (!drag) { if (S.mode !== "cam") { const h = over.pick(view, x, y); S.hot = h && h.kind === "gizmo" ? h.part : ""; S.over = h; canvas.style.cursor = S.draw ? "crosshair" : h && (h.kind === "gizmo" || h.kind === "point" || h.kind === "camera") ? "grab" : ""; } return; }
      if (!drag.moved && Math.hypot(x - (drag.x0 == null ? drag.x : drag.x0), y - (drag.y0 == null ? drag.y : drag.y0)) < 4) return;
      if (drag.how === "handle") return moveHandle(x, y);
      if (drag.how === "turn") { const k = drag.c.hfov / canvas.clientWidth / (canvas.width / canvas.clientWidth); drag.moved = true; drag.c.r = [drag.r[0], Math.max(-89, Math.min(89, Math.round((drag.r[1] - (y - drag.y) * k) * 2) / 2)), Math.round((((drag.r[2] + (x - drag.x) * k + 540) % 360) - 180) * 2) / 2]; sync(); return analyse(true); }
      if (drag.how === "point") { const q = EDL.rayPlane(view.rayAt(x, y), 0), o = find(sel); drag.moved = true; if (q && o && o.path) { const k = inRoom(q); o.path[drag.i] = [Math.round(k[0] * 100) / 100, Math.round(k[1] * 100) / 100]; marks(); } return; }
      const dx = x - drag.x, dy = y - drag.y; drag.x = x; drag.y = y; drag.moved = true; if (drag.pan || S.mode === "top") view.pan(dx, dy); else view.rotate(dx / (canvas.width / canvas.clientWidth), dy / (canvas.width / canvas.clientWidth));
    }
    function up(e) {
      const d = drag; if (!d) return;
      if (d.how === "view" && !d.moved && !d.pan) {
        const [x, y] = point(e), h = d.hit; drag = null;
        if (S.draw && sel && sel.kind === "step") { const q = EDL.rayPlane(view.rayAt(x, y), 0), [a, b, c, k] = A.world.size; if (q && q[0] > a && q[0] < c && q[1] > b && q[1] < k) { edit("task", () => { const o = find(sel); (o.path = o.path || []).push([Math.round(q[0] * 100) / 100, Math.round(q[1] * 100) / 100]); }); refresh(); } return; }
        return select(h && h.kind && h.kind !== "gizmo" ? { kind: h.kind, id: h.id } : null);
      }
      endDrag();
    }
    canvas.addEventListener("contextmenu", (e) => e.preventDefault()); canvas.addEventListener("pointerdown", down); canvas.addEventListener("pointermove", move); canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", () => { drag = null; });
    canvas.addEventListener("wheel", (e) => { e.preventDefault(); if (S.mode !== "cam") view.zoom(Math.exp(e.deltaY * 0.001)); }, { passive: false }); canvas.addEventListener("dblclick", () => { const g = target(); if (g) view.focus(g.p, 4.5); });

    /* ---------------- drawing ---------------- */
    function poseAt(t) { const a = A.motion.solve(Math.min(A.motion.duration, Math.max(0, t))); stage.pose(A.motion, Math.min(A.motion.duration, Math.max(0, t)), a); return a; }
    const poseOf = (c) => camera.pose(c, c.mount === "world" ? null : vis.mountFrame(A.motion.body, c.mount, pose.reach));
    const light = () => document.documentElement.dataset.theme !== "dark";
    function through(g, c, x, y, w, h) { EDL.applyCamera(view.sim, c, poseOf(c), camera.vfov(c)); stage.show(view.sim, false); gl.draw(g, stage.scene, view.sim, x, y, w, h); }
    function chip(text, x, y, color, strong) { ctx.font = `${strong ? 600 : 500} ${11 * S.k}px "Segoe UI", "Microsoft YaHei", sans-serif`; const w = ctx.measureText(text).width + 9 * S.k, h = 17 * S.k; ctx.fillStyle = color; ctx.beginPath(); ctx.rect(Math.round(x - w / 2), Math.round(y - h / 2), Math.round(w), Math.round(h)); ctx.fill(); ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(text, x, y + 0.5); }
    function drawMain() {
      gl.fit(canvas, 1.5); const w = canvas.width, h = canvas.height, c = selCam(); S.k = w / Math.max(1, canvas.clientWidth);
      if (S.mode === "cam" && c) {
        const a = c.resolution[0] / c.resolution[1], cw = Math.round(Math.min(w, h * a)), ch = Math.round(cw / a), x = (w - cw) >> 1, y = (h - ch) >> 1; ctx.fillStyle = "#0e1013"; ctx.fillRect(0, 0, w, h); through(ctx, c, x, y, cw, ch); return marksIn(c, x, y, cw / c.resolution[0]);
      }
      const cam = view.update(w, h); stage.scene.background = S.bg = S.bg || new window.THREE.Color(); S.bg.set(light() ? 0xc9ced3 : 0x1b1f24);
      poses = new Map(cams().map((q) => [q.id, poseOf(q)])); over.poseCameras((q) => poses.get(q.id), { cones: S.show.cones, foot: S.show.cones && S.mode === "top" }); handles(S.hot);
      if (sel && sel.kind === "object") { const q = A.motion.objectAt(sel.id, S.t); over.poseBox(q.p, q.yaw, q.p[2]); }
      stage.show(cam, true); gl.draw(ctx, stage.scene, cam, 0, 0, w, h);
      if (S.show.labels) {
        if (S.show.path) for (const s of stops()) { const q = view.toScreen([s.x, s.y, 0.05]); if (q) chip(s.n, q[0], q[1], s.on ? "#1f5fbf" : "#3d4650", s.on); }
        if (S.mode === "top") for (const g of A.world.groups) if (!g.shell && !g.wall && g.size[0] > 0.6) { const q = view.toScreen([g.p[0], g.p[1], g.size[2]]); if (q) chip(g.label, q[0], q[1], "rgba(28,33,39,.62)"); }
        for (const q of cams()) { const p = poses.get(q.id), s = p && view.toScreen([p.o[0], p.o[1], p.o[2] + (q.mount === "world" ? 0.24 : 0.12)]); if (s && (q.mount === "world" || (sel && sel.id === q.id))) chip(q.id, s[0], s[1] - 6 * S.k, q.on ? q.color : "#7d868f", sel && sel.id === q.id); }
      }
    }
    /** Numbers of the steps at the places where they happen; steps at the same spot share one label. */
    function stops() {
      if (S.stopsOf !== A.motion || S.stopsSel !== (sel && sel.id)) {
        S.stopsOf = A.motion; S.stopsSel = sel && sel.id; const out = [];
        for (const p of A.motion.phases) { if (p.type === "walk") continue; const r = A.motion.rootAt(p.a0), e = out.find((q) => Math.hypot(q.x - r.x, q.y - r.y) < 0.4), on = sel && sel.kind === "step" && Number(sel.id) === p.i; if (e) { e.list.push(p.i + 1); e.on = e.on || on; } else out.push({ x: r.x, y: r.y, list: [p.i + 1], on }); }
        for (const q of out) q.n = q.list.length > 4 ? `${q.list.slice(0, 3).join("·")}…` : q.list.join("·"); S.stops = out;
      }
      return S.stops;
    }
    /** Inside a camera picture: one mark per body segment, coloured by what the rays say at this moment. */
    function marksIn(c, x, y, k) {
      const r = S.res, i = r ? r.cams.findIndex((q) => q.id === c.id) : -1; const P0 = poseOf(c), body = A.motion.body, done = new Set();
      ctx.font = `600 ${12 * S.k}px "Segoe UI", "Microsoft YaHei", sans-serif`; ctx.textAlign = "left"; ctx.textBaseline = "top"; ctx.fillStyle = "rgba(14,16,19,.72)"; const t = `${c.id}　${c.resolution.join("×")}　${c.fps} fps　水平 ${c.hfov.toFixed(0)}°`; ctx.fillRect(x + 8 * S.k, y + 8 * S.k, ctx.measureText(t).width + 14 * S.k, 21 * S.k); ctx.fillStyle = "#fff"; ctx.fillText(t, x + 15 * S.k, y + 12 * S.k);
      if (i < 0 || !S.show.labels || c.offset_ms) return; const f = Math.min(r.F.n - 1, Math.round(S.t * r.hz));
      for (const q of human.capsules) {
        if (done.has(q.seg)) continue; done.add(q.seg); const p = body.point(q.bone, q.a.map((v, j) => (v + q.b[j]) / 2)), s = camera.project(c, P0, p); if (!s || !s.inside) continue;
        const v = r.rs[i].share[(f * vis.T + q.seg) * 4]; ctx.beginPath(); ctx.arc(x + s.u * k, y + s.v * k, 4.2 * S.k, 0, 7); ctx.fillStyle = v >= 0.5 ? "#2a9a3a" : v >= 0.15 ? "#e0a92b" : "#d23b30"; ctx.fill(); ctx.lineWidth = 1.4 * S.k; ctx.strokeStyle = "#fff"; ctx.stroke();
      }
    }
    let turn = 0;
    function drawCells() {
      const late = [], now = cells.filter((q) => q.cv.clientWidth), n = now.length, per = n > 4 ? 4 : n;
      for (let i = 0; i < per; i++) { const q = now[(turn + i) % n]; if (q.c.offset_ms) late.push(q); else cell(q); }
      if (n) turn = (turn + per) % n;
      // A camera with a time offset sees the scene that much later or earlier.
      for (const q of late) { pose = poseAt(S.t + q.c.offset_ms / 1000); gl.shadows(); cell(q); }
      const r = S.res, f = r ? Math.min(r.F.n - 1, Math.round(S.t * r.hz)) : 0;
      for (const q of cells) { const i = r ? r.cams.findIndex((k) => k.id === q.c.id) : -1; let s = q.c.on ? "…" : "已停用"; if (i >= 0) { const a = r.rs[i].share, T = vis.T; let v = 0; for (let g = 0; g < vis.SEG; g++) v += r.F.share[g] * a[(f * T + g) * 4]; s = `人 ${(100 * v).toFixed(0)}　手 ${(50 * (a[(f * T + vis.HAND_L) * 4] + a[(f * T + vis.HAND_R) * 4])).toFixed(0)}`; } if (s !== q.last) { q.last = s; q.info.textContent = s; } }
    }
    function cell(q) { gl.fit(q.cv, 1.25); if (q.c.on && !camera.check(q.c).length) through(q.g, q.c, 0, 0, q.cv.width, q.cv.height); else { q.g.fillStyle = "#0e1013"; q.g.fillRect(0, 0, q.cv.width, q.cv.height); } }
    /** Plan drawing with metres, names and a camera table, as a canvas. */
    function layoutImage() {
      const size = A.world.size, W = size[2] - size[0], Dp = size[3] - size[1], px = 1500 / (W + 1.2), w = 1500, h = Math.round((Dp + 1.2) * px), list = plans.active(cams()), out = document.createElement("canvas"), top = 74, rows = list.length * 27 + 62; out.width = w + 60; out.height = top + h + rows;
      const g = out.getContext("2d"), v = new EDL.RoomView(), kept = { hot: S.hot, sel }; g.fillStyle = "#fff"; g.fillRect(0, 0, out.width, out.height); v.home(size); v.mode = "top"; v.plan.radius = (Dp + 1.2) / 2;
      pose = poseAt(S.t); over.setCameras(cams(), "", size); poses = new Map(cams().map((q) => [q.id, poseOf(q)])); over.poseCameras((q) => poses.get(q.id), { cones: true, foot: true }); over.gizmo("", [0, 0, 0]); over.groups.marks.visible = false; over.setHeat(A.ground(list)); over.groups.path.visible = true;
      const cam = v.update(w, h); stage.scene.background = new window.THREE.Color(0xffffff); stage.show(cam, true); gl.shadows(); gl.draw(g, stage.scene, cam, 30, top, w, h); over.groups.marks.visible = true; over.setHeat(S.show.heat ? S.map : null); over.groups.path.visible = S.show.path; over.setCameras(cams(), kept.sel && kept.sel.kind === "camera" ? kept.sel.id : "", size);
      const at = (p) => { const s = v.toScreen(p); return [s[0] + 30, s[1] + top]; }, font = (s, b) => { g.font = `${b ? 600 : 400} ${s}px "Segoe UI", "Microsoft YaHei", sans-serif`; };
      const tagged = (t, x, y, col) => { font(14, true); const tw = g.measureText(t).width + 12; g.fillStyle = col; g.fillRect(x - tw / 2, y - 11, tw, 22); g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(t, x, y + 1); };
      font(22, true); g.fillStyle = "#15181c"; g.textAlign = "left"; g.textBaseline = "middle"; g.fillText(`${P.name} · ${plan().name}`, 30, 26); font(14); g.fillStyle = "#525b66"; g.fillText("俯视机位布局图。地面颜色只算固定机位：绿 覆盖充分，黄 部分遮挡或单机位，红 严重遮挡或出画。仿真结果（Synthetic）。", 30, 53);
      font(12); g.fillStyle = "#525b66"; g.textAlign = "center"; for (let x = Math.ceil(size[0]); x <= size[2]; x++) { const q = at([x, size[1], 0]); g.fillRect(q[0], q[1] + 12, 1, 8); g.fillText(`${x} m`, q[0], q[1] + 30); } g.textAlign = "right"; for (let y = Math.ceil(size[1]); y <= size[3]; y++) { const q = at([size[0], y, 0]); g.fillRect(q[0] - 20, q[1], 8, 1); g.fillText(`${y}`, q[0] - 24, q[1]); }
      for (const q of A.world.groups) if (!q.shell && !q.wall && q.size[0] > 0.6) tagged(q.label, ...at([q.p[0], q.p[1], 1]), "rgba(28,33,39,.62)"); for (const s of stops()) tagged(s.n, ...at([s.x, s.y, 0]), "#3d4650"); for (const c of list) if (c.mount === "world") { const q = at([c.p[0], c.p[1], 1]); tagged(`${c.id}  高 ${c.p[2].toFixed(2)} m`, Math.min(out.width - 80, Math.max(80, q[0])), q[1] + (c.p[1] > (size[1] + size[3]) / 2 ? 26 : -26), c.color); }
      let y = top + h + 24; const cols = [30, 170, 300, 520, 760, 960, 1180]; font(14, true); g.fillStyle = "#15181c"; g.textAlign = "left"; ["相机", "类型", "位置 X / Y / Z（米）", "水平 / 俯仰 / 横滚（度）", "视场角 水平 / 垂直", "分辨率和帧率", "安装"].forEach((t, i) => g.fillText(t, cols[i], y)); font(14);
      for (const c of list) { y += 27; g.fillStyle = "#cfd4da"; g.fillRect(30, y - 14, w, 1); g.fillStyle = c.color; g.fillRect(30, y - 6, 12, 12); g.fillStyle = "#15181c"; [`　 ${c.id}`, config.camera_types[c.type].label, c.p.map((q) => q.toFixed(2)).join(" / "), [c.r[2], c.r[1], c.r[0]].map((q) => q.toFixed(1)).join(" / "), `${c.hfov.toFixed(0)}° / ${camera.vfov(c).toFixed(0)}°`, `${c.resolution.join("×")} @ ${c.fps}`, report.MOUNT[c.mount]].forEach((t, i) => g.fillText(t, cols[i], y)); }
      return out;
    }

    /* ---------------- comparison and export ---------------- */
    const every = () => { const seen = new Map(); for (const p of P.plans) for (const c of plans.active(p.cams)) seen.set(JSON.stringify([c.type, c.mount, c.p, c.r, c.hfov, c.resolution, c.near, c.far, c.offset_ms]), c); return [...seen.values()]; };
    /** Rows for all plans, then fn({ rows, cheapest, best }). */
    function evaluate(fn) {
      const all = every().map(camera.clone); A.request(all, S.hz, () => {
        const F = A.bake(S.hz, 0), g = G(), get = (c) => A.now(c, S.hz), rows = P.plans.map((p) => plans.evaluate(p, get, F, g, A.occluders)), uniq = all.map((c, i) => ({ ...c, id: all.some((q, j) => j < i && q.id === c.id) ? `${c.id}*` : c.id }));
        fn({ rows, cheapest: plans.cheapest(rows), best: plans.cheapestSubset(uniq, get, F, g, A.occluders, suggest.score) }); analyse();
      });
    }
    function openCompare() { const d = $("cadCompareDlg"), body = $("cadCompareBody"); body.innerHTML = H.compare({ P }); if (!d.open) d.showModal(); evaluate((e) => { S.W.best = e.best; body.innerHTML = H.compare({ P, ...e }); }); }
    const file = (kind, ext) => `${P.scene}_${plan().id}_${kind}.${ext}`, json = (o) => JSON.stringify(o, null, 2);
    function notes(fn) {
      const on = plans.active(cams()), hz = 1, F1 = A.bake(hz, 0), full = S.res && !S.res.quick ? S.res : null; if (!on.length) return say("当前方案没有启用的相机", "warn"); if (!full) return say("等分析结束后再导出", "warn");
      job("正在计算部署建议", (function* () { const r1 = []; for (const c of on) { r1.push(A.now(c, hz)); yield 0.05; } const tolerances = yield* report.tolerance(on, r1, F1, A.occluders, config), improve = yield* suggest.improve(A.world, F1, A.occluders, G(), on, r1); const best = plans.cheapestSubset(on, (c) => A.now(c, S.hz), full.F, G(), A.occluders, suggest.score); return report.siteNotes({ P, plan: plan(), world: A.world, S: A.occluders, F: full.F, results: full.rs, joint: full.joint, accept: full.accept, motion: A.motion, improve, tolerances, best }); })(), fn);
    }
    const EXPORT = {
      cameras: () => download(file("cameras", "json"), json(report.cameraConfig(P, plan())), "application/json"),
      extrinsics: () => download(file("extrinsics", "json"), json(report.extrinsics(P, plan(), A.bake(S.hz, 0))), "application/json"),
      task: () => download(file("task", "json"), json(report.taskConfig(P, A.motion)), "application/json"),
      frames: () => { const r = S.res; if (!r || r.quick) return say("等分析结束后再导出", "warn"); download(file("visibility", "csv"), csv(report.frameRows(r.cams, r.rs, r.joint, r.F, A.motion, A.occluders)), "text/csv"); },
      layout: () => layoutImage().toBlob((b) => download(file("layout", "png"), b, "image/png")),
      notes: () => notes((text) => { download(file("site_notes", "md"), text, "text/markdown"); say("部署建议已导出"); }),
      report: () => evaluate((e) => notes((text) => { download(file("comparison", "html"), report.compareHtml({ P, ...e, layout: layoutImage().toDataURL("image/jpeg", 0.86), notes: text, gates: config, meta: { duration: A.motion.duration, time: stamp(Date.now()), hz: S.hz, frames: A.bake(S.hz, 0).n, plan: plan().name } }), "text/html"); say("对比报告已导出"); })),
      project: () => download(`${P.scene}_project.json`, json(P), "application/json"),
      import: () => $("cadFile").click(),
    };

    /* ---------------- commands ---------------- */
    function recommend() {
      const list = plans.active(cams()), hz = config.live_sampling_hz, F = A.bake(hz, 0), n = suggest.candidates(A.world, F, (o) => o).length; if (cams().length >= 12) return say("一个方案最多 12 台相机", "warn");
      job(`正在逐个试 ${n} 个候选机位`, (function* () { const rs = []; for (const c of list) { rs.push(A.now(c, hz)); yield 0; } return yield* suggest.next(A.world, F, A.occluders, G(), rs, (o) => camera.create(config.camera_types, "exo", o)); })(), (b) => {
        addCam("exo", { p: b.camera.p, r: b.camera.r }); say(`试了 ${b.tried} 个位置，这里提升最大：全身 ${H.pct(b.before.body.vis)} → ${H.pct(b.after.body.vis)}，多机位 ${H.pct(b.before.multi_view)} → ${H.pct(b.after.multi_view)}`, "good");
      });
    }
    const steps = () => L().task.steps, at = () => (sel && sel.kind === "step" ? Number(sel.id) : steps().length - 1);
    const ACT = {
      suggest: recommend,
      advise() { const on = plans.active(cams()), hz = 1, F = A.bake(hz, 0); job("正在逐台试调整", (function* () { const rs = []; for (const c of on) { rs.push(A.now(c, hz)); yield 0; } return yield* suggest.improve(A.world, F, A.occluders, G(), on, rs); })(), (v) => { S.W.advice = v; right(); }); },
      apply(i) { const x = S.W.advice[i], c = cams().find((q) => q.id === x.id); edit("cams", () => Object.assign(c, camera.clone(x.change))); refresh(); },
      "add-step"() { const i = at() + 1; edit("task", () => steps().splice(i, 0, PR.step("walk", L()))); sel = { kind: "step", id: i }; S.draw = true; refresh(); say("在地面上点路径点，点完按“画完了”"); },
      "clear-task"() { edit("task", () => { L().task = { name: "自定义任务", steps: [PR.step("walk", L())] }; }); sel = { kind: "step", id: 0 }; S.draw = true; refresh(); say("任务已清空，先在地面上点出路径。可以用撤销找回原来的任务"); },
      "del-step"() { const i = at(); edit("task", () => { steps().splice(i, 1); if (!steps().length) steps().push(PR.step("wait", L())); }); sel = null; refresh(); },
      "step-up"() { const i = at(); edit("task", () => { const [s] = steps().splice(i, 1); steps().splice(i - 1, 0, s); }); sel = { kind: "step", id: i - 1 }; refresh(); },
      "step-down"() { const i = at(); edit("task", () => { const [s] = steps().splice(i, 1); steps().splice(i + 1, 0, s); }); sel = { kind: "step", id: i + 1 }; refresh(); },
      "del-point"(j) { edit("task", () => find(sel).path.splice(j, 1)); refresh(); },
      draw() { S.draw = !S.draw; if (S.draw && S.mode === "cam") mode("top"); right(); marks(); },
      "add-group"(kind) { const c = S.mode === "top" ? [view.plan.x, view.plan.y] : [view.goal.x, view.goal.y]; let g = null; edit("layout", () => { g = PR.addGroup(L(), kind, inRoom([...c, 1]).slice(0, 2)); }); sel = { kind: "group", id: g.id }; refresh(); say(`${g.label}已放进场景，拖动箭头调整位置`); },
      "del-group"() { const id = sel.id; edit("layout", () => { L().groups = L().groups.filter((g) => g.id !== id); }); sel = null; refresh(); }, "turn-group"() { const g = find(sel); edit("layout", () => { g.yaw = EDL.taskMotion.wrap(g.yaw + Math.PI / 2); }); refresh(); },
      look() { mode("cam"); }, aim() { const c = selCam(); edit("cams", () => { c.r = camera.aim(c.p, center()).map((v) => Math.round(v * 10) / 10); }); sync(); },
      "copy-cam"() { const c = selCam(); if (cams().length >= 12) return; const n = { ...camera.clone(c), id: plans.freeId(cams(), config.camera_types[c.type].short), color: camera.COLORS[cams().length % 8] }; if (n.mount === "world") n.p = inRoom([n.p[0] + 0.5, n.p[1] + 0.5, n.p[2]]); edit("cams", () => cams().push(n)); sel = { kind: "camera", id: n.id }; refresh(); },
      "del-cam"() { const id = sel.id; edit("cams", () => { plan().cams = cams().filter((c) => c.id !== id); }); sel = null; if (S.mode === "cam") mode("persp"); refresh(); },
      pixel() { const c = selCam(), r = S.res, i = r ? r.cams.findIndex((q) => q.id === c.id) : -1; if (i < 0 || r.quick) return say("等分析结束后再复核", "warn"); const F = A.bake(r.hz, c.offset_ms), k = EDL.pixelCheck(gl, stage, A.motion, c, F, r.rs[i], 40); S.W.check = { id: c.id, k, text: k.n ? `抽 ${k.n} 帧重新渲染并数像素：没被场景挡住的人体，射线 ${H.pct(k.rays)}，像素 ${H.pct(k.pixels)}，单帧平均差 ${(100 * k.gap).toFixed(1)} 个百分点，最大差 ${(100 * k.worst).toFixed(1)}。${k.skipped ? `另有 ${k.skipped} 帧镜头碰到物体，没有参与对比。` : ""}` : "这台相机的画面里几乎没有人，没法复核。" }; camResult(); },
      "use-plan"(id) { P.active = id; sel = null; $("cadCompareDlg").close(); if (held() !== A.tools) world(); listPlans(); refresh(); analyse(); save(); }, "del-plan"(id) { edit("meta", () => { P.plans = P.plans.filter((p) => p.id !== id); if (P.active === id) P.active = P.plans[0].id; }); refresh(); openCompare(); },
      "save-best"() { const b = S.W.best; edit("cams", () => { const p = PR.saveAs(P, `最省组合（${b.cams.length} 台）`); p.cams = plans.recolor(b.cams.map((c) => ({ ...camera.clone(c), id: c.id.replace("*", "b") }))); }); sel = null; refresh(); openCompare(); },
      "reset-scene"() { if (!S.W.sure) { S.W.sure = true; right(); return; } past.push(P); const next = PR.create(P.scene, config), keep = past.back.slice(); load(next); past.back = keep; save(); say("已恢复默认，可以撤销"); },
    };
    function mode(m) { if (m === "cam" && !selCam()) { const c = cams()[0]; if (!c) return say("当前方案没有相机", "warn"), pickMode(S.mode); sel = { kind: "camera", id: c.id }; refresh(); } S.mode = m; view.mode = m === "top" ? "top" : "persp"; pickMode(m); legend(); }
    function play(on) { S.playing = on; $("cadPlay").textContent = on ? "暂停" : "播放"; }
    const seek = (t) => { S.t = Math.min(A.motion.duration, Math.max(0, t)); };

    /* ---------------- wiring ---------------- */
    options($("cadScene"), scenes.NAMES); $("cadScene").addEventListener("change", (e) => navigate(`designer/${e.target.value}`));
    $("cadName").addEventListener("change", (e) => { edit("meta", () => { P.name = e.target.value.trim() || P.name; }); e.target.value = P.name; });
    $("cadPlan").addEventListener("change", (e) => ACT["use-plan"](e.target.value));
    $("cadSave").addEventListener("click", () => { const n = P.plans.filter((p) => !p.builtin).length + 1; edit("meta", () => PR.saveAs(P, `我的方案 ${n}`)); sel = null; refresh(); say("已另存为新方案，可以在右侧改名"); const e = $("cadProps").querySelector('[data-k="plan.name"]'); if (e) { e.focus(); e.select(); } });
    $("cadReset").addEventListener("click", () => { edit("cams", () => { plan().cams = PR.original(P, plan().id, config).cams; }); sel = null; refresh(); });
    $("cadRun").addEventListener("click", () => { S.hz = Number($("cadHz").value); const r = S.res; S.res = null; if (r) A.forget(); shown(); analyse(); }); $("cadHz").addEventListener("change", () => $("cadRun").click());
    $("cadCompare").addEventListener("click", openCompare); $("cadUndo").addEventListener("click", () => restore(past.undo(P))); $("cadRedo").addEventListener("click", () => restore(past.redo(P)));
    const menu = $("cadExport"); menu.addEventListener("click", (e) => { const b = e.target.closest("[data-export]"); if (!b) return; menu.open = false; EXPORT[b.dataset.export](); }); document.addEventListener("pointerdown", (e) => { if (menu.open && !menu.contains(e.target)) menu.open = false; });
    $("cadFile").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (!f || f.size > 5e6) return; f.text().then((s) => { const p = PR.parse(s, config); if (!p) return say("这个文件不是有效的工程文件", "warn"); past.clear(); load(p); save(); say("工程已导入"); if (location.hash !== `#designer/${p.scene}`) history.replaceState(null, "", `#designer/${p.scene}`); }); });
    const command = (e) => { const b = e.target.closest("[data-act]"); if (b) { ACT[b.dataset.act](b.dataset.arg); return true; } return false; };
    $("cadTree").addEventListener("click", (e) => { if (command(e)) return; const b = e.target.closest("[data-sel]"); if (!b) return; const [kind, ...id] = b.dataset.sel.split(":"); select({ kind, id: id.join(":") }); if (kind === "step") seek(A.motion.phases[Number(id)].t0 + 0.01); });
    $("cadTree").addEventListener("change", (e) => { if (e.target.id === "cadAddCam" && e.target.value) return addCam(e.target.value); const id = e.target.dataset.on; if (id) { edit("cams", () => { cams().find((c) => c.id === id).on = e.target.checked; }); refresh(); } });
    $("cadTree").addEventListener("toggle", (e) => { if (e.target.dataset.sec) S.open[e.target.dataset.sec] = e.target.open; }, true);
    $("cadProps").addEventListener("click", command); $("cadProps").addEventListener("input", (e) => onField(e, true)); $("cadProps").addEventListener("change", (e) => onField(e, false)); $("cadProps").addEventListener("toggle", (e) => { if (e.target.id === "cadMats") S.mats = e.target.open; }, true);
    $("cadCompareDlg").addEventListener("click", (e) => { if (e.target.id === "cadCompareDlg" || e.target.closest("[data-close]")) $("cadCompareDlg").close(); else if (!command(e)) { const b = e.target.closest("[data-export]"); if (b) EXPORT[b.dataset.export](); } });
    $("cadCams").addEventListener("click", (e) => { const f = e.target.closest("figure"); if (f) select({ kind: "camera", id: cams()[Number(f.dataset.cam)].id }); }); $("cadCams").addEventListener("dblclick", (e) => { if (e.target.closest("figure")) mode("cam"); });
    const pickMode = segmented($("cadModes"), "mode", mode), pickTool = segmented($("cadTools"), "tool", (v) => { S.tool = v; });
    for (const k of ["cones", "path", "heat", "labels"]) { const b = $(`cadShow_${k}`); b.checked = S.show[k]; b.addEventListener("change", () => { S.show[k] = b.checked; over.setHeat(S.show.heat ? S.map : null); over.groups.path.visible = S.show.path; legend(); }); }
    line = new EDL.DesignerTimeline($("cadLine"), $("cadTip"), { onSeek: seek, onStep: (i) => select({ kind: "step", id: i }) }); segmented($("cadTarget"), "target", (v) => line.show(v));
    $("cadPlay").addEventListener("click", () => play(!S.playing)); $("cadBack").addEventListener("click", () => { play(false); seek(S.t - FRAME); }); $("cadNext").addEventListener("click", () => { play(false); seek(S.t + FRAME); }); $("cadSpeed").addEventListener("change", (e) => { S.speed = Number(e.target.value); });
    document.addEventListener("keydown", (e) => {
      if (root.hidden || $("cadCompareDlg").open || e.target.closest("input, select, textarea")) return; const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
      if (mod && k === "z") { e.preventDefault(); return restore(e.shiftKey ? past.redo(P) : past.undo(P)); } if (mod && k === "y") { e.preventDefault(); return restore(past.redo(P)); } if (mod || e.altKey) return;
      if (k === " ") { if (e.target.closest("button, summary")) return; e.preventDefault(); play(!S.playing); } else if (k === "arrowleft" || k === "arrowright") { e.preventDefault(); play(false); seek(S.t + (k === "arrowleft" ? -1 : 1) * (e.shiftKey ? 1 : FRAME)); } else if (k === "w" || k === "e") { S.tool = k === "w" ? "move" : "turn"; pickTool(S.tool); } else if (k === "f") { const g = target(); if (g) view.focus(g.p, 4.5); else view.home(A.world.size); } else if (k === "escape") { if (S.draw) { S.draw = false; right(); marks(); } else select(null); } else if ((k === "delete" || k === "backspace") && sel) { const a = { camera: "del-cam", step: "del-step" }[sel.kind] || (sel.kind === "group" && !(find(sel).places || []).length && find(sel).movable !== false ? "del-group" : ""); if (a) ACT[a](); }
    });

    function tick(dt) {
      if (!P) return;
      if (S.playing) { S.t += dt * S.speed; if (S.t > A.motion.duration) S.t = 0; }
      const p = A.pump(drag && drag.how !== "view" ? 13 : 10); if (p != null && p < 1 && !(S.res && S.res.quick)) status(`正在分析 ${Math.round(p * 100)}%`); if (p == null) work();
      pose = poseAt(S.t); gl.shadows(); drawMain(); drawCells(); line.draw(S.t); $("cadClock").textContent = `${S.t.toFixed(2)} / ${A.motion.duration.toFixed(1)} s`; const i = A.motion.phaseAt(S.t), ph = A.motion.phases[i]; if (S.phase !== ph) { S.phase = ph; $("cadPhase").textContent = `${i + 1}. ${ph.label}`; for (const b of $("cadTree").querySelectorAll(".steps .now")) b.classList.remove("now"); const li = $("cadTree").querySelectorAll(".steps li")[i]; if (li) li.classList.add("now"); }
      const c = selCam(), box = $("cadMatBody"); if (c && box && S.mats) { const s = H.mats(c, poseOf(c)); if (s !== S.matText) { S.matText = s; box.innerHTML = s; } }
    }
    return {
      open(id) { id = scenes.NAMES.some(([k]) => k === id) ? id : P ? P.scene : "warehouse"; if (!P || P.scene !== id) load(stored(id) || PR.create(id, config)); play(S.playing); },
      leave() { if ($("cadCompareDlg").open) $("cadCompareDlg").close(); }, tick,
      /** For checks in the browser. */
      get state() { return { P, S, A, view, stage, over, sel, cams: cams(), poses }; }, act: ACT, exporters: EXPORT, select, mode, seek, play, layoutImage, evaluate,
    };
  };
})();
