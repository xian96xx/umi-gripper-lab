/* Entry point: theme, page routing, one frame loop. Everything else lives under js/. */
(function () {
  "use strict";
  const EDL = window.EDL, root = document.documentElement, THEME = "umi_lab_theme_v5", $ = (id) => document.getElementById(id);

  function theme(mode) { root.dataset.theme = mode; $("themeBtn").textContent = mode === "dark" ? "浅色" : "深色"; }
  let saved = null;
  try { saved = localStorage.getItem(THEME); } catch (_) { /* storage blocked */ }
  theme(saved || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  $("themeBtn").addEventListener("click", () => { const m = root.dataset.theme === "dark" ? "light" : "dark"; theme(m); try { localStorage.setItem(THEME, m); } catch (_) { /* storage blocked */ } });

  function fatal(text) { $("fatal").hidden = false; $("fatal").textContent = text; }
  const a3d = window.UMI_ASSETS_3D, lab = window.UMI_LAB, physics = window.UMI_PHYSICS;
  if (!a3d || !lab || !physics || !window.UMI_HUMAN || !window.UMI_CAPTURE || !window.UMI_LIBRARY) return fatal("数据文件没有加载成功，请先运行 python scripts/build_web.py 生成。");

  // Quality Center works without 3D, so it is created first and survives a missing WebGL context.
  const navigate = (hash) => { location.hash = hash; };
  const quality = EDL.createQualityView({ root: $("view-quality"), batches: lab.batches, gates: lab.gates, orders: lab.orders, productMetrics: lab.product_metrics, navigate });
  const views = (EDL.views = { quality }), make = {};
  const { sample, task_rules: taskRules, dataset_rules: datasetRules, recording_checks: recordingRules } = window.UMI_LIBRARY, sampleTasks = EDL.taskTable.fromCsv(sample.tasks_csv, taskRules).tasks;
  const library = (EDL.library = EDL.createLibrary({ sample: { tasks: sampleTasks, ledger: sample.ledger, rules: datasetRules }, storage: EDL.storage })), desk = EDL.createDesk({ library, taskRules, datasetRules });
  make.tasks = () => EDL.createTasksView({ library, desk, cfg: taskRules, navigate });
  make.dataset = () => EDL.createDatasetView({ library, desk, cfg: { ...datasetRules, problems: recordingRules.problems }, navigate });
  try {
    const gl = EDL.createGL(a3d), factory = EDL.objectFactory(a3d);
    make.live = () => EDL.createLiveView({ gl, a3d, factory, gates: lab.gates });
    make.physics = () => EDL.createPhysicsView({ gl, a3d, factory, batches: lab.batches, physics, gates: lab.gates, navigate });
    make.designer = () => EDL.createDesignerView({ gl, a3d, human: window.UMI_HUMAN, config: window.UMI_CAPTURE, navigate });
    make.viewer = () => EDL.createViewerView({ gl, a3d, rules: recordingRules, library, navigate });
    make.assets = () => EDL.createAssetsView({ gl, a3d, factory, spawn: (id) => { navigate("live"); show("live"); views.live.spawn(id); } });
  } catch (e) { fatal(`这台设备打不开 3D 画面（${e.message}）。质量中心仍可使用。`); }

  let active = null;
  function show(name, ...args) {
    if (!make[name] && !views[name]) name = "quality";
    if (active && active !== name && views[active].leave) views[active].leave();
    for (const v of document.querySelectorAll(".view")) v.hidden = v.id !== `view-${name}`;
    for (const a of document.querySelectorAll(".views a")) if (a.dataset.view === name) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    const link = document.querySelector('.views a[aria-current="page"]'), bar = link.closest(".topbar"), r = link.getBoundingClientRect();
    if (r.left < 0 || r.right > bar.clientWidth) bar.scrollLeft += r.left - 12;                // a narrow window: the name of the open page stays in view
    if (!views[name]) views[name] = make[name]();
    if (active !== name) window.scrollTo(0, 0);
    active = name;
    if (views[name].open) views[name].open(...args);
  }
  const route = () => { const [name, ...args] = location.hash.slice(1).split("/").map(decodeURIComponent); show(["tasks", "live", "designer", "physics", "viewer", "quality", "dataset", "assets"].includes(name) ? name : "live", ...args); };
  window.addEventListener("hashchange", route);
  route();
  if (EDL.demo && !make.viewer) location.replace("index.html#quality");                   // no 3D, no demo; and work done here has to be kept
  else if (EDL.demo) EDL.tour.start({ show, views, library, hours: (id) => desk.results().get(id).hours.selected / 3600 });
  let before = performance.now();
  requestAnimationFrame(function frame(now) { requestAnimationFrame(frame); const dt = Math.min(0.05, Math.max(0, (now - before) / 1000)); before = now; views[active].tick(dt); });
})();
