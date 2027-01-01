/* The three-minute demo: seven steps that press the page's own buttons and say what came out. Runs with ?demo in the address; core/storage.js then keeps everything in memory. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).tour = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const ID = "REC-DEMO-01", ORDER = "DEMO-A", RIGHT = "video:right_wrist", EGO = "video:ego", EXO = "video:exo", ROW = `#dsMain tr[data-id="${ID}"]`, EXO_BOX = '#dsPanel input[data-do="toggle"][data-k="modalities"][data-v="exo_video"]';
  const ms = (x) => (Number.isFinite(x) ? String(Math.abs(Math.round(x))) : "—");

  /** What the two public recordings showed; the source is docs/modules/data-viewer.md. Largest difference between the estimate and the true offset, in ms. */
  const REAL = [
    { name: "拧开瓶盖", seconds: 49.1, streams: "左右腕视频，左手位姿和 IMU", video_ms: 3.2, imu_ms: 1.3 },
    { name: "零件装袋和装箱", seconds: 96.6, streams: "头戴和左右腕视频，双手位姿", video_ms: 7.6, imu_ms: null },
  ], MADE_MS = 120, FIXED = 10;

  /** at: what to frame, as a selector or [selector, the box around it]. act: presses the buttons, starting from the state the step before left. */
  const STEPS = [
    { title: "看一条录制", at: ["#rvWall"],
      act(d) { d.show("viewer"); d.rec().sel = null; d.tab("rvTabs", "check"); d.viewer().seek(0); d.viewer().play(true); },
      text: () => "教机器人干活，先要有人拿着夹爪做一遍，把画面和动作录下来。这条是把水瓶放进收纳盒，中间掉了一次。示例由仿真生成，不是真人采集。" },
    { title: "自动检查", at: ["#rvPanel .find"],
      act(d) { d.tab("rvTabs", "check"); d.pick(EXO); d.click('#rvPanel [data-do="seek"]'); },
      text: (d) => `系统做了 ${d.rec().rules.checks.length} 项检查，找到 ${d.problems()} 个问题。比如第 6 秒，固定机位（Exo）的视频断了半秒。缺的画面补不回来，这一路就不能用了。` },
    { title: "对齐时间", at: [[`#rvPanel [data-do="offset"][data-id="${RIGHT}"]`, ".sy"]],
      act(d) { d.tab("rvTabs", "sync"); d.pick(RIGHT); d.click('#rvPanel [data-do="apply-all"]'); },
      text: (d) => `每台设备的时钟不一样。系统拿画面变化和手的动作比，算出右腕视频晚了 ${ms(d.found(RIGHT).offset_ms)} 毫秒，按一下就校正好。生成时放进去的是 ${MADE_MS} 毫秒。` },
    { title: "没把握的交给人", at: ["#rvPanel .pb", ['#rvPanel [data-do="ok-undo"]', ".pb"]],
      act(d) { d.pick(EGO); d.click(`#rvPanel [data-do="confirm"][data-id="${EGO}"]`); d.tab("rvTabs", "check"); },
      text: (d) => `头戴视频（Ego）的误差有 ±${ms(d.found(EGO).pm_ms)} 毫秒，超过要求的 15 毫秒，系统不自动采用，要人看画面。这里替你点了确认，结论写成“含人工确认”，不冒充检查通过。` },
    { title: "能交给哪个客户", at: [ROW, "#dsPanel .pb:nth-child(3)"],
      act(d) { d.click("#rvAdd"); d.show("dataset", ID); d.seen.hours = d.hours(ORDER); },
      text: () => "加入数据集，马上知道符合哪个订单。这个客户（虚构）要头戴和腕部视频，这条都有，所以入选。断掉的那几路也写在记录里，不会当成好数据交出去。" },
    { title: "客户改了要求", at: [ROW, [EXO_BOX, ".check"]],
      act(d) { d.tab("dsSide", "rules"); d.click(EXO_BOX); },
      text: (d) => `客户说还要固定机位视频。勾上它，这条马上变成“不符合”，整个订单能交付的时长也从 ${d.seen.hours.toFixed(2)} 小时降到 ${d.hours(ORDER).toFixed(2)} 小时。改一条要求会损失多少，当场就能算出来。` },
    { title: "真实录制的结果", at: [], last: true,
      act() {},
      text: () => `前面都是仿真数据，好处是知道正确答案。另外用两条公开的真实录制核对过，视频时差的估算最多差 ${Math.max(...REAL.map((r) => r.video_ms))} 毫秒。` },
  ];

  function ending(tag) {
    const rows = [["时长", (r) => `${Math.round(r.seconds)} 秒`], ["有什么", (r) => r.streams], ["视频对时的误差", (r) => `最多 <b class="num">${r.video_ms}</b> 毫秒`], ["IMU 对时的误差", (r) => (r.imu_ms == null ? "没有原始数据，核对不了" : `最多 <b class="num">${r.imu_ms}</b> 毫秒`)]];
    return `<h2>两条公开的真实录制 ${tag("Measured")}</h2>
      <table><tr><th></th>${REAL.map((r) => `<th>${r.name}</th>`).join("")}</tr>${rows.map(([k, f]) => `<tr><th>${k}</th>${REAL.map((r) => `<td>${f(r)}</td>`).join("")}</tr>`).join("")}</table>
      <p>核对时找到并修好了 ${FIXED} 个问题，用仿真数据都看不出来。</p>
      <p class="dim">还没核对过：固定机位视频、外部定位设备给的位姿、机位方案和真实屋子是否一致。两条录制不能代表别的设备。</p>
      <div class="row"><a class="btn primary" href="index.html#viewer">自己试试</a><button type="button" class="btn" data-tour="again">再看一遍</button></div>`;
  }

  /** `show` is the page's own routing, `hours(order)` what an order can deliver now, `loaded()` whether the pages of the later steps are there. */
  function start({ show, views, library, hours, loaded }) {
    const $ = (s) => document.querySelector(s), bar = $("#tour"), end = $("#tourEnd"), next = $("#tourNext"), back = $("#tourBack"), rings = [];
    const rec = () => views.viewer.state, shown = () => !!(views.viewer && rec().rec), ready = () => shown() && !rec().busy && loaded();
    const d = {
      seen: {}, rec, viewer: () => views.viewer, hours, found: (id) => rec().rec.streams.find((s) => s.id === id).found || {},
      problems: () => rec().rec.streams.reduce((n, s) => n + rec().result.streams[s.id].rows.filter((r) => r.status !== "pass" && !r.person).length, 0),
      show(name, ...args) { try { history.replaceState(null, "", `#${name}`); } catch (_) { /* the address stays as it was */ } show(name, ...args); },
      click(selector) { const el = $(selector); if (!el) throw new Error(`demo: ${selector} is not on the page`); el.click(); return el; },
      tab: (box, name) => d.click(`#${box} [data-tab="${name}"]`), pick(id) { if (rec().sel !== id) d.click(`#rvStreams [data-do="stream"][data-id="${id}"]`); },
    };
    let at = 0, begun = false, met = false;                         // begun: the recording is on the page, enough for the first step. met: every video is judged
    const find = (a) => { const [s, box] = [].concat(a), el = $(s); return el && box ? el.closest(box) : el; };
    const fit = () => document.documentElement.style.setProperty("--top", `${42 + bar.offsetHeight}px`);
    function paint() {
      const s = STEPS[at], first = s.at.length && find(s.at[0]);
      $("#tourAt").textContent = `${at + 1} / ${STEPS.length}`; $("#tourTitle").textContent = s.title; $("#tourText").textContent = at === 0 || met ? s.text(d) : "";
      back.disabled = at === 0 || !met; next.disabled = !met; next.hidden = !!s.last; next.textContent = met ? "下一步" : begun ? "正在检查视频…" : "正在打开录制…"; end.hidden = !s.last;
      fit();
      if (first) first.scrollIntoView({ block: "nearest" });
      if (!s.last && met) next.focus({ preventScroll: true });
    }
    /** Every step starts from the shipped sample and repeats the ones before it, so it looks the same whatever was pressed in between. */
    function go(n) {
      d.show("viewer"); d.click('#rvExport [data-x="reset"]'); library.reset();
      for (at = 0; ; at += 1) { STEPS[at].act(d); if (at === n) break; }
      paint();
    }
    bar.hidden = false; $("#demoBtn").hidden = true; end.innerHTML = `<div>${ending(window.EDL.fmt.tag)}</div>`;
    next.addEventListener("click", () => go(at + 1)); back.addEventListener("click", () => go(at - 1)); end.addEventListener("click", (e) => { if (e.target.closest("[data-tour]")) go(0); });
    window.addEventListener("resize", fit); show("viewer"); paint();
    requestAnimationFrame(function frame() {
      requestAnimationFrame(frame);
      if (!begun && shown()) { begun = true; STEPS[0].act(d); paint(); }
      if (!met && ready()) { met = true; paint(); }
      if (begun && at === 0 && rec().T >= rec().rec.duration) { d.viewer().seek(0); d.viewer().play(true); }         // the first step plays on until the visitor goes on
      const on = begun ? STEPS[at].at.map(find) : [];
      while (rings.length < on.length) rings.push(document.body.appendChild(Object.assign(document.createElement("i"), { className: "tour-ring" })));
      rings.forEach((ring, i) => {
        const el = on[i], r = el && el.getBoundingClientRect(), box = el && (el.closest(".cad-right, .flat-main") || document.body).getBoundingClientRect(), y0 = r && Math.max(r.top, box.top), y1 = r && Math.min(r.bottom, box.bottom);
        ring.hidden = !r || !r.width || y1 - y0 < 4;
        if (!ring.hidden) Object.assign(ring.style, { left: `${Math.max(box.left, r.left - 4)}px`, top: `${y0 - 2}px`, width: `${Math.min(box.right, r.right + 4) - Math.max(box.left, r.left - 4)}px`, height: `${y1 - y0 + 4}px` });
      });
    });
    return { go, step: () => at, ready: () => met };
  }
  return { STEPS, REAL, MADE_MS, FIXED, start, ending };
});
