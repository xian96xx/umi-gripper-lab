/* Entry point: theme, page routing, one frame loop. Everything else lives under js/.
 * It runs as soon as the scripts of the front page are there, so that page opens first; the scripts of the others are loaded from here.
 * A page that is opened before its files arrived says so and opens as soon as they are there. */
(function () {
  "use strict";
  const EDL = window.EDL, root = document.documentElement, THEME = "umi_lab_theme_v5", $ = (id) => document.getElementById(id);

  function theme(mode) { root.dataset.theme = mode; $("themeBtn").textContent = mode === "dark" ? "浅色" : "深色"; }
  let saved = null;
  try { saved = localStorage.getItem(THEME); } catch (_) { /* storage blocked */ }
  theme(saved || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  $("themeBtn").addEventListener("click", () => { const m = root.dataset.theme === "dark" ? "light" : "dark"; theme(m); try { localStorage.setItem(THEME, m); } catch (_) { /* storage blocked */ } });

  function fatal(text) { $("wait").hidden = true; $("fatal").hidden = false; $("fatal").textContent = text; }
  const a3d = window.UMI_ASSETS_3D, lab = window.UMI_LAB;
  if (!a3d || !lab || !window.THREE || !EDL || !EDL.createLiveView) return fatal("有文件没有加载成功。请刷新页面再试一次；在本机打开时，先运行 python scripts/build_web.py 生成数据文件。");

  const navigate = (hash) => { location.hash = hash; }, views = (EDL.views = {}), pages = {};
  /** The task library, the recordings and what the orders can deliver: shared by three pages and the demo, built when the first of them opens. */
  let shared = null;
  const common = () => shared || (shared = (() => {
    const { sample, task_rules: taskRules, dataset_rules: datasetRules, recording_checks: recordingRules } = window.UMI_LIBRARY, tasks = EDL.taskTable.fromCsv(sample.tasks_csv, taskRules).tasks;
    const library = (EDL.library = EDL.createLibrary({ sample: { tasks, ledger: sample.ledger, rules: datasetRules }, storage: EDL.storage }));
    return { library, desk: EDL.createDesk({ library, taskRules, datasetRules }), taskRules, datasetRules, recordingRules };
  })());

  /** needs: the module that makes the page (index.html lists it after everything it uses) and the data it reads. */
  const page = (name, needs, make) => { pages[name] = { needs, make }; };
  page("quality", ["createQualityView"], () => EDL.createQualityView({ root: $("view-quality"), batches: lab.batches, gates: lab.gates, orders: lab.orders, productMetrics: lab.product_metrics, navigate }));
  page("tasks", ["createTasksView", "UMI_LIBRARY"], () => { const { library, desk, taskRules } = common(); return EDL.createTasksView({ library, desk, cfg: taskRules, navigate }); });
  page("dataset", ["createDatasetView", "UMI_LIBRARY"], () => { const { library, desk, datasetRules, recordingRules } = common(); return EDL.createDatasetView({ library, desk, cfg: { ...datasetRules, problems: recordingRules.problems }, navigate }); });
  try {
    const gl = EDL.createGL(a3d), factory = EDL.objectFactory(a3d);
    page("live", ["createLiveView"], () => EDL.createLiveView({ gl, a3d, factory, gates: lab.gates }));
    page("physics", ["createPhysicsView", "UMI_PHYSICS"], () => EDL.createPhysicsView({ gl, a3d, factory, batches: lab.batches, physics: window.UMI_PHYSICS, gates: lab.gates, navigate }));
    page("designer", ["createDesignerView", "UMI_CAPTURE", "UMI_HUMAN"], () => EDL.createDesignerView({ gl, a3d, human: window.UMI_HUMAN, config: window.UMI_CAPTURE, navigate }));
    page("viewer", ["createViewerView", "UMI_LIBRARY"], () => { const { library, recordingRules } = common(); return EDL.createViewerView({ gl, a3d, rules: recordingRules, library, navigate }); });
    page("assets", ["createAssetsView"], () => EDL.createAssetsView({ gl, a3d, factory, spawn: (id) => { navigate("live"); show("live"); views.live.spawn(id); } }));
  } catch (e) { fatal(`这台设备打不开 3D 画面（${e.message}）。质量中心仍可使用。`); }

  /* ---- files that are still on their way ---- */
  const DATA = { UMI_PHYSICS: "physics_data.js", UMI_HUMAN: "human_data.js" };           // big, and read by one page each: loaded when that page opens
  const there = (names) => names.every((n) => (n.startsWith("UMI_") ? window : EDL)[n]), failed = (file) => fatal(`${file} 没有下载成功，有的页面可能打不开。请刷新页面再试一次。`);
  let waiting = [];
  /** look: only see whether it is there by now. Data is asked for when a page is opened, not each time another file arrives: one that fails would be asked for again and again. */
  function when(names, then, look) {
    if (there(names)) return then();
    waiting.push([names, then]);
    if (!look) for (const n of names) if (DATA[n] && !window[n]) EDL.load(DATA[n]).catch(() => failed(DATA[n]));
  }
  // "load" and "error" of a script do not bubble, but they can be caught on the way down
  document.addEventListener("load", () => { const now = waiting; waiting = []; for (const w of now) when(...w, true); }, true);
  document.addEventListener("error", (e) => { if (e.target.tagName === "SCRIPT" && document.body.contains(e.target)) failed(e.target.getAttribute("src").split("?")[0]); }, true);

  let active = null, args = [];
  function show(name, ...rest) {
    if (!pages[name]) name = "quality";
    const moved = active !== name;
    if (active && moved && views[active] && views[active].leave) views[active].leave();
    for (const a of document.querySelectorAll(".views a")) if (a.dataset.view === name) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    const link = document.querySelector('.views a[aria-current="page"]'), bar = link.closest(".topbar"), r = link.getBoundingClientRect();
    if (r.left < 0 || r.right > bar.clientWidth) bar.scrollLeft += r.left - 12;                // a narrow window: the name of the open page stays in view
    active = name; args = rest;
    if (moved) window.scrollTo(0, 0);
    const ready = !!views[name] || there(pages[name].needs);
    $("wait").hidden = ready;
    for (const v of document.querySelectorAll(".view")) v.hidden = !ready || v.id !== `view-${name}`;
    if (ready) open(); else when(pages[name].needs, () => { if (active === name) show(name, ...args); });
  }
  function open() {
    if (!views[active]) try { views[active] = pages[active].make(); } catch (e) { fatal(`这个页面没能打开（${e.message}）。请刷新页面再试一次。`); throw e; }
    if (views[active].open) views[active].open(...args);
  }
  /** The scripts that index.html lists with type="later". A browser asks for everything at once and shares the line between them, so the front page would wait for all. */
  async function turn(n) {
    const list = [...document.querySelectorAll(`script[type="later"][data-turn="${n}"]`)].map((old) => { const s = document.createElement("script"); s.async = false; s.src = old.dataset.src; old.replaceWith(s); return s; });
    await new Promise((done) => { const last = list[list.length - 1]; last.addEventListener("load", done); last.addEventListener("error", done); });
  }

  const SAMPLE = "sample_recording.js", AHEAD = [SAMPLE, ...["ego", "exo", "left_wrist", "right_wrist"].map((x) => `sample_recording_${x}.js`), ...Object.values(DATA)];
  (async () => {
    // What the open page is waiting for goes first. The design page uses nothing of turns 2 and 3.
    const first = location.hash.slice(1).split("/")[0];
    for (const n of first === "designer" ? [4, 2, 3] : [2, 3, 4]) {
      const scripts = turn(n);
      if (n === 2 && first === "viewer") EDL.load(SAMPLE).catch(() => { /* the page says it */ });
      await scripts;
    }
    // Everything is there and the line is free: get what the demo and the other pages will ask for, so that they open at once.
    // One file after the other. With all of them on their way, a click was answered only when they had arrived.
    if (!/^http/.test(location.protocol) || active === "viewer" || (navigator.connection && navigator.connection.saveData)) return;
    for (const href of ["?demo", ...AHEAD.map(EDL.address)]) await new Promise((next) => document.head.appendChild(Object.assign(document.createElement("link"), { rel: "prefetch", href, onload: next, onerror: next })));
  })();

  let before = performance.now();
  requestAnimationFrame(function frame(now) { requestAnimationFrame(frame); const dt = Math.min(0.05, Math.max(0, (now - before) / 1000)); before = now; if (views[active]) views[active].tick(dt); });

  const route = () => { const [name, ...more] = location.hash.slice(1).split("/").map(decodeURIComponent); show(pages[name] ? name : "live", ...more); };
  window.addEventListener("hashchange", route);
  route();

  if (EDL.demo && !pages.viewer) location.replace("index.html#quality");                   // no 3D, no demo; and work done here has to be kept
  else if (EDL.demo) when(["tour", ...pages.viewer.needs], () => { const { library, desk } = common(); EDL.tour.start({ show, views, library, hours: (id) => desk.results().get(id).hours.selected / 3600, loaded: () => there(pages.dataset.needs) }); });
})();
