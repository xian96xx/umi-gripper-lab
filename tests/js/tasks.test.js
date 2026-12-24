"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const ROOT = path.join(__dirname, "..", ".."), js = (p) => require(path.join(ROOT, "web/js", p)), read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const T = js("task/task_table.js"), createAnalysis = js("task/task_analysis.js"), X = js("task/xlsx.js"), createLibrary = js("dataset/library.js");
const cfg = JSON.parse(read("configs/task_library.json")), rules = JSON.parse(read("configs/dataset_rules.json")), A = createAnalysis(cfg), { tasks, notes } = T.fromCsv(read("assets/tasks/sample_tasks.csv"), cfg);
const book = () => T.fromFile("list.xlsx", fs.readFileSync(path.join(ROOT, "tests/fixtures/task_list.xlsx")), cfg);

test("the sample list is complete and has every column of the specification", () => {
  assert.strictEqual(tasks.length, 40); assert.deepStrictEqual(notes, []); assert.strictEqual(T.FIELDS.length, 23);
  for (const t of tasks) for (const f of T.FIELDS) if (!["collected", "qualified"].includes(f.id)) assert.ok(Array.isArray(t[f.id]) ? t[f.id].length : t[f.id], `${t.task_id}.${f.id}`);
  const known = new Set(cfg.actions.map((a) => a.id)); for (const t of tasks) for (const a of t.actions) assert.ok(known.has(a), a);
});

test("a list written out is read back unchanged", () => {
  const back = T.fromCsv(T.csv(tasks), cfg);
  assert.deepStrictEqual(back.tasks, tasks); assert.deepStrictEqual(back.notes, []);
  assert.deepStrictEqual(T.fromJson(JSON.stringify({ tasks }), cfg).tasks, tasks);
  assert.strictEqual(T.fromCsv(T.template(tasks[0]), cfg).tasks[0].name, tasks[0].name);
});

test("an Excel list with a title, merged cells, minutes and mistakes", async () => {
  const r = await book(), by = Object.fromEntries(r.tasks.map((t) => [t.task_id, t]));
  assert.deepStrictEqual(Object.keys(by), ["T-01", "T-02", "WHS-N01"]);
  assert.strictEqual(by["T-02"].scene, "厨房", "merged scene cell"); assert.strictEqual(by["T-02"].name, "关抽屉", "formatted text");
  assert.strictEqual(by["T-01"].duration_s, 15, "minutes become seconds"); assert.strictEqual(by["T-01"].difficulty, 3, "中等");
  assert.deepStrictEqual(by["T-01"].actions, ["grasp", "hold", "screw", "place"]);
  assert.strictEqual(by["WHS-N01"].difficulty, null); assert.strictEqual(by["WHS-N01"].target, null);
  const said = r.notes.map((n) => n.text).join("\n");
  for (const part of ["编号 T-01 重复", "难度“9”不能用", "目标条数“很多”不能用", "动作“绕圈”不在词表里", "没用上的列：负责人", "用的是“任务清单”"]) assert.ok(said.includes(part), part);
});

test("files that are not usable say why", async () => {
  await assert.rejects(T.fromFile("a.xls", new ArrayBuffer(0), cfg), /另存为 \.xlsx/);
  await assert.rejects(X.read(new TextEncoder().encode("this is not a zip archive at all").buffer), /不是有效的 xlsx/);
  assert.match(T.fromCsv("a,b\n1,2\n", cfg).notes[0].text, /没有找到表头/); assert.throws(() => T.fromJson("{", cfg), /格式有错误/);
});

test("an old Windows encoding is recognised", async () => {
  const gbk = Uint8Array.from([0xc8, 0xce, 0xce, 0xf1, 0xb1, 0xe0, 0xba, 0xc5, 0x2c, 0xc8, 0xce, 0xce, 0xf1, 0xc3, 0xfb, 0xb3, 0xc6, 0x0a, 0x54, 0x31, 0x2c, 0xb9, 0xd8, 0xc3, 0xc5, 0x0a]);   // 任务编号,任务名称\nT1,关门
  assert.strictEqual((await T.fromFile("a.csv", gbk.buffer, cfg)).tasks[0].name, "关门");
});

test("sequence similarity follows the written formula", () => {
  assert.strictEqual(A.similarity(["reach", "grasp"], ["reach", "grasp"]), 1);
  assert.strictEqual(A.similarity(["reach", "grasp", "lift"], ["reach", "grasp"]), 1 - 1 / 3);
  assert.strictEqual(A.similarity(["pour"], ["scoop"]), 0.5, "same interaction type costs half a step"); assert.strictEqual(A.similarity(["pour"], ["cut"]), 0);
  assert.strictEqual(A.similarity([], ["cut"]), 0);
  for (const a of tasks) for (const b of tasks) { const s = A.similarity(a.actions, b.actions); assert.ok(s >= 0 && s <= 1 && Math.abs(s - A.similarity(b.actions, a.actions)) < 1e-9); }
  const r = A.align(["reach", "grasp", "place"], ["grasp", "hang"]); assert.strictEqual(r.edits, 1.5); assert.deepStrictEqual(r.steps.map((s) => [s.a, s.b]), [["reach", null], ["grasp", "grasp"], ["place", "hang"]]);
});

test("duplicates: the renamed pairs are found, similar but different tasks are not", () => {
  const found = A.duplicates(tasks, cfg.duplicate.threshold).map((p) => `${p.a.task_id} ${p.b.task_id}`);
  assert.deepStrictEqual(found.sort(), ["HOM-001 HOM-002", "RET-001 RET-002"]);
  const all = A.duplicates(tasks, 0).filter((p) => p.score >= 0.8 - 1e-9).length; assert.strictEqual(all, 2, "the shortcut does not lose pairs");
});

test("progress comes from the ledger when it has the task, otherwise from the list", () => {
  const list = [{ ...tasks[0], task_id: "A", target: 10 }, { ...tasks[0], task_id: "B", target: 10, collected: 6, qualified: 4 }, { ...tasks[0], task_id: "C", target: 5 }];
  const e = { task_id: "A", raw_s: 10, processed_s: 8, labelled_pct: 100, technical: "pass", outcome: "success" };
  const s = A.progress(list, [e, { ...e, technical: "fail" }, { ...e, outcome: "failure" }, { ...e, labelled_pct: 50 }], rules);
  assert.deepStrictEqual([s.get("A").collected, s.get("A").qualified, s.get("A").gap, s.get("A").source], [4, 1, 9, "ledger"]);
  assert.deepStrictEqual([s.get("B").collected, s.get("B").qualified, s.get("B").gap, s.get("B").source], [6, 4, 6, "import"]);
  assert.strictEqual(s.get("C").source, "none"); assert.ok(Math.abs(s.get("C").pass - cfg.priority.prior_pass_rate) < 1e-9); assert.strictEqual(s.get("C").more, Math.ceil(5 / 0.7));
});

test("priority: finished tasks score zero, weights are shares, parts add up", () => {
  const s = A.progress(tasks, [], rules), w = cfg.priority.weights, need = () => ({ value: 0.5, zh: "" }), p = A.priority(tasks, s, w, need);
  assert.strictEqual(p.length, 40); assert.ok(p.every((x, i) => !i || p[i - 1].score >= x.score));
  for (const x of p) assert.ok(Math.abs(x.score - Object.entries(x.parts).reduce((a, [k, v]) => a + w[k] * v, 0)) < 1e-9);
  const twice = Object.fromEntries(Object.entries(w).map(([k, v]) => [k, v * 2])); assert.ok(A.priority(tasks, s, twice, need).every((x, i) => Math.abs(x.score - p[i].score) < 1e-9));
  s.get("HOM-001").gap = 0; assert.strictEqual(A.priority(tasks, s, w, need).find((x) => x.task.task_id === "HOM-001").score, 0);
});

test("coverage counts a task once per value", () => {
  const s = A.progress(tasks, [], rules), c = A.coverage(tasks, s, (t) => [A.sceneOf(t)], A.types);
  assert.strictEqual([...c.rows.values()].reduce((n, x) => n + x.tasks, 0), 40);
  assert.strictEqual(c.at("家庭/厨房", "pour").tasks, 1); assert.strictEqual(c.at("家庭/厨房", "tool"), null); assert.strictEqual(c.cols.has("handover"), false, "nobody planned a handover");
});

test("library: joining tasks moves the episodes, every change can be undone, a project file restores it", () => {
  const box = {}, storage = { getItem: (k) => box[k] || null, setItem: (k, v) => { box[k] = v; } }, make = () => createLibrary({ sample: { tasks, ledger: JSON.parse(read("outputs/sample_ledger.json")), rules }, storage });
  const lib = make(), n = (id) => lib.episodes().filter((e) => e.task_id === id).length, a = n("HOM-001"), b = n("HOM-002");
  lib.joinTasks("HOM-001", "HOM-002", 150);
  assert.strictEqual(n("HOM-001"), a + b); assert.strictEqual(n("HOM-002"), 0); assert.strictEqual(lib.task("HOM-002"), null); assert.strictEqual(lib.task("HOM-001").target, 150);
  const file = JSON.parse(JSON.stringify(lib.dump())), again = make(); assert.strictEqual(again.episodes().filter((e) => e.task_id === "HOM-001").length, a + b, "kept in the browser");
  lib.undo(); assert.strictEqual(n("HOM-001"), a); assert.ok(lib.task("HOM-002")); lib.redo(); assert.strictEqual(n("HOM-001"), a + b);
  lib.reset(); assert.strictEqual(lib.touched(), false); lib.restore(file); assert.strictEqual(n("HOM-001"), a + b);
  assert.throws(() => lib.restore({ schema: "other" }), /不是本页面导出的项目文件/); assert.throws(() => lib.restore({ ...file, episodes: [] }), /格式不对/);
});
