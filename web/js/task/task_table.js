/* The task list as a table: finds the header, reads Chinese or English columns, says what it could not use, and writes it back. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports, api = node ? factory(require("../recording/table.js"), require("../core/format.js"), require("./xlsx.js")) : factory(root.EDL.table, root.EDL.fmt, root.EDL.xlsx);
  if (node) module.exports = api; else (root.EDL = root.EDL || {}).taskTable = api;
})(typeof self !== "undefined" ? self : this, function (T, F, X) {
  "use strict";
  /** id, name in the specification, Chinese name, kind, other headers seen in practice. */
  const FIELDS = [
    ["task_id", "Task ID", "任务编号", "text", "编号|任务id|id"], ["domain", "Domain", "领域", "text", "行业|行业场景"], ["scene", "Scene", "场景", "text", ""], ["subscene", "Subscene", "子场景", "text", "工位|位置"],
    ["name", "Task Name", "任务名称", "text", "任务|名称|task|name|title"], ["description", "Task Description", "任务描述", "text", "描述|说明|description"],
    ["subtasks", "Subtask Sequence", "子任务顺序", "list", "子任务|步骤|subtasks|steps"], ["actions", "Action Sequence", "动作序列", "actions", "动作|动作顺序|actions"],
    ["objects", "Object Category", "物体类别", "list", "物体|物品|操作对象|objects|object"], ["properties", "Object Physical Properties", "物理属性", "list", "物体属性|属性|物体物理属性|physical properties|properties"], ["skills", "Skill Tags", "技能标签", "list", "技能|skills|skill"],
    ["capture", "Capture Type", "采集方式", "list", "采集类型|capture"], ["initial_state", "Initial State", "初始状态", "text", ""], ["expected_change", "Expected State Change", "预期状态变化", "text", "状态变化|目标状态"], ["success", "Success Criteria", "成功标准", "text", "成功判定|验收标准"],
    ["failure_modes", "Failure Modes", "失败形式", "list", "失败模式|失败类型"], ["recovery", "Recovery Behavior", "恢复方式", "text", "恢复行为|恢复"], ["difficulty", "Difficulty", "难度", "level", "难度等级"], ["devices", "Device Compatibility", "适用设备", "list", "设备|devices"],
    ["duration_s", "Estimated Duration", "预计时长", "seconds", "时长|单条时长|duration|duration_s"], ["collected", "Collected Episodes", "已采条数", "count", "已采|已采集|collected"], ["qualified", "Qualified Episodes", "合格条数", "count", "合格|qualified"], ["target", "Target Volume", "目标条数", "count", "目标|目标量|target"],
  ].map(([id, en, zh, kind, also]) => ({ id, en, zh, kind, names: [id, en, zh, ...also.split("|")] }));
  const LEVEL = { 简单: 1, 低: 1, easy: 1, low: 1, 中: 3, 中等: 3, 一般: 3, medium: 3, 高: 5, 困难: 5, 难: 5, hard: 5, high: 5 };
  const key = (s) => String(s || "").toLowerCase().replace(/[（(\[【].*?[)）\]】]|[\s_\-*：:]/g, "");
  const BY_NAME = new Map(FIELDS.flatMap((f) => f.names.filter(Boolean).map((n) => [key(n), f])));
  /** Column for a header cell. "任务编号/Task ID", "任务编号（Task ID）" and "Task ID" all name the same column. */
  function column(cell) {
    for (const part of [cell, ...String(cell || "").split(/[\/\n|（()）]/)]) { const f = BY_NAME.get(key(part)); if (f) return f; }
    return null;
  }
  const split = (s) => String(s || "").split(/\s*(?:[|｜;；,，、\n]|->|→|>)\s*/).map((x) => x.replace(/^\d+[.、)]\s*/, "").trim()).filter(Boolean);

  function vocabulary(cfg) {
    const map = new Map();
    for (const a of cfg.actions) for (const n of [a.id, a.zh, ...a.also]) map.set(n.toLowerCase(), a.id);
    return (word) => map.get(word.toLowerCase()) || null;
  }

  /** @param rows text cells including the header row, which may stand below a title. */
  function fromRows(rows, cfg) {
    const notes = [], tasks = [], say = (row, level, text) => notes.push({ row, level, text });
    let top = -1, best = 0;
    rows.slice(0, 15).forEach((r, i) => { const n = new Set((r || []).map(column).filter(Boolean)).size; if (n > best) { best = n; top = i; } });
    if (best < 2) return { tasks, notes: [{ row: 0, level: "error", text: "没有找到表头。至少要有“任务编号”和“任务名称”这样的列名，可以先下载模板" }], unknown: [] };
    const seen = new Set(), use = rows[top].map((c) => { const f = column(c); if (!f || seen.has(f.id)) return null; seen.add(f.id); return { ...f, minutes: /分|min/i.test(c) && f.kind === "seconds" }; });
    const unknown = rows[top].filter((c, i) => c && !use[i] && !/缺口|coveragegap/i.test(key(c))), read = vocabulary(cfg), strange = new Map();
    for (let i = top + 1; i < rows.length; i++) {
      const raw = {};
      use.forEach((f, k) => { if (f) raw[f.id] = String(rows[i][k] == null ? "" : rows[i][k]).trim(); });
      if (!Object.values(raw).some(Boolean)) continue;
      tasks.push(record(raw, i + 1, Object.fromEntries(use.filter(Boolean).map((f) => [f.id, f])), read, say, strange));
    }
    return finish(tasks, notes, unknown, strange, cfg);
  }

  function record(raw, row, use, read, say, strange) {
    const t = { row };
    for (const f of FIELDS) {
      const v = raw[f.id] || "", u = use[f.id];
      if (f.kind === "text") t[f.id] = v;
      else if (f.kind === "list") t[f.id] = [...new Set(split(v))];
      else if (f.kind === "actions") t.actions = split(v).map((w) => { const id = read(w); if (!id) strange.set(w, (strange.get(w) || 0) + 1); return id || w; });
      else if (v === "") t[f.id] = null;
      else {
        const n = f.kind === "level" && LEVEL[v.toLowerCase()] ? LEVEL[v.toLowerCase()] : Number(v.replace(/[,，\s]|秒|分钟?|条|级|星|s$/g, "")), good = Number.isFinite(n) && n >= 0 && (f.kind !== "level" || (n >= 1 && n <= 5));
        if (!good) say(row, "warn", `${f.zh}“${v}”不能用，已留空`);
        t[f.id] = !good ? null : f.kind === "seconds" ? n * (u && u.minutes ? 60 : 1) : Math.round(n);
      }
    }
    return t;
  }

  function finish(all, notes, unknown, strange, cfg) {
    const ids = new Set(), tasks = [], say = (row, level, text) => notes.push({ row, level, text });
    const code = (d) => (cfg.domains.find((x) => x.id === d) || { code: "TSK" }).code;
    for (const t of all) if (t.task_id) t.task_id = t.task_id.replace(/\s+/g, "");
    const taken = new Set(all.map((t) => t.task_id).filter(Boolean));
    for (const { row, ...t } of all) {
      if (!t.name && !t.task_id) { say(row, "error", "没有编号也没有名称，已跳过"); continue; }
      if (t.task_id && ids.has(t.task_id)) { say(row, "error", `编号 ${t.task_id} 重复，只保留了前面那一条`); continue; }
      if (!t.task_id) { let n = 1; while (taken.has(`${code(t.domain)}-N${String(n).padStart(2, "0")}`)) n += 1; t.task_id = `${code(t.domain)}-N${String(n).padStart(2, "0")}`; taken.add(t.task_id); say(row, "warn", `没有编号，已编为 ${t.task_id}`); }
      if (!t.name) { t.name = t.task_id; say(row, "warn", "没有任务名称"); }
      if (!t.actions.length) say(row, "warn", `${t.task_id} 没有动作序列，不能参加相似度和交互类型分析`);
      if (t.target == null) say(row, "warn", `${t.task_id} 没有目标条数，算不出缺口`);
      if (t.qualified != null && t.collected != null && t.qualified > t.collected) say(row, "warn", `${t.task_id} 的合格条数比已采条数还多`);
      ids.add(t.task_id); tasks.push(t);
    }
    for (const [w, n] of strange) say(0, "warn", `动作“${w}”不在词表里（${n} 处）。已保留原文，但不计入交互类型`);
    if (unknown.length) say(0, "warn", `没用上的列：${unknown.join("、")}`);
    return { tasks, notes, unknown };
  }

  function fromJson(text, cfg) {
    let x;
    try { x = JSON.parse(text.replace(/^\ufeff/, "")); } catch (_) { throw new Error("JSON 格式有错误，读不出来"); }
    const list = Array.isArray(x) ? x : Array.isArray(x.tasks) ? x.tasks : null;
    if (!list) throw new Error("JSON 里没有任务清单，应该是一个数组，或者有 tasks 这一项");
    const heads = [...new Set(list.flatMap((t) => Object.keys(t || {})))], cell = (v) => (Array.isArray(v) ? v.join("|") : v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
    return fromRows([heads, ...list.map((t) => heads.map((h) => cell((t || {})[h])))], cfg);
  }

  const fromCsv = (text, cfg) => { const { head, rows } = T.parse(text); return fromRows([head, ...rows], cfg); };
  /** Reads any supported file. In a workbook the sheet with the most tasks is used. */
  async function fromFile(name, buffer, cfg) {
    if (/\.xlsx$/i.test(name)) {
      const all = (await X.read(buffer)).map((s) => ({ sheet: s.name, ...fromRows(s.rows, cfg) }));
      if (!all.length) throw new Error("表格是空的");
      const best = all.reduce((a, b) => (b.tasks.length > a.tasks.length ? b : a));
      if (all.length > 1) best.notes.push({ row: 0, level: "info", text: `文件有 ${all.length} 个工作表，用的是“${best.sheet}”` });
      return best;
    }
    if (/\.xls$/i.test(name)) throw new Error("不支持旧版 .xls，请在 Excel 里另存为 .xlsx");
    let text = new TextDecoder("utf-8").decode(buffer);
    if (text.includes("\ufffd")) { try { text = new TextDecoder("gb18030").decode(buffer); } catch (_) { /* no such decoder: keep UTF-8 */ } }
    return /\.json$/i.test(name) || /^\ufeff?\s*[\[{]/.test(text) ? fromJson(text, cfg) : fromCsv(text, cfg);
  }

  /** New list after an import. An existing task with the same number is replaced by the imported one. */
  function merge(current, incoming) {
    const old = new Map(current.map((t) => [t.task_id, t])), same = (a, b) => FIELDS.every((f) => JSON.stringify(a[f.id]) === JSON.stringify(b[f.id]));
    const changed = incoming.filter((t) => old.has(t.task_id) && !same(old.get(t.task_id), t)), added = incoming.filter((t) => !old.has(t.task_id)), next = new Map(incoming.map((t) => [t.task_id, t]));
    return { added, changed, unchanged: incoming.length - added.length - changed.length, tasks: [...current.map((t) => next.get(t.task_id) || t), ...added] };
  }

  const show = (f, v, zh) => (v == null ? "" : f.kind === "actions" ? v.map((a) => (zh ? zh(a) : a)).join("|") : Array.isArray(v) ? v.join("|") : v);
  const header = (f) => `${f.zh}/${f.en}${f.kind === "seconds" ? "（秒）" : f.kind === "level" ? "（1–5）" : ""}`;
  /** One row per task with the columns of the import, so the file can be read back. */
  const csv = (tasks, counts) => F.csv([[...FIELDS.map(header), "缺口/Coverage Gap"], ...tasks.map((t) => { const c = counts ? counts(t) : t, x = { ...t, collected: c.collected, qualified: c.qualified }; return [...FIELDS.map((f) => show(f, x[f.id])), Math.max(0, (t.target || 0) - (c.qualified || 0))]; })]);
  const template = (example) => F.csv([FIELDS.map(header), ...(example ? [FIELDS.map((f) => show(f, example[f.id]))] : [])]);
  return { FIELDS, fromRows, fromCsv, fromJson, fromFile, merge, csv, template, split, vocabulary };
});
