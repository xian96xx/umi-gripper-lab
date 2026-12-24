/* Task Studio: filters on the left, the four tabs in the middle, the selected task on the right. Only HTML; actions are data-do attributes handled by the view. */
(function () {
  "use strict";
  const EDL = (window.EDL = window.EDL || {}), { esc, pill, tag, how } = EDL.fmt, T = EDL.taskTable;
  const pct = (x) => `${Math.round(100 * x)}%`, SOURCE = { ledger: "按数据集页的记录统计", import: "来自导入的清单", none: "还没有数据" };
  const heat = (v) => (v > 0 ? ` style="background:color-mix(in srgb, var(--accent) ${Math.round(6 + 44 * Math.min(1, v))}%, transparent)"` : "");
  const task = (t) => `<button type="button" class="lnk" data-do="pick" data-id="${esc(t.task_id)}">${esc(t.name)}</button>`;
  const meter = (a, b) => `<span class="meter" title="${a} / ${b}"><i style="width:${b ? Math.min(100, (100 * a) / b) : 0}%"${a >= b && b ? ' class="ok"' : ""}></i></span>`;

  function filters(S, facets) {
    const any = Object.values(S.pick).some((x) => x.size) || S.q;
    return `<div class="sec find-box"><input type="search" id="tsQ" placeholder="搜索编号、名称、描述" value="${esc(S.q)}" aria-label="搜索任务" /><button type="button" class="btn" data-do="clear"${any ? "" : " disabled"}>清除</button></div>
      ${facets.map((f) => `<details class="sec" data-k="${f.key}"${S.open.has(f.key) ? " open" : ""}><summary>${f.zh}${S.pick[f.key].size ? `<i class="on">已选 ${S.pick[f.key].size}</i>` : `<i>${f.values.length}</i>`}</summary>${f.values.map((v) => `<button type="button" class="it" data-do="filter" data-k="${f.key}" data-v="${esc(v.id)}" aria-pressed="${S.pick[f.key].has(v.id)}"${v.n ? "" : ' data-empty="1"'}><span class="nm">${esc(v.zh)}</span><span class="ex">${v.n}</span></button>`).join("")}</details>`).join("")}`;
  }

  const COLS = [["task_id", "编号"], ["name", "任务"], ["scene", "场景"], ["actions", "动作序列"], ["difficulty", "难度", 1], ["duration_s", "时长 s", 1], ["collected", "已采", 1], ["qualified", "合格 / 目标", 1], ["gap", "缺口", 1], ["score", "优先级", 1]];
  function list(S, rows, desk) {
    if (!rows.length) return `<p class="none">没有符合条件的任务。<button type="button" class="lnk" data-do="clear">清除筛选</button></p>`;
    return `<table class="grid ts-list"><thead><tr>${COLS.map(([k, zh, num]) => `<th class="${num ? "num" : ""}"${S.sort.key === k ? ` aria-sort="${S.sort.dir > 0 ? "ascending" : "descending"}"` : ""}><button type="button" data-do="sort" data-k="${k}">${zh}</button></th>`).join("")}</tr></thead><tbody>
      ${rows.map((t) => { const s = desk.stats().get(t.task_id), p = desk.score().get(t.task_id); return `<tr data-do="pick" data-id="${esc(t.task_id)}" aria-selected="${t.task_id === S.sel}"><td class="mono">${esc(t.task_id)}</td><td class="nm">${esc(t.name)}</td><td class="who">${esc(t.domain)} · ${esc(t.scene)}</td><td class="seq" title="${esc(t.actions.map(desk.A.actionZh).join(" → "))}">${esc(t.actions.map(desk.A.actionZh).join(" "))}</td><td class="num">${t.difficulty == null ? "—" : t.difficulty}</td><td class="num">${t.duration_s == null ? "—" : t.duration_s}</td><td class="num">${s.collected}</td><td class="num">${meter(s.qualified, s.target)}${s.qualified} / ${s.target || "—"}</td><td class="num">${s.gap || ""}</td><td class="num">${s.gap ? Math.round(100 * p.score) : ""}</td></tr>`; }).join("")}</tbody></table>`;
  }

  const METRIC = { tasks: ["任务数", (c) => c.tasks, (v) => v], qualified_h: ["合格时长（分钟）", (c) => c.qualified_h * 60, (v) => Math.round(v)], gap: ["缺口（条）", (c) => c.gap, (v) => v] };
  function matrix(c, cols, colZh, metric, rowKey, colKey) {
    const f = METRIC[metric], rows = [...c.rows.keys()].sort(), max = Math.max(1e-9, ...rows.flatMap((r) => cols.map((k) => { const x = c.at(r, k); return x ? f[1](x) : 0; })));
    return `<div class="scroll"><table class="heat"><thead><tr><th></th>${cols.map((k) => `<th${c.cols.has(k) ? "" : ' class="bad"'}>${esc(colZh(k))}</th>`).join("")}<th>合计</th></tr></thead><tbody>${rows.map((r) => `<tr><th>${esc(r.replace("/", " · "))}</th>${cols.map((k) => { const x = c.at(r, k); if (!x) return "<td></td>"; const v = f[1](x); return `<td${heat(v / max)}><button type="button" data-do="cell" data-rk="${rowKey}" data-r="${esc(r)}" data-ck="${colKey}" data-c="${esc(k)}" title="${esc(r)} × ${esc(colZh(k))}：${x.tasks} 个任务，合格 ${(x.qualified_h * 60).toFixed(0)} 分钟，缺 ${x.gap} 条">${f[2](v)}</button></td>`; }).join("")}<td class="sum">${f[2](f[1](c.rows.get(r)))}</td></tr>`).join("")}</tbody></table></div>`;
  }
  const bars = (rows, unit) => { const max = Math.max(1, ...rows.map((r) => r[1])); return `<div class="bars">${rows.map(([zh, n, sub]) => `<span>${esc(zh)}</span><i style="width:${(100 * n) / max}%"></i><b>${n}${unit}</b><em>${esc(sub || "")}</em>`).join("")}</div>`; };
  function cover(S, rows, desk, cfg) {
    const A = desk.A, st = desk.stats(), scene = A.coverage(rows, st, (t) => [A.sceneOf(t)], A.types), thing = A.coverage(rows, st, (t) => t.objects, (t) => t.properties), kinds = cfg.interactions.map((x) => x.id), none = kinds.filter((k) => !scene.cols.has(k));
    const props = [...new Set(rows.flatMap((t) => t.properties))].sort(), level = [1, 2, 3, 4, 5].map((d) => { const l = rows.filter((t) => t.difficulty === d); return [`难度 ${d}`, l.length, `合格 ${l.reduce((s, t) => s + st.get(t.task_id).qualified, 0)} 条，缺 ${l.reduce((s, t) => s + st.get(t.task_id).gap, 0)} 条`]; }), blank = rows.filter((t) => t.difficulty == null).length;
    if (blank) level.push(["未填写", blank, ""]);
    return `<div class="ts-tools"><div class="seg" role="group" aria-label="格子里显示什么">${Object.entries(METRIC).map(([k, m]) => `<button type="button" data-do="metric" data-m="${k}" aria-pressed="${S.metric === k}">${m[0]}</button>`).join("")}</div><span class="dim">点格子只看这些任务。空格表示没有任务。</span></div>
      ${none.length ? `<p class="gapline"><b>没有任务覆盖的交互：${none.map(A.typeZh).join("、")}</b>清单里一个任务也没有，需要这类数据就得先立项。</p>` : ""}
      <h3 class="ts-h">场景 × 交互类型</h3>${matrix(scene, kinds, A.typeZh, S.metric, "place", "type")}
      <h3 class="ts-h">物体类别 × 物理属性</h3>${matrix(thing, props, (x) => x, S.metric, "objects", "properties")}
      <div class="ts-two"><div><h3 class="ts-h">难度分布（任务数）</h3>${bars(level, "")}</div><div><h3 class="ts-h">交互类型分布（任务数）</h3>${bars(kinds.map((k) => { const c = scene.cols.get(k); return [A.typeZh(k), c ? c.tasks : 0, c ? `缺 ${c.gap} 条` : "没有任务"]; }).sort((a, b) => b[1] - a[1]), "")}</div></div>${how([cfg.progress])}`;
  }

  /** Two action sequences, one above the other. */
  function lined(a, b, desk) {
    const r = desk.A.align(a.actions, b.actions), cell = (x, s) => `<td class="${x == null ? "gone" : s.cost === 0 ? "" : s.cost < 1 ? "kin" : "diff"}">${x == null ? "" : esc(desk.A.actionZh(x))}</td>`;
    return `<div class="scroll"><table class="lined"><tr><th>${esc(a.task_id)}</th>${r.steps.map((s) => cell(s.a, s)).join("")}</tr><tr><th>${esc(b.task_id)}</th>${r.steps.map((s) => cell(s.b, s)).join("")}</tr></table></div>`;
  }
  const PART = { actions: "动作序列", objects: "物体", scene: "场景", name: "名称" };
  function pair(p, desk, apart) {
    const st = desk.stats(), n = (t) => { const s = st.get(t.task_id); return `已采 ${s.collected}，合格 ${s.qualified}，目标 ${s.target || "未填"}`; };
    return `<li class="pair"${apart ? ' data-off="1"' : ""}><div class="row"><b class="score">${p.score.toFixed(2)}</b><span><b>${task(p.a)}</b> <i>${esc(p.a.task_id)}，${n(p.a)}</i><br /><b>${task(p.b)}</b> <i>${esc(p.b.task_id)}，${n(p.b)}</i></span><span class="spacer"></span>
      ${apart ? `<span class="dim">已标为不是重复</span><button type="button" class="btn" data-do="apart" data-a="${esc(p.a.task_id)}" data-b="${esc(p.b.task_id)}" data-on="">撤回</button>` : `<button type="button" class="btn" data-do="join" data-a="${esc(p.a.task_id)}" data-b="${esc(p.b.task_id)}" title="${esc(p.b.task_id)} 的数据并入 ${esc(p.a.task_id)}，目标取两个里较大的">合并到 ${esc(p.a.task_id)}</button><button type="button" class="btn" data-do="apart" data-a="${esc(p.a.task_id)}" data-b="${esc(p.b.task_id)}" data-on="1">不是重复</button>`}</div>
      ${lined(p.a, p.b, desk)}<p class="hint">${Object.entries(p.parts).map(([k, v]) => `${PART[k]} ${pct(v)}`).join("　")}</p></li>`;
  }
  function alike(S, found, desk, library, cfg) {
    const open = found.filter((p) => !library.areApart(p.a.task_id, p.b.task_id)), off = found.filter((p) => library.areApart(p.a.task_id, p.b.task_id));
    return `<div class="ts-tools"><label class="field">重复分达到 <input type="range" id="tsLimit" min="0.5" max="1" step="0.01" value="${S.limit}" /> <b class="mono">${S.limit.toFixed(2)}</b></label><span class="dim">${cfg.duplicate.weights.actions * 100}% 看动作序列，${cfg.duplicate.weights.objects * 100}% 看物体，${cfg.duplicate.weights.scene * 100}% 看场景，${cfg.duplicate.weights.name * 100}% 看名称</span></div>
      <h3 class="ts-h">可能重复的任务<span class="dim">${open.length} 对</span></h3>${open.length + off.length ? `<ul class="pairs">${[...open.map((p) => pair(p, desk)), ...off.map((p) => pair(p, desk, true))].join("")}</ul>` : `<p class="none">没有达到 ${S.limit.toFixed(2)} 的任务。</p>`}
      <h3 class="ts-h">动作序列相似度<span class="dim">颜色越深越像，相近的任务排在一起。点一格看两个任务怎么对应</span></h3><div class="ts-sim"><canvas id="tsSim" aria-label="任务两两之间的动作序列相似度"></canvas><div id="tsSimTip" class="cad-tip" hidden></div></div><div id="tsSimPair"></div>${how([cfg.similarity, cfg.duplicate])}`;
  }

  const WEIGHT = [["gap", "缺口"], ["demand", "订单"], ["rarity", "稀缺"], ["difficulty", "难度"], ["feasible", "易成"]];
  function order(S, ranked, desk, cfg) {
    const w = desk.weights(), sum = Object.values(w).reduce((a, b) => a + b, 0) || 1, todo = ranked.filter((x) => x.stats.gap > 0 && x.task.duration_s), none = ranked.length - todo.length;
    let run = 0, cut = false;
    const rows = todo.map((x, i) => {
      run += x.stats.more_h;
      const line = !cut && run > S.hours ? ((cut = true), `<tr class="cut"><td colspan="13">以上录完约 ${(run - x.stats.more_h).toFixed(1)} 小时，下一个任务会超出这一轮的 ${S.hours} 小时</td></tr>`) : "";
      return `${line}<tr data-do="pick" data-id="${esc(x.task.task_id)}" aria-selected="${x.task.task_id === S.sel}"${cut ? ' class="later"' : ""}><td class="num">${i + 1}</td><td class="nm">${esc(x.task.name)} <span class="dim">${esc(x.task.task_id)}</span></td><td class="num"><b>${Math.round(100 * x.score)}</b></td>${WEIGHT.map(([k]) => `<td class="num"${heat(x.parts[k])}>${Math.round(100 * x.parts[k])}</td>`).join("")}<td class="num">${x.stats.gap}</td><td class="num">${pct(x.stats.pass)}</td><td class="num">${x.stats.more}</td><td class="num">${run.toFixed(1)}</td><td class="why">${esc(x.need)}${x.rare && x.parts.rarity >= 0.9 ? `；${desk.A.typeZh(x.rare)}类任务很少` : ""}</td></tr>`;
    }).join("");
    return `<div class="ts-tools wrap">${WEIGHT.map(([k]) => `<label class="field w" title="权重">${cfg.priority.zh[k]} <input type="range" min="0" max="100" step="5" value="${Math.round(100 * w[k])}" data-do="weight" data-k="${k}" /><b class="mono">${pct(w[k] / sum)}</b></label>`).join("")}<button type="button" class="btn" data-do="weight-reset">默认权重</button><label class="field">这一轮能录 <input type="number" id="tsHours" min="0.1" step="0.5" value="${S.hours}" /> 小时</label></div>
      ${todo.length ? `<table class="grid ts-order"><thead><tr><th class="num">#</th><th>任务</th><th class="num">分数</th>${WEIGHT.map(([, zh]) => `<th class="num">${zh}</th>`).join("")}<th class="num">缺几条</th><th class="num" title="Estimated">合格率</th><th class="num" title="Estimated">要录</th><th class="num" title="Estimated">累计 h</th><th>说明</th></tr></thead><tbody>${rows}</tbody></table>` : `<p class="none">筛选范围内的任务都采够了。</p>`}
      <p class="hint pad">要录条数 = 缺口 ÷ 预计合格率。${none ? `另有 ${none} 个任务已采够，或没有目标和时长，不排。` : ""}</p>${how([cfg.priority, cfg.pass, cfg.progress])}`;
  }

  const area = (f, v) => `<label class="nf">${f.zh}<textarea rows="2" data-do="field" data-f="${f.id}">${esc(v)}</textarea></label>`, input = (f, v, extra) => `<label class="nf">${f.zh}${f.kind === "seconds" ? " s" : ""}<input ${["seconds", "count", "level"].includes(f.kind) ? 'type="number" min="0"' : 'type="text"'} value="${esc(v == null ? "" : v)}" data-do="field" data-f="${f.id}" ${extra || ""}/></label>`;
  function detail(S, t, desk, library, cfg) {
    if (!t) return `<p class="none">选一个任务查看详情。</p>`;
    const A = desk.A, s = desk.stats().get(t.task_id), p = desk.score().get(t.task_id), F = Object.fromEntries(T.FIELDS.map((f) => [f.id, f])), near = A.nearest(t, library.tasks(), 4).filter((x) => x.similarity > 0), w = desk.weights(), sum = Object.values(w).reduce((a, b) => a + b, 0) || 1;
    const val = (id) => (F[id].kind === "actions" ? t.actions.map(A.actionZh).join("|") : Array.isArray(t[id]) ? t[id].join("|") : t[id]), one = (id, extra) => input(F[id], val(id), extra), long = (id) => area(F[id], val(id)), odd = t.actions.filter((a) => !cfg.actions.some((x) => x.id === a)), from = Object.entries(library.aliases()).filter(([, k]) => k === t.task_id).map(([a]) => a);
    const part = (k, zh, body) => `<details class="sec" data-k="d-${k}"${S.open.has(`d-${k}`) ? " open" : ""}><summary>${zh}</summary><div class="fields">${body}</div></details>`;
    return `<div class="pb"><div class="row"><b class="big">${esc(t.name)}</b></div><p class="hint"><span class="mono">${esc(t.task_id)}</span>　${esc([t.domain, t.scene, t.subscene].filter(Boolean).join(" · "))}${from.length ? `　已并入 ${esc(from.join("、"))}` : ""}</p></div>
      <div class="pb"><h3>进度<span class="dim">${SOURCE[s.source]}</span></h3><table class="mini even"><tr><th>已采</th><th>合格</th><th>目标</th><th>缺口</th></tr><tr><td>${s.collected}</td><td>${s.qualified}</td><td>${s.target || "未填"}</td><td>${s.gap}</td></tr></table>${meter(s.qualified, s.target)}
        ${s.gap ? `<p class="hint">按 ${pct(s.pass)} 的预计合格率，还要录约 ${s.more} 条${t.duration_s ? `、${s.more_h < 1 ? `${Math.round(60 * s.more_h)} 分钟` : `${s.more_h.toFixed(1)} 小时`}` : ""}。${tag("Estimated")}</p>` : ""}</div>
      ${s.gap ? `<div class="pb"><h3>优先级<span class="dim">${Math.round(100 * p.score)} 分</span></h3><div class="bars tight">${WEIGHT.map(([k]) => `<span>${cfg.priority.zh[k]}</span><i style="width:${100 * p.parts[k]}%"></i><b>${Math.round(100 * p.parts[k])}</b><em>权重 ${pct(w[k] / sum)}</em>`).join("")}</div><p class="hint">${esc(p.need)}。</p></div>` : ""}
      <div class="pb"><h3>动作最像的任务</h3>${near.length ? `<ul class="find">${near.map((x) => `<li><b class="mono">${x.similarity.toFixed(2)}</b><span>${task(x.task)} <i>${esc(x.task.task_id)}</i></span></li>`).join("")}</ul>` : `<p class="hint">没有动作序列，或没有相近的任务。</p>`}</div>
      ${part("base", "基本信息", `<div class="g2">${one("task_id", 'maxlength="40" ')}${one("difficulty", 'max="5" min="1" ')}</div>${one("name")}<div class="g3">${one("domain", 'list="tsDomains" ')}${one("scene")}${one("subscene")}</div>${long("description")}<div class="g2">${one("duration_s")}${one("target")}</div>`)}
      ${part("act", "动作和物体", `${long("subtasks")}${long("actions")}${odd.length ? `<p class="hint bad">不在词表里：${esc(odd.join("、"))}</p>` : `<p class="hint">交互类型：${A.types(t).map(A.typeZh).join("、") || "无"}</p>`}${one("objects")}${one("properties")}${one("skills")}`)}
      ${part("judge", "状态和判定", `${long("initial_state")}${long("expected_change")}${long("success")}${one("failure_modes")}${long("recovery")}`)}
      ${part("take", "采集", `${one("capture")}${one("devices")}<p class="hint">能给出：${[...EDL.assetModel.givenBy(t.capture)].map(EDL.assetModel.zh).join("、")}</p>${s.source === "ledger" ? "" : `<div class="g2">${one("collected")}${one("qualified")}</div>`}`)}
      <div class="pb"><div class="row"><button type="button" class="btn" data-do="copy">复制</button><button type="button" class="btn" data-do="drop">删除</button></div></div><datalist id="tsDomains">${cfg.domains.map((d) => `<option value="${esc(d.id)}">`).join("")}</datalist>`;
  }

  const LEVEL = { error: "fail", warn: "review", info: "unknown" };
  /** What an import would change, before anything changes. */
  function preview(x) {
    const { name, read, joined } = x, bad = read.notes.filter((n) => n.level === "error").length;
    return `<div class="ts-import"><h2>${esc(name)}</h2><p>读到 <b>${read.tasks.length}</b> 个任务：新增 ${joined.added.length}，更新 ${joined.changed.length}，没有变化 ${joined.unchanged}。${bad ? `<span class="pill bad">${bad} 行没有读入</span>` : ""}</p>
      <div class="row"><button type="button" class="btn primary" data-do="import-merge"${read.tasks.length ? "" : " disabled"}>合并到现有任务</button><button type="button" class="btn" data-do="import-replace"${read.tasks.length ? "" : " disabled"}>用它替换全部任务</button><button type="button" class="btn" data-do="import-cancel">取消</button></div>
      ${read.notes.length ? `<ul class="find">${read.notes.map((n) => `<li><b class="st ${LEVEL[n.level]}"></b><span>${n.row ? `第 ${n.row} 行：` : ""}${esc(n.text)}</span></li>`).join("")}</ul>` : `<p class="hint">没有发现问题。</p>`}
      ${read.tasks.length ? `<table class="grid"><thead><tr><th>编号</th><th>任务</th><th>场景</th><th>动作序列</th><th class="num">目标</th></tr></thead><tbody>${read.tasks.slice(0, 50).map((t) => `<tr><td class="mono">${esc(t.task_id)}${joined.added.includes(t) ? pill("新", "info") : joined.changed.includes(t) ? pill("改", "warn") : ""}</td><td>${esc(t.name)}</td><td>${esc(t.domain)} · ${esc(t.scene)}</td><td>${esc(x.zh(t))}</td><td class="num">${t.target == null ? "—" : t.target}</td></tr>`).join("")}</tbody></table>${read.tasks.length > 50 ? `<p class="hint">只显示前 50 个。</p>` : ""}` : ""}</div>`;
  }
  EDL.tasksPanels = { filters, list, cover, alike, order, detail, preview, lined };
})();
