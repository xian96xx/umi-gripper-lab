/* Data Viewer page: import a recording, play every stream on one clock, find what is missing or out of step, label it, export the result. */
(function () {
  "use strict";
  const EDL = (window.EDL = window.EDL || {}), KEY = "umi_lab_recordings_v1", WHO = "umi_lab_reviewer_v1", { $, segmented } = EDL.ui;

  /** Size and length of a video whose frame table cannot be read. */
  const videoInfo = (blob) => new Promise((ok) => {
    const v = document.createElement("video"), url = URL.createObjectURL(blob), done = (x) => { URL.revokeObjectURL(url); ok(x); };
    v.preload = "metadata"; v.onloadedmetadata = () => done({ width: v.videoWidth, height: v.videoHeight, duration: v.duration }); v.onerror = () => done(null); v.src = url;
  });
  /** All files of a drop, folders included. */
  async function dropped(dt) {
    const out = [], entries = [...dt.items].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    if (!entries.length) return [...dt.files];
    const walk = async (e) => {
      if (e.isFile) out.push(await new Promise((ok, no) => e.file(ok, no)));
      else { const r = e.createReader(); for (let list; (list = await new Promise((ok, no) => r.readEntries(ok, no))).length; ) for (const x of list) await walk(x); }
    };
    for (const e of entries) await walk(e);
    return out;
  }

  EDL.createViewerView = function ({ gl, a3d, rules, library, navigate }) {
    const R = EDL.recording, A = EDL.annotation, Rep = EDL.recReport, P = EDL.viewerPanels;
    const S = { rec: null, result: null, ann: null, meta: {}, rules, undo: [], redo: [], T: 0, playing: false, speed: 1, sel: null, seg: -1, ev: -1, hand: "right", tab: "check", ask: null, busy: "", curve: ["grip", "speed"], tasks: () => library.tasks() };
    const scene = EDL.createRecordingScene({ gl, a3d, canvas: $("rv3d") }), wall = new EDL.VideoWall($("rvWall"), { onSelect: select });
    let job = 0, sayTimer = 0;
    const say = (text, tone) => { const b = $("rvSay"); b.textContent = text; b.className = `cad-say ${tone || ""}`; b.hidden = false; clearTimeout(sayTimer); sayTimer = setTimeout(() => { b.hidden = true; }, tone === "warn" ? 7000 : 3200); };
    const saved = () => { try { return JSON.parse(EDL.storage.getItem(KEY) || "{}"); } catch (_) { return {}; } };

    /** Who confirmed last; offered again next time. */
    const reviewer = (name) => { try { if (name) EDL.storage.setItem(WHO, name); return EDL.storage.getItem(WHO) || ""; } catch (_) { return name || ""; } };

    /* ---- state that can be undone: labels, offsets, confirmations, clocks, meta ---- */
    const snapshot = () => ({ ann: S.ann, meta: { ...S.meta }, clocks: R.clocks(S.rec) });
    function restore(x) { S.ann = x.ann; S.meta = { ...x.meta }; return R.setClocks(S.rec, x.clocks, place); }
    /** Says which camera a video is from. */
    function place(s, role) { s.role = role; s.label = EDL.importer.label("video", role); }
    function keep() {
      const all = saved();
      all[S.rec.id] = { at: Date.now(), ...snapshot() };
      for (const k of Object.keys(all).sort((a, b) => all[b].at - all[a].at).slice(20)) delete all[k];
      try { EDL.storage.setItem(KEY, JSON.stringify(all)); } catch (_) { say("浏览器存不下了，关闭页面前请先导出标注", "warn"); }
    }
    function edit(change, resync) {
      S.undo.push(snapshot()); if (S.undo.length > 100) S.undo.shift(); S.redo = [];
      try { change(); } catch (e) { S.undo.pop(); say(e.message, "warn"); return; }
      if (resync) estimate();
      keep(); refresh();
    }
    function step(from, to) { if (!from.length) return; to.push(snapshot()); restore(from.pop()); S.seg = S.ev = -1; estimate(); keep(); refresh(); }

    /* ---- loading ---- */
    /** how: "sample", "add" (more files for the recording that is open; labels and corrections stay) or nothing (a new recording). */
    async function load(files, how) {
      if (!files.length) return;
      const me = ++job, more = how === "add" && S.rec ? { names: new Set(files.map(EDL.importer.base)), was: snapshot(), clock: S.rec.reference.label, videos: S.rec.streams.filter((s) => s.motion) } : null;
      if (more) files = EDL.importer.join(S.files, files);
      S.busy = "正在读取文件…"; $("rvStatus").textContent = S.busy;
      let raw, said;
      try { raw = await EDL.importer.read(files, { videoInfo, id: more ? S.rec.id : "" }); } catch (e) { if (me === job) { S.busy = ""; $("rvStatus").textContent = ""; say(`读取失败：${e.message}`, "warn"); } return; }
      if (me !== job) return;
      if (!raw.streams.length) { S.busy = ""; $("rvStatus").textContent = ""; const what = raw.calibration ? "标定" : raw.annotation ? "标注" : ""; say(raw.notes[0] || (what ? `这是${what}文件，要和录制一起用。先打开录制，再点“补充文件”` : "没有认出可以导入的数据"), "warn"); return; }
      play(false);
      const rec = R.create(raw), m = raw.meta || {};
      Object.assign(S, { rec, files, how, undo: [], redo: [], T: 0, sel: null, seg: -1, ev: -1, ask: null, ann: A.clean(rec.annotation, { duration: rec.duration, id: rec.id, task_id: m.task_id }), meta: { origin: raw.origin || "", task_id: m.task_id || "", operator_id: m.operator_id || "", device_id: m.device_id || "", scene_id: m.scene_id || "", location_id: m.location_id || "", consent: !!(m.rights && m.rights.consent), commercial: !!(m.rights && m.rights.commercial), deidentified: !!(m.rights && m.rights.deidentified) } });
      S.start = snapshot();
      const old = !more && saved()[rec.id];
      if (more) said = added(more);
      if (old) try { restore({ ...old, ann: A.clean(old.ann, { duration: rec.duration, id: rec.id }) }); } catch (_) { restore(S.start); }
      $("rvEmpty").hidden = true;
      wall.load(rec); scene.load(rec); estimate(); refresh();
      if (more) { keep(); say(said[0], said[1]); } else if (how !== "sample" && old) say("已恢复上次对这条录制的标注、校正和确认");
      await analyse(me);
    }
    /** After more files came: carries over what a person did before. Returns what to say. */
    function added({ names, was, clock, videos }) {
      const file = S.rec.annotation && names.has(S.rec.annotation.file) ? S.rec.annotation.file : "", had = was.ann.segments.length + was.ann.events.length > 0, mine = A.clean(was.ann, { duration: S.rec.duration, id: S.rec.id });
      for (const k of Object.keys(S.meta)) S.meta[k] = was.meta[k] || S.meta[k];
      for (const s of S.rec.streams) { const v = s.video && videos.find((x) => x.video.blob === s.video.blob); if (v) { s.motion = v.motion; s.look = v.look; } }      // decoded already
      const same = R.setClocks(S.rec, was.clocks, place, names), signed = (s) => Object.keys((was.clocks.streams[s.id] || [])[4] || {}).length > 0, redo = S.rec.streams.filter((s) => signed(s) && names.has(s.file)).map((s) => s.label).join("、");
      if (!file) S.ann = mine; else if (had) S.undo.push({ ...snapshot(), ann: mine });
      if (!same) return [`参考时钟从“${clock}”换成了“${S.rec.reference.label}”，时差要重新校正${S.rec.streams.some(signed) ? "，人工确认要重做" : ""}${had && !file ? "，标注请再核对一遍" : ""}`, "warn"];
      return [(file && had ? `标注已换成 ${file} 里的，点“撤销”可以换回来` : `已补充 ${names.size} 个文件${redo ? "" : "，之前的标注、校正和确认都保留"}`) + (redo && `，${redo}换了文件，要重新确认`), redo && "warn"];
    }
    const gauge = (s) => { s.found = R.sync(S.rec, s, s.motion, rules); }, estimate = () => S.rec.streams.forEach(gauge);
    /** Decode every video once in the background: offset, brightness, frozen picture. What was found in one is shown before the next begins. */
    async function analyse(me) {
      const vids = S.rec.streams.filter((s) => s.kind === "video");
      for (const [i, s] of vids.entries()) {
        if (s.motion) continue;
        const file = s.video.blob, busy = (what) => { S.busy = `正在${what} ${s.label}（${i + 1}/${vids.length}）…`; refresh(); };
        if (file.whole && !file.here) {
          busy("下载");
          const ok = await file.whole().then(() => true, () => false);
          if (me !== job) return;
          if (!ok) { say(`${s.label}没有下载成功，刷新页面再试一次`, "warn"); continue; }
        }
        busy("分析");
        const m = s.video.probe ? await EDL.videoMotion(s.video.blob, s.video.probe, { seconds: rules.sync.analyse_s }).catch(() => null) : null;
        if (me !== job) return;
        s.motion = m; s.look = m ? { luma: m.luma, runs: m.runs, broken: m.broken, seconds: m.seconds } : null; gauge(s);
      }
      S.busy = ""; refresh();
    }
    /** The sample comes in pieces: first the data and the table of frames of every video, which is enough to show the recording, then the pictures.
     *  All four are asked for at once: the server sends them in this order, and asking for one after the other left the line idle in between. */
    async function sample() {
      S.busy = "正在打开示例录制…"; $("rvStatus").textContent = S.busy;
      await EDL.load("sample_recording.js").catch(() => { throw new Error("示例录制没有下载成功，刷新页面再试一次"); });
      const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const rest = (f) => EDL.load(f.rest).then(() => bytes(window.UMI_SAMPLE_PICTURES[f.name]));
      return load(window.UMI_SAMPLE_RECORDING.files.map((f) => (f.rest ? new EDL.ArrivingFile({ ...f, head: bytes(f.base64), rest: rest(f) }) : new File([f.text], f.name, { type: f.type }))), "sample");
    }

    /* ---- curves ---- */
    const hue = (role) => (role === "right" ? "--hand-r" : "--hand-l"), side = (s) => ({ left: "左手", right: "右手" })[s.role] || "";
    const CURVES = {
      grip: ["夹爪开合", "°", 0, () => S.rec.streams.filter((s) => s.kind === "gripper").map((s) => [s, s.t, s.c.deg || s.c.mm.map(EDL.recChecks.jawDeg)])],
      speed: ["手的速度", "m/s", 2, () => S.rec.streams.filter((s) => s.kind === "ee_pose").map((s) => { const v = EDL.align.speed(s); return [s, v.t, v.v]; })],
      height: ["手的高度", "m", 2, () => S.rec.streams.filter((s) => s.kind === "ee_pose").map((s) => [s, s.t, s.c.z])],
      turn: ["手的转速", "rad/s", 2, () => S.rec.streams.filter((s) => s.kind === "ee_pose" && !s.no_rotation).map((s) => { const v = EDL.align.turning(s); return [s, v.t, v.v]; })],
      gyro: ["陀螺仪", "rad/s", 2, () => S.rec.streams.filter((s) => s.kind === "imu").map((s) => { const v = EDL.align.gyro(s); return [s, v.t, v.v]; })],
      acc: ["加速度", "m/s²", 1, () => S.rec.streams.filter((s) => s.kind === "imu").map((s) => [s, s.t, s.t.map((_, i) => Math.hypot(s.c.ax[i], s.c.ay[i], s.c.az[i]))])],
    };
    const cache = new Map();
    function curve(key) {
      const id = `${job}:${key}`;
      if (!cache.has(id)) { if (cache.size > 12) cache.clear(); const list = CURVES[key][3](); cache.set(id, { list, span: EDL.align.scale(list.map((q) => q[2]), key !== "acc") }); }
      const { list, span } = cache.get(id), [title, unit, digits] = CURVES[key];
      return { title, unit, digits, empty: !span, ...(span || { min: 0, max: 1 }), series: list.map(([s, t, v]) => ({ name: side(s), color: hue(s.role), t, v, offset: s.offset_ms / 1000, hole: 3 * s.step })) };
    }

    /* ---- drawing ---- */
    const tracks = new EDL.Tracks($("rvTracks"), $("rvTip"), {
      seek: (t) => { play(false); seek(t); }, stream: select, segment: (i) => { S.seg = i; S.hand = S.ann.segments[i].hand; tab("label"); refresh(); }, event: (i) => { S.ev = i; tab("label"); refresh(); },
      editStart: () => { S.undo.push(snapshot()); S.redo = []; }, edge: (i, sideName, t) => { S.ann = A.moveEdge(S.ann, i, sideName, t); S.seg = i; paintTracks(); seek(t); }, editEnd: () => { keep(); refresh(); },
    });
    function paintTracks() {
      const { rec, result, ann } = S, end = (s) => R.common(s, s.t[s.t.length - 1]) + (s.step || 0);
      tracks.set({ key: job, duration: rec.duration, sel: S.sel, segment: S.seg, event: S.ev, ann, phases: Object.fromEntries(rules.annotation.phases.map((p) => [p.id, p.zh])), eventZh: (e) => Rep.eventZh(rules, e).replace(/^.*：/, ""), curves: S.curve.map(curve), streams: rec.streams.map((s) => ({ id: s.id, label: s.label, group: (P.GROUPS.find(([k]) => k === s.kind) || ["", s.label])[1], status: result.streams[s.id].status, from: R.common(s, s.t[0]), to: end(s), holes: result.streams[s.id].holes })) });
      $("rvTime").style.setProperty("--need", `${tracks.needed + 36}px`);
    }
    function refresh() {
      const { rec } = S;
      if (!rec) return;
      S.result = EDL.recChecks.run(rec, rules);
      $("rvName").textContent = rec.id; $("rvOrigin").innerHTML = S.meta.origin ? EDL.fmt.tag(S.meta.origin) : EDL.fmt.pill("来源未注明", "warn");
      $("rvStatus").textContent = S.busy || `${rec.duration.toFixed(1)} 秒，${rec.streams.length} 路数据`;
      if (!S.busy && library.ownEpisode(rec.id)) $("rvStatus").insertAdjacentHTML("beforeend", `，<a href="#dataset/${encodeURIComponent(rec.id)}">在数据集里查看</a>`);
      $("rvUndo").disabled = !S.undo.length; $("rvRedo").disabled = !S.redo.length;
      for (const id of ["rvAdd", "rvExportMenu"]) $(id).toggleAttribute("disabled", !!S.busy);
      $("rvMore").disabled = S.how === "sample";
      $("rvStreams").innerHTML = P.streams(S);
      EDL.ui.refill($("rvPanel"), P[S.tab](S));
      wall.paint(Object.fromEntries(rec.streams.map((s) => [s.id, S.result.streams[s.id].status])), S.sel);
      scene.events(S.ann.events); paintTracks();
    }
    const showTab = segmented($("rvTabs"), "tab", (t) => { S.tab = t; refresh(); });
    function tab(t) { S.tab = t; showTab(t); }
    function select(id) { S.sel = S.sel === id && S.tab === "check" ? null : id; refresh(); }

    /* ---- clock ---- */
    function play(on) { if (on && S.rec && S.T >= S.rec.duration - 0.02) S.T = 0; S.playing = on && !!S.rec; $("rvPlay").textContent = S.playing ? "暂停" : "播放"; }
    function seek(t) { S.T = Math.min(S.rec.duration, Math.max(0, t)); }
    /** One frame of the chosen video, or of the first one. */
    function frame(n) {
      if (!S.rec) return;
      play(false);
      const s = S.rec.streams.find((x) => x.id === S.sel && x.kind === "video") || S.rec.streams.find((x) => x.kind === "video");
      if (!s || s.no_table) return seek(S.T + n / 30);
      const i = EDL.align.before(s.t, R.own(s, S.T) + 1e-4), j = Math.min(s.t.length - 1, Math.max(0, i + n));
      seek(R.common(s, s.t[j]) + 1e-5);
    }

    /* ---- export ---- */
    const bundle = () => ({ rec: S.rec, result: S.result, ann: S.ann, rules, meta: S.meta }), name = (x) => `${S.rec.id.replace(/[\\/:*?"<>|]/g, "_")}_${x}`;
    const EXPORT = {
      html: () => EDL.fmt.download(name("quality_report.html"), Rep.html(bundle()), "text/html;charset=utf-8"),
      json: () => EDL.fmt.download(name("quality_report.json"), JSON.stringify(Rep.json(bundle()), null, 1), "application/json"),
      csv: () => EDL.fmt.download(name("checks.csv"), Rep.csv(bundle()), "text/csv;charset=utf-8"),
      ann: () => EDL.fmt.download(name("annotation.json"), JSON.stringify({ ...S.ann, recording_id: S.rec.id }, null, 1), "application/json"),
      aligned: () => EDL.fmt.download(name("aligned_30hz.csv"), Rep.aligned(bundle(), 30), "text/csv;charset=utf-8"),
    };
    /** Hands the recording over to the dataset as an episode. Says what is still missing instead of guessing. */
    function add() {
      const { rec, result, ann, meta } = S, lack = [];
      if (S.busy) return;
      if (!meta.origin) lack.push("数据来源"); if (!ann.task_id) lack.push("对应任务"); if (!ann.outcome) lack.push("任务结果"); if (!ann.behavior) lack.push("行为类型");
      if (lack.length) { tab(lack.length === 1 && lack[0] === "任务结果" ? "label" : ann.outcome && ann.behavior ? "info" : "label"); refresh(); say(`还缺：${lack.join("、")}`, "warn"); return; }
      const again = library.putEpisode(EDL.assetModel.fromRecording(bundle()));
      refresh(); say(again ? "数据集里已有这条录制，已更新" : "已加入数据集", "good");
    }

    /* ---- events ---- */
    const num = (el) => Number(el.value), stream = (el) => S.rec.streams.find((s) => s.id === el.dataset.id);
    const DO = {
      stream: (el) => { S.sel = el.dataset.id; if (S.tab !== "sync") tab("check"); refresh(); }, seek: (el) => { play(false); seek(Number(el.dataset.t)); },
      apply: (el) => edit(() => { const s = stream(el); s.offset_ms = Math.round(s.found.offset_ms); s.confirmed = ""; }), "to-sync": (el) => { S.sel = el.dataset.id; tab("sync"); refresh(); const at = $("rvPanel").querySelector('.sy[aria-current="true"]'); if (at) at.scrollIntoView({ block: "nearest" }); },
      "apply-all": () => edit(() => { const max = rules.checks.find((c) => c.key === "sync").limit; for (const s of S.rec.streams) if (EDL.recChecks.sure(s.found, max) && !s.same_clock) { s.offset_ms = Math.round(s.found.offset_ms); s.confirmed = ""; } }), "clear-offsets": () => edit(() => { for (const s of S.rec.streams) { s.offset_ms = 0; s.confirmed = ""; } }),
      "ok-ask": (el) => { S.ask = { id: el.dataset.id, key: el.dataset.k, by: reviewer(), why: "" }; refresh(); $("rvPanel").querySelector(`form [name="${S.ask.by ? "why" : "by"}"]`).focus(); }, "ok-close": () => { S.ask = null; refresh(); }, "ok-undo": (el) => edit(() => EDL.recChecks.withdraw(stream(el), el.dataset.k)),
      hand: (el) => { S.hand = el.dataset.h; refresh(); }, mark: (el) => mark(el.dataset.p),
      event: (el) => edit(() => { S.ann = A.addEvent(S.ann, { t_s: S.T, class: el.dataset.c, type: el.dataset.y, hand: S.hand }); S.ev = S.ann.events.findIndex((e) => Math.abs(e.t_s - S.T) < 0.006 && e.type === el.dataset.y); }),
      ev: (el) => { S.ev = Number(el.dataset.i); refresh(); }, "ev-del": (el) => edit(() => { S.ann = A.removeEvent(S.ann, Number(el.dataset.i)); S.ev = -1; }),
      "seg-split": () => edit(() => { S.ann = A.split(S.ann, S.seg, S.T); }), "seg-del": () => edit(() => { S.ann = A.removeSegment(S.ann, S.seg); S.seg = -1; }),
    };
    const SET = {
      offset: (el) => edit(() => { const v = num(el); if (!(Math.abs(v) <= 5000)) throw new Error("校正值要在 ±5000 ms 以内"); const s = stream(el); s.offset_ms = v; s.confirmed = ""; }), same: (el) => edit(() => { const s = stream(el); s.same_clock = el.checked; if (el.checked) { s.offset_ms = 0; s.confirmed = ""; } }, true),
      role: (el) => edit(() => { place(stream(el), el.value); wall.names(); }, true),
      confirm: (el) => edit(() => { stream(el).confirmed = el.checked ? S.meta.operator_id || "标注人" : ""; }), outcome: (el) => edit(() => { S.ann = { ...S.ann, outcome: el.value }; }), behavior: (el) => edit(() => { S.ann = { ...S.ann, behavior: el.value }; }),
      "seg-start": (el) => edit(() => { S.ann = A.moveEdge(S.ann, S.seg, "start", num(el)); }), "seg-end": (el) => edit(() => { S.ann = A.moveEdge(S.ann, S.seg, "end", num(el)); }), "seg-phase": (el) => edit(() => { S.ann = A.editSegment(S.ann, S.seg, { phase: el.value }); }), "seg-note": (el) => edit(() => { S.ann = A.editSegment(S.ann, S.seg, { note: el.value }); }),
      "ev-t": (el) => edit(() => { const t = Math.min(S.rec.duration, Math.max(0, num(el))); S.ann = A.editEvent(S.ann, S.ev, { t_s: t }); S.ev = S.ann.events.findIndex((e) => e.t_s === t); }), "ev-hand": (el) => edit(() => { S.ann = A.editEvent(S.ann, S.ev, { hand: el.value }); }), "ev-note": (el) => edit(() => { S.ann = A.editEvent(S.ann, S.ev, { note: el.value }); }),
      task: (el) => edit(() => { S.ann = { ...S.ann, task_id: el.value.trim() }; }), meta: (el) => edit(() => { S.meta[el.dataset.k] = el.value.trim(); }), right: (el) => edit(() => { S.meta[el.dataset.k] = el.checked; }),
    };
    function mark(phase) { edit(() => { S.ann = A.mark(S.ann, S.hand, S.T, phase, S.rec.duration); S.seg = S.ann.segments.findIndex((s) => s.hand === S.hand && s.phase === phase && S.T >= s.start_s - 0.06 && S.T < s.end_s); }); }
    const view = $("view-viewer");
    view.addEventListener("click", (e) => { const el = e.target.closest("[data-do]"); if (el && S.rec && DO[el.dataset.do]) DO[el.dataset.do](el); });
    view.addEventListener("change", (e) => { const el = e.target.closest("[data-do]"); if (el && S.rec && SET[el.dataset.do]) SET[el.dataset.do](el); });
    /* The form for confirming a finding. What was typed is kept outside the page, which is redrawn on every change. */
    view.addEventListener("input", (e) => { if (S.ask && e.target.form) S.ask[e.target.name] = e.target.value; });
    view.addEventListener("submit", (e) => {
      e.preventDefault();
      const { id, key, by, why } = S.ask;
      edit(() => { EDL.recChecks.accept(S.rec.streams.find((s) => s.id === id), S.result.streams[id].rows.find((r) => r.key === key), { by, why, at: new Date().toISOString() }); reviewer(by.trim()); S.ask = null; });
    });
    $("rvOpen").addEventListener("click", () => $("rvFiles").click());
    $("rvFiles").addEventListener("change", (e) => { const f = [...e.target.files]; e.target.value = ""; load(f); });
    $("rvMore").addEventListener("click", () => $("rvMoreFiles").click());
    $("rvMoreFiles").addEventListener("change", (e) => { const f = [...e.target.files]; e.target.value = ""; load(f, "add"); });
    $("rvSample").addEventListener("click", () => sample().catch((e) => say(e.message, "warn")));
    $("rvUndo").addEventListener("click", () => step(S.undo, S.redo)); $("rvRedo").addEventListener("click", () => step(S.redo, S.undo));
    $("rvAdd").addEventListener("click", add);
    $("rvExport").addEventListener("click", (e) => { const b = e.target.closest("button[data-x]"); if (!b || !S.rec) return; $("rvExportMenu").open = false; if (b.dataset.x === "reset") edit(() => restore(S.start), true); else EXPORT[b.dataset.x](); });
    $("rvPlay").addEventListener("click", () => play(!S.playing));
    $("rvBack").addEventListener("click", () => frame(-1)); $("rvNext").addEventListener("click", () => frame(1));
    $("rvSpeed").addEventListener("change", (e) => { S.speed = Number(e.target.value); });
    for (const [i, id] of ["rvCurveA", "rvCurveB"].entries()) { EDL.ui.options($(id), Object.entries(CURVES).map(([k, c]) => [k, c[0]])); $(id).value = S.curve[i]; $(id).addEventListener("change", (e) => { S.curve[i] = e.target.value; if (S.rec) paintTracks(); }); }
    $("rvOverlay").addEventListener("change", (e) => { wall.overlay = e.target.checked; });
    $("rvAll").addEventListener("click", () => { if (S.rec) { tracks.window(0, S.rec.duration); } });
    segmented($("rvCams"), "cam", (v) => scene.view(v));
    view.addEventListener("dragover", (e) => { e.preventDefault(); view.classList.add("over"); });
    view.addEventListener("dragleave", (e) => { if (!view.contains(e.relatedTarget)) view.classList.remove("over"); });
    view.addEventListener("drop", async (e) => { e.preventDefault(); view.classList.remove("over"); load(await dropped(e.dataTransfer)); });
    document.addEventListener("keydown", (e) => {
      if (view.hidden || !S.rec || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.altKey) return;
      const k = e.key, big = e.shiftKey ? 10 : 1;
      if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(k)) { e.preventDefault(); return k.toLowerCase() === "y" || e.shiftKey ? step(S.redo, S.undo) : step(S.undo, S.redo); }
      if (e.ctrlKey || e.metaKey) return;
      if (k === " ") { if (e.target.tagName === "BUTTON" || e.target.tagName === "SUMMARY") return; e.preventDefault(); play(!S.playing); } else if (k === "ArrowLeft") { e.preventDefault(); frame(-big); } else if (k === "ArrowRight") { e.preventDefault(); frame(big); } else if (k === "Home") { e.preventDefault(); play(false); seek(0); } else if (k === "End") { e.preventDefault(); play(false); seek(S.rec.duration); }
      else if (S.tab === "label" && /^[1-9]$/.test(k) && rules.annotation.phases[k - 1]) mark(rules.annotation.phases[k - 1].id);
    });
    return {
      state: S, load, sample, seek, play, tracks, wall,
      open() { if (!S.rec && !S.busy) sample().catch((e) => { S.busy = ""; $("rvStatus").textContent = ""; $("rvEmpty").hidden = false; say(e.message, "warn"); }); else if (S.rec) refresh(); },
      leave() { play(false); if (S.rec) wall.tick(S.T, false, 1); },
      tick(dt) {
        if (!S.rec) return;
        if (S.playing) { S.T += dt * S.speed; if (S.T >= S.rec.duration) { S.T = S.rec.duration; play(false); } }
        wall.tick(S.T, S.playing, S.speed); scene.tick(S.T); tracks.draw(S.T);
        const v = S.rec.streams.find((s) => s.id === S.sel && s.kind === "video"), f = v && !v.no_table && R.frame(v, S.T), ph = ["left", "right"].map((h) => { const q = A.phaseAt(S.ann, h, S.T); return q ? `${{ left: "左手", right: "右手" }[h]}${Rep.phaseZh(rules, q.phase)}` : ""; }).filter(Boolean).join("，");
        $("rvClock").textContent = `${S.T.toFixed(3)} / ${S.rec.duration.toFixed(2)} s`; $("rvPhase").textContent = ph + (f ? `　${v.label}第 ${f.index + 1} 帧` : "");
      },
    };
  };
})();
