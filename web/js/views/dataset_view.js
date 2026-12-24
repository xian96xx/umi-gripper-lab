/* Dataset Builder page: orders with their rules, which episodes fit, what is missing, frozen versions, delivery and settlement. */
(function () {
  "use strict";
  const EDL = (window.EDL = window.EDL || {}), { $, segmented, refill } = EDL.ui, { download } = EDL.fmt, X = EDL.datasetExports, D = EDL.delivery, E = EDL.economics;
  const CSV = "text/csv;charset=utf-8", copy = (x) => JSON.parse(JSON.stringify(x));

  EDL.createDatasetView = function ({ library, desk, cfg, navigate }) {
    const P = EDL.datasetPanels, S = { order: library.orders()[0].order_id, tab: "overview", side: "rules", state: "all", why: "", q: "", more: 300, ep: null }, main = $("dsMain"), left = $("dsLeft"), right = $("dsPanel");
    let timer = 0, target = null;
    const say = (text, tone) => { const b = $("dsSay"); b.textContent = text; b.className = `cad-say ${tone || ""}`; b.hidden = false; clearTimeout(timer); timer = setTimeout(() => { b.hidden = true; }, tone === "warn" ? 7000 : 3200); };
    const order = () => library.orders().find((o) => o.order_id === S.order), result = () => desk.results().get(S.order), byId = () => new Map(library.episodes().map((e) => [e.episode_id, e])), dataset = (id) => library.datasets().find((d) => d.dataset_id === id), delivery = (id) => library.deliveries().find((d) => d.dataset_id === id);

    function draw() {
      if (!order()) S.order = library.orders()[0].order_id;
      const o = order(), r = result(), can = library.can(), eps = library.episodes(), kinds = [...new Set(eps.map((e) => e.origin))].filter(Boolean).sort();
      $("dsName").value = library.project().name; $("dsOrigin").innerHTML = kinds.map(EDL.fmt.tag).join(""); $("dsStatus").textContent = `${eps.length} 条记录${library.storageFull() ? "。浏览器存不下了，请先导出项目文件" : ""}`;
      $("dsUndo").disabled = !can.undo; $("dsRedo").disabled = !can.redo;
      refill(left, P.left(S, desk, library));
      refill(main, S.tab === "overview" ? P.overview(S, r, desk, library, cfg) : S.tab === "episodes" ? P.episodes(S, r, desk, library) : S.tab === "collect" ? P.collect(S, r, desk, cfg) : P.versions(S, r, desk, library));
      refill(right, S.side === "rules" ? P.rules(o, library, cfg) : S.side === "prices" ? P.prices(o, r, library) : S.side === "costs" ? P.costs(library, cfg) : P.one(eps.find((e) => e.episode_id === S.ep), r, library));
    }
    const edit = (f) => library.setOrders(library.orders().map((o) => { if (o.order_id !== S.order) return o; const x = copy(o); f(x); return x; }));

    /** A number or text of the right-hand side. Percent fields are shown as 0–100 and stored as shares. */
    function set(k, raw) {
      const [group, key] = k.split(/\.(.*)/s), n = Number(raw);
      if (k === "name" || k === "customer") { edit((o) => { o[k] = raw.trim() || o[k]; }); return; }
      if (raw === "" || !Number.isFinite(n) || n < 0 || (k === "target_hours" && n <= 0)) { say("请填一个不小于 0 的数", "warn"); draw(); return; }
      if (group === "cost") { library.setCost({ ...library.cost(), [key]: n }); return; }
      edit((o) => {
        const s = o.settlement, t = s.tiers[0] || { over_hours: 0, rate: 1 };
        if (group === "domains") { if (n) o.domains[key] = n / 100; else delete o.domains[key]; }
        else if (group === "caps") o.caps[key] = n / 100;
        else if (group === "tier") { t[key] = key === "rate" ? n / 100 : n; s.tiers = t.rate === 1 ? (t.over_hours ? [t] : []) : [t]; }
        else if (group === "settlement") { const [a, b] = key.split("."); if (a === "difficulty") { if (n === 1) delete s.difficulty[b]; else s.difficulty[b] = n; } else if (a === "addons") { if (n) s.addons[b] = n / 100; else delete s.addons[b]; } else s[a] = n; }
        else o[k] = n;
      });
    }
    const newId = () => { let i = library.orders().length + 1; while (library.orders().some((o) => o.order_id === `ORDER-${i}`)) i += 1; return `ORDER-${i}`; };
    const decide = (id, results, origin) => library.putDelivery(D.decide(delivery(id), dataset(id), results, origin, Date.now()));

    const DO = {
      order(d) { S.order = d.id; S.why = S.q = ""; draw(); main.scrollTop = 0; },
      "order-new"() { const id = newId(), base = copy(cfg.orders[0]), domains = [...new Set(library.tasks().map((t) => t.domain).filter(Boolean))]; Object.assign(base, { order_id: id, name: "新订单", customer: "客户名称", target_hours: 1, domains: { [domains[0] || "家庭"]: 1 }, caps: {}, modalities: ["ego_video"], tolerate: [], settlement: { price_per_hour: 1000, difficulty: {}, recovery: 1, addons: {}, tiers: [], holdback_pct: 0 } }); S.order = id; library.setOrders([...library.orders(), base]); side("rules"); say("已新建，请在右侧填写要求"); },
      "order-copy"() { const id = newId(), o = copy(order()); o.order_id = id; o.name += "（副本）"; S.order = id; library.setOrders([...library.orders(), o]); },
      "order-up"() { const l = [...library.orders()], i = l.findIndex((o) => o.order_id === S.order); if (i > 0) { [l[i - 1], l[i]] = [l[i], l[i - 1]]; library.setOrders(l); } },
      "order-drop"() { const o = order(); if (library.datasets().some((d) => d.order_id === o.order_id)) { say("这个订单已经有冻结的版本，不能删除", "warn"); return; } const l = library.orders().filter((x) => x !== o); S.order = l[0].order_id; library.setOrders(l); say(`已删除“${o.name}”，可以撤销`); },
      why(d) { S.why = d.k; S.q = ""; S.state = "all"; S.more = 300; tab("episodes"); }, state(d) { S.state = d.k; S.why = ""; S.more = 300; draw(); main.scrollTop = 0; }, more() { S.more += 300; draw(); },
      episode(d) { S.ep = d.id; for (const r of main.querySelectorAll("tr[data-id]")) r.setAttribute("aria-selected", String(r.dataset.id === S.ep)); side("one"); },
      task(d) { navigate(`tasks/${encodeURIComponent(d.id)}`); }, replay() { navigate("viewer"); },
      "episode-drop"(d) { library.removeEpisode(d.id); S.ep = null; say(`已移除 ${d.id}，可以撤销`); },
      freeze() { const o = order(), ds = D.freeze(o, result().chosen, library.datasets(), Date.now()); library.addDataset(ds); say(`已冻结 ${ds.dataset_id}：${ds.rows.length} 条，${ds.hours.toFixed(2)} 小时`, "good"); },
      "version-drop"(d) { library.removeDataset(d.id); say(`已删除 ${d.id}，可以撤销`); },
      send(d) { library.putDelivery(D.send(dataset(d.id), Date.now())); say("已登记交付。这里只做记录，不会把数据发出去"); },
      "x-form"(d) { download(`${d.id}_acceptance.csv`, D.resultsCsv(dataset(d.id)), CSV); },
      answer(d) { target = d.id; $("dsAnswer").click(); },
      "answer-demo"(d) { decide(d.id, D.sampleResults(dataset(d.id)), "Synthetic"); say("已填入示例结果（Synthetic）"); },
      "x-manifest"(d) { const ds = dataset(d.id); download(`${d.id}.json`, JSON.stringify(X.manifest(ds, { project: library.project(), tasks: library.tasks(), byId: byId(), deliveries: library.deliveries(), now: Date.now() }), null, 1), "application/json"); },
      "x-episodes"(d) { const ds = dataset(d.id), r = desk.results().get(ds.order_id); download(`${d.id}_episodes.csv`, X.episodeCsv(r, library.task, new Set(ds.rows.map((x) => x[0]))), CSV); },
      "x-report"(d) { const ds = dataset(d.id), dl = delivery(d.id), by = byId(), pick = (ok) => ds.rows.filter((x) => dl.results[x[0]] && dl.results[x[0]].ok === ok).map((x) => by.get(x[0])).filter(Boolean), accepted = pick(true); download(`${d.id}_acceptance.html`, X.acceptanceHtml({ project: library.project(), dataset: ds, delivery: dl, accepted, refused: pick(false), money: E.settle(accepted, ds.rules, library.task), waiting: D.waiting(dl, ds), task: library.task, now: Date.now() }), "text/html"); },
      "x-plan"() { download(`${S.order}_collection_plan.csv`, X.planCsv(desk.plan(S.order), order()), CSV); },
    };
    const EXPORT = {
      tables: () => download("project_tables.json", JSON.stringify({ schema: "edl-tables/1", exported_at: new Date().toISOString(), links: X.LINKS, ...X.tables({ project: library.project(), orders: library.orders(), tasks: library.tasks(), episodes: library.episodes(), datasets: library.datasets(), deliveries: library.deliveries() }) }), "application/json"),
      episodes: () => download(`${S.order}_episodes.csv`, X.episodeCsv(result(), library.task), CSV), plan: () => DO["x-plan"](),
      project: () => download("embodied_data_project.json", JSON.stringify(library.dump(), null, 1), "application/json"), open: () => $("dsProject").click(),
      reset() { library.reset(); S.order = library.orders()[0].order_id; draw(); say("已恢复示例项目，可以撤销"); },
    };

    const showTab = segmented($("dsTabs"), "tab", (v) => { S.tab = v; draw(); main.scrollTop = 0; }), showSide = segmented($("dsSide"), "tab", (v) => { S.side = v; draw(); right.scrollTop = 0; });
    const tab = (v) => { S.tab = v; showTab(v); draw(); main.scrollTop = 0; }, side = (v) => { S.side = v; showSide(v); draw(); };
    const root = $("view-dataset");
    root.addEventListener("click", (e) => { const b = e.target.closest("[data-do]"); if (b && DO[b.dataset.do] && !["INPUT", "SELECT"].includes(b.tagName)) DO[b.dataset.do](b.dataset); });
    root.addEventListener("change", (e) => {
      const el = e.target, { k, v } = el.dataset;
      if (el.dataset.do === "set") setTimeout(() => set(k, el.value), 0);                                      // after the focus has moved on
      else if (el.dataset.do === "toggle") edit((o) => { o[k] = (o[k] || []).filter((x) => x !== v).concat(el.checked ? [v] : []); });
      else if (el.dataset.do === "licence") edit((o) => { o.licence[k] = el.checked; });
      else if (el.id === "dsWhy") { S.why = el.value; S.state = "all"; S.more = 300; draw(); }
      else if (el.id === "dsName") library.setProject({ name: el.value.trim() || library.project().name });
    });
    main.addEventListener("input", (e) => { if (e.target.id === "dsQ") { S.q = e.target.value.trim(); S.more = 300; draw(); } });
    $("dsAnswer").addEventListener("change", async (e) => { const f = e.target.files[0]; e.target.value = ""; if (!f) return; try { const { results, notes } = D.readResults(await f.text(), dataset(target)); if (!Object.keys(results).length) throw new Error(`没有读到可用的结果。${notes.join("；")}`); decide(target, { ...delivery(target).results, ...results }, "Measured"); say(`读入 ${Object.keys(results).length} 条结果。${notes.join("；")}`, notes.length ? "warn" : "good"); } catch (x) { say(x.message, "warn"); } });
    $("dsProject").addEventListener("change", async (e) => { const f = e.target.files[0]; e.target.value = ""; if (!f) return; try { library.restore(JSON.parse(await f.text())); S.order = library.orders()[0].order_id; draw(); say("项目已打开，可以撤销", "good"); } catch (x) { say(x instanceof SyntaxError ? "文件不是 JSON 格式" : x.message, "warn"); } });
    $("dsExport").addEventListener("click", (e) => { const b = e.target.closest("[data-x]"); if (b) { $("dsMenu").open = false; EXPORT[b.dataset.x](); } });
    $("dsUndo").addEventListener("click", () => library.undo()); $("dsRedo").addEventListener("click", () => library.redo());
    document.addEventListener("keydown", (e) => { if (root.hidden || !(e.ctrlKey || e.metaKey) || /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return; const k = e.key.toLowerCase(); if (k === "z" || k === "y") { e.preventDefault(); if (k === "y" || e.shiftKey) library.redo(); else library.undo(); } });
    library.on(() => { if (!root.hidden) draw(); });
    return { state: S, draw, open(id) { if (id && library.episodes().some((e) => e.episode_id === id)) { S.ep = id; const o = library.orders().find((x) => desk.results().get(x.order_id).rows.has(id)); if (o) S.order = o.order_id; S.q = id; S.state = "all"; S.why = ""; S.tab = "episodes"; showTab("episodes"); S.side = "one"; showSide("one"); } draw(); }, tick() {} };
  };
})();
