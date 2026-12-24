/* Task Studio page: import a task list, filter it, see what is covered, find duplicates, decide what to collect first. */
(function () {
  "use strict";
  const EDL = (window.EDL = window.EDL || {}), { $, segmented, refill } = EDL.ui, { download } = EDL.fmt, T = EDL.taskTable;

  EDL.createTasksView = function ({ library, desk, cfg, navigate }) {
    const P = EDL.tasksPanels, A = desk.A, read = T.vocabulary(cfg), blank = "未填写", or = (v) => (v == null || v === "" ? blank : String(v));
    const state = (t) => { const s = desk.stats().get(t.task_id); return !s.target ? "没有目标" : !s.gap ? "已采够" : s.collected ? "采集中" : "没采过"; };
    /** Everything the list can be filtered by. */
    const FACETS = [["domain", "领域", (t) => [or(t.domain)]], ["place", "场景", (t) => [A.sceneOf(t)], (v) => v.replace("/", " · ")], ["state", "进度", (t) => [state(t)]], ["type", "交互类型", A.types, A.typeZh], ["objects", "物体类别", (t) => t.objects], ["properties", "物理属性", (t) => t.properties], ["skills", "技能", (t) => t.skills], ["capture", "采集方式", (t) => t.capture], ["difficulty", "难度", (t) => [or(t.difficulty)]]].map(([key, zh, of, name]) => ({ key, zh, of, name: name || ((v) => v) }));
    const S = { tab: "list", sel: null, q: "", pick: Object.fromEntries(FACETS.map((f) => [f.key, new Set()])), open: new Set(["domain", "place", "state", "type", "d-base"]), sort: { key: "task_id", dir: 1 }, metric: "tasks", limit: cfg.duplicate.threshold, hours: 3, pending: null };
    const main = $("tsMain"), side = $("tsFilters"), detail = $("tsDetail");
    let timer = 0, sim = null;
    const say = (text, tone) => { const b = $("tsSay"); b.textContent = text; b.className = `cad-say ${tone || ""}`; b.hidden = false; clearTimeout(timer); timer = setTimeout(() => { b.hidden = true; }, tone === "warn" ? 7000 : 3200); };

    const words = (t) => `${t.task_id} ${t.name} ${t.description}`.toLowerCase();
    const passes = (t, but) => (!S.q || words(t).includes(S.q.toLowerCase())) && FACETS.every((f) => f.key === but || !S.pick[f.key].size || f.of(t).some((v) => S.pick[f.key].has(v)));
    const shown = () => library.tasks().filter((t) => passes(t));
    function facets() {
      const all = library.tasks();
      return FACETS.map((f) => { const n = new Map(all.flatMap((t) => f.of(t)).map((v) => [v, 0])); for (const v of S.pick[f.key]) if (!n.has(v)) n.set(v, 0); for (const t of all) if (passes(t, f.key)) for (const v of new Set(f.of(t))) n.set(v, n.get(v) + 1); return { ...f, values: [...n].map(([id, c]) => ({ id, zh: f.name(id), n: c })).sort((a, b) => (f.key === "difficulty" || f.key === "place" ? (a.id < b.id ? -1 : 1) : b.n - a.n || (a.id < b.id ? -1 : 1))) }; });
    }
    const VALUE = { scene: (t) => A.sceneOf(t), actions: (t) => t.actions.length, collected: (t) => desk.stats().get(t.task_id).collected, qualified: (t) => { const s = desk.stats().get(t.task_id); return s.target ? s.qualified / s.target : -1; }, gap: (t) => desk.stats().get(t.task_id).gap, score: (t) => desk.score().get(t.task_id).score };
    function sorted(list) { const f = VALUE[S.sort.key] || ((t) => (t[S.sort.key] == null ? -1 : t[S.sort.key])); return [...list].sort((a, b) => { const x = f(a), y = f(b); return (x < y ? -1 : x > y ? 1 : a.task_id < b.task_id ? -1 : 1) * (x === y ? 1 : S.sort.dir); }); }

    /* ---- drawing ---- */
    function head() {
      const own = library.ownTasks(), n = library.tasks().length, can = library.can();
      $("tsName").textContent = own ? "我的任务清单" : "示例任务清单"; $("tsOrigin").innerHTML = own ? "" : EDL.fmt.tag("Synthetic");
      $("tsStatus").textContent = `${n} 个任务${shown().length < n ? `，筛选出 ${shown().length} 个` : ""}${library.storageFull() ? "。浏览器存不下了，请先导出" : ""}`;
      $("tsUndo").disabled = !can.undo; $("tsRedo").disabled = !can.redo;
    }
    function center() {
      const rows = shown();
      if (S.pending) main.innerHTML = P.preview(S.pending);
      else if (S.tab === "list") main.innerHTML = P.list(S, sorted(rows), desk);
      else if (S.tab === "cover") main.innerHTML = rows.length ? P.cover(S, rows, desk, cfg) : P.list(S, rows, desk);
      else if (S.tab === "order") main.innerHTML = P.order(S, desk.ranking().filter((x) => passes(x.task)), desk, cfg);
      else { main.innerHTML = P.alike(S, A.duplicates(rows, S.limit), desk, library, cfg); similarity(rows); }
    }
    function draw(keep) {
      const at = main.scrollTop;
      if (S.sel && !library.task(S.sel)) S.sel = null;
      if (!S.sel && library.tasks().length) S.sel = library.tasks()[0].task_id;
      refill(side, P.filters(S, facets()));
      head(); center(); right(); main.scrollTop = keep === false ? 0 : at;
    }
    const right = () => refill(detail, P.detail(S, library.task(S.sel), desk, library, cfg));

    /** Every task against every other. Rows are ordered so that similar tasks touch. */
    function similarity(rows) {
      const list = rows.filter((t) => t.actions.length).slice(0, 220), cv = $("tsSim");
      if (list.length < 2) { cv.hidden = true; return; }
      const raw = list.map((a) => list.map((b) => A.similarity(a.actions, b.actions))), order = A.chain(list, raw), n = list.length, room = Math.max(320, main.clientWidth - 26), names = Math.min(190, room * 0.3), size = Math.max(3, Math.min(15, Math.floor((room - names) / n))), css = getComputedStyle(document.documentElement), ink = css.getPropertyValue("--text"), dim = css.getPropertyValue("--text-2"), accent = css.getPropertyValue("--accent"), dpr = window.devicePixelRatio || 1;
      sim = { list: order.map((i) => list[i]), raw: order.map((i) => order.map((j) => raw[i][j])), size, left: names, pick: sim && sim.pick };
      cv.width = Math.round((names + n * size) * dpr); cv.height = Math.round(n * size * dpr); cv.style.width = `${names + n * size}px`; cv.style.height = `${n * size}px`;
      const g = cv.getContext("2d"); g.scale(dpr, dpr); g.textBaseline = "middle"; g.font = `11px ${css.getPropertyValue("--font-ui")}`;
      sim.list.forEach((t, i) => {
        if (size >= 11) { g.fillStyle = t.task_id === S.sel ? accent : dim; let s = t.name; while (g.measureText(s).width > names - 8) s = s.slice(0, -1); g.fillText(s, 0, (i + 0.5) * size); }
        for (let j = 0; j < n; j++) { const v = sim.raw[i][j]; if (v <= 0.02) continue; g.globalAlpha = i === j ? 0.15 : v * v; g.fillStyle = accent; g.fillRect(names + j * size, i * size, size - 1, size - 1); }
        g.globalAlpha = 1;
      });
      if (sim.pick) { const [i, j] = sim.pick.map((id) => sim.list.findIndex((t) => t.task_id === id)); if (i >= 0 && j >= 0) { g.strokeStyle = ink; g.lineWidth = 1.5; g.strokeRect(names + j * size - 0.5, i * size - 0.5, size, size); below(sim.list[i], sim.list[j], sim.raw[i][j]); } }
    }
    const below = (a, b, v) => { $("tsSimPair").innerHTML = `<h3 class="ts-h">${EDL.fmt.esc(a.name)} 和 ${EDL.fmt.esc(b.name)}<span class="dim">相似度 ${v.toFixed(2)}</span></h3>${P.lined(a, b, desk)}<p class="hint pad">浅色是同一交互类型的不同动作，深色是不同类型，空格是一方没有这个动作。</p>`; };
    function overSim(e) {
      if (!sim) return null;
      const b = $("tsSim").getBoundingClientRect(), i = Math.floor((e.clientY - b.top) / sim.size), j = Math.floor((e.clientX - b.left - sim.left) / sim.size);
      return i >= 0 && j >= 0 && i < sim.list.length && j < sim.list.length ? { i, j, a: sim.list[i], b: sim.list[j], v: sim.raw[i][j], x: e.clientX - b.left, y: e.clientY - b.top } : null;
    }

    /* ---- actions ---- */
    const change = (id, f) => library.setTasks(library.tasks().map((t) => (t.task_id === id ? f({ ...t }) : t)));
    function field(el) {
      const f = T.FIELDS.find((x) => x.id === el.dataset.f), v = el.value.trim(), id = S.sel;
      if (f.id === "task_id") { if (!v || (v !== id && library.task(v))) { say(v ? `编号 ${v} 已经有了` : "编号不能为空", "warn"); right(); return; } S.sel = v; }
      const n = v === "" ? null : Number(v);
      if (["seconds", "count", "level"].includes(f.kind) && n != null && (!Number.isFinite(n) || n < 0 || (f.kind === "level" && (n < 1 || n > 5)))) { say(`${f.zh}不能是 ${v}`, "warn"); right(); return; }
      change(id, (t) => { t[f.id] = f.kind === "text" ? v : f.kind === "list" ? [...new Set(T.split(v))] : f.kind === "actions" ? T.split(v).map((w) => read(w) || w) : f.kind === "seconds" ? n : n == null ? null : Math.round(n); return t; });
    }
    function fresh(from) {
      const taken = new Set(library.tasks().map((t) => t.task_id)), code = ((cfg.domains.find((d) => d.id === (from && from.domain)) || { code: "TSK" }).code); let n = 1; while (taken.has(`${code}-N${String(n).padStart(2, "0")}`)) n += 1;
      const base = from || Object.fromEntries(T.FIELDS.map((f) => [f.id, ["list", "actions"].includes(f.kind) ? [] : f.kind === "text" ? "" : null])), t = { ...base, task_id: `${code}-N${String(n).padStart(2, "0")}`, name: from ? `${from.name}（副本）` : "新任务", collected: null, qualified: null };
      S.sel = t.task_id; library.setTasks([...library.tasks(), t]); say(from ? "已复制，可以在右侧修改" : "已新建，请在右侧填写");
    }
    const DO = {
      clear() { S.q = ""; for (const k of Object.keys(S.pick)) S.pick[k].clear(); draw(false); },
      filter(d) { const s = S.pick[d.k]; if (s.has(d.v)) s.delete(d.v); else s.add(d.v); draw(false); },
      pick(d) { S.sel = d.id; if (main.contains(document.activeElement) || S.tab !== "alike") { for (const r of main.querySelectorAll("tr[data-id]")) r.setAttribute("aria-selected", String(r.dataset.id === S.sel)); } right(); },
      sort(d) { S.sort = { key: d.k, dir: S.sort.key === d.k ? -S.sort.dir : ["collected", "gap", "score"].includes(d.k) ? -1 : 1 }; center(); },
      metric(d) { S.metric = d.m; center(); },
      cell(d) { for (const [k, v] of [[d.rk, d.r], [d.ck, d.c]]) { S.pick[k].clear(); S.pick[k].add(v); S.open.add(k); } tab("list"); draw(false); },
      join(d) { const a = library.task(d.a), b = library.task(d.b); if (!a || !b) return; library.joinTasks(d.a, d.b, Math.max(a.target || 0, b.target || 0) || null); S.sel = d.a; say(`${d.b} 已并入 ${d.a}，可以用 Ctrl+Z 撤销`, "good"); },
      apart(d) { library.keepApart(d.a, d.b, !!d.on); },
      "weight-reset"() { library.setWeights(null); },
      copy() { fresh(library.task(S.sel)); },
      drop() { const t = library.task(S.sel), n = library.episodes().filter((e) => e.task_id === t.task_id).length; S.sel = null; library.setTasks(library.tasks().filter((x) => x !== t)); say(`已删除“${t.name}”${n ? `，它的 ${n} 条数据变成没有登记任务` : ""}。可以撤销`, n ? "warn" : ""); },
      "import-merge"() { const { joined, read: r } = S.pending; S.pending = null; S.sel = r.tasks[0].task_id; library.setTasks(joined.tasks); say(`新增 ${joined.added.length} 个，更新 ${joined.changed.length} 个`, "good"); },
      "import-replace"() { const { read: r } = S.pending; S.pending = null; S.sel = r.tasks[0].task_id; library.setTasks(r.tasks); say(`已换成导入的 ${r.tasks.length} 个任务`, "good"); },
      "import-cancel"() { S.pending = null; draw(); },
    };
    async function take(file) {
      try { const r = await T.fromFile(file.name, await file.arrayBuffer(), cfg); S.pending = { name: file.name, read: r, joined: T.merge(library.tasks(), r.tasks), zh: (t) => t.actions.map(A.actionZh).join(" ") }; draw(false); } catch (e) { say(`读取失败：${e.message}`, "warn"); }
    }
    const EXPORT = {
      csv: () => download("tasks.csv", T.csv(library.tasks(), (t) => desk.stats().get(t.task_id)), "text/csv;charset=utf-8"),
      json: () => download("tasks.json", JSON.stringify({ schema: "edl-tasks/1", tasks: library.tasks() }, null, 1), "application/json"),
      template: () => download("task_template.csv", T.template(library.sampleTasks()[0]), "text/csv;charset=utf-8"),
      plan: () => download("collection_order.csv", EDL.fmt.csv([["次序", "任务编号", "任务", "领域", "场景", "分数（0–100）", "缺口（条）", "预计合格率（Estimated）", "要录条数（Estimated）", "预计时长 h（Estimated）", "说明"], ...desk.ranking().filter((x) => x.stats.gap && passes(x.task)).map((x, i) => [i + 1, x.task.task_id, x.task.name, x.task.domain, x.task.scene, Math.round(100 * x.score), x.stats.gap, Number(x.stats.pass.toFixed(3)), x.stats.more, Number(x.stats.more_h.toFixed(2)), x.need])]), "text/csv;charset=utf-8"),
      reset() { library.resetTasks(); S.sel = null; draw(false); say("已恢复示例任务，可以撤销"); },
    };

    /* ---- events ---- */
    const tab = segmented($("tsTabs"), "tab", (v) => { S.tab = v; S.pending = null; center(); main.scrollTop = 0; });
    const go = (v) => { S.tab = v; tab(v); };
    DO.cell = ((f) => (d) => { go("list"); f(d); })(DO.cell);
    $("view-tasks").addEventListener("click", (e) => { const b = e.target.closest("[data-do]"); if (b && DO[b.dataset.do] && !["INPUT", "TEXTAREA", "SELECT"].includes(b.tagName)) DO[b.dataset.do](b.dataset); });
    $("view-tasks").addEventListener("change", (e) => { const el = e.target; if (el.dataset.do === "field") setTimeout(() => field(el), 0); else if (el.dataset.do === "weight") library.setWeights({ ...desk.weights(), [el.dataset.k]: Number(el.value) / 100 }); else if (el.id === "tsHours") { S.hours = Math.max(0.1, Number(el.value) || 1); center(); } else if (el.id === "tsLimit") { S.limit = Number(el.value); center(); } });
    $("view-tasks").addEventListener("toggle", (e) => { const k = e.target.dataset && e.target.dataset.k; if (k) { if (e.target.open) S.open.add(k); else S.open.delete(k); } }, true);
    side.addEventListener("input", (e) => { if (e.target.id === "tsQ") { S.q = e.target.value.trim(); draw(false); } });
    main.addEventListener("mousemove", (e) => { const tip = $("tsSimTip"); if (!tip) return; const h = e.target.id === "tsSim" ? overSim(e) : null; tip.hidden = !h; if (h) { tip.textContent = `${h.a.name} 和 ${h.b.name}：${h.v.toFixed(2)}`; tip.style.left = `${Math.min(h.x + 14, main.clientWidth - 330)}px`; tip.style.top = `${h.y + 14}px`; } });
    main.addEventListener("click", (e) => { const h = e.target.id === "tsSim" ? overSim(e) : null; if (h && h.i !== h.j) { sim.pick = [h.a.task_id, h.b.task_id]; S.sel = h.a.task_id; right(); similarity(shown()); } });
    $("tsImport").addEventListener("click", () => $("tsFile").click());
    $("tsFile").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) take(f); });
    $("view-tasks").addEventListener("dragover", (e) => e.preventDefault());
    $("view-tasks").addEventListener("drop", (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) take(e.dataTransfer.files[0]); });
    $("tsAdd").addEventListener("click", () => fresh(null));
    $("tsExport").addEventListener("click", (e) => { const b = e.target.closest("[data-x]"); if (b) { $("tsMenu").open = false; EXPORT[b.dataset.x](); } });
    $("tsUndo").addEventListener("click", () => library.undo()); $("tsRedo").addEventListener("click", () => library.redo());
    document.addEventListener("keydown", (e) => { if ($("view-tasks").hidden || !(e.ctrlKey || e.metaKey) || /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return; const k = e.key.toLowerCase(); if (k === "z" || k === "y") { e.preventDefault(); if (k === "y" || e.shiftKey) library.redo(); else library.undo(); } });
    window.addEventListener("resize", () => { if (!$("view-tasks").hidden && S.tab === "alike") similarity(shown()); });
    library.on(() => { if (!$("view-tasks").hidden) draw(); });
    new MutationObserver(() => { if (!$("view-tasks").hidden && S.tab === "alike") similarity(shown()); }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return { state: S, take, open(id) { if (id && library.task(id)) { S.sel = id; go("list"); } draw(); }, tick() {} };
  };
})();
