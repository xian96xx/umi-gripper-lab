"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const ROOT = path.join(__dirname, "..", ".."), json = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8")), { evaluate } = require(path.join(ROOT, "scripts/dataset_demo.js"));
const T = json("configs/task_library.json"), D = json("configs/dataset_rules.json"), C = json("configs/recording_checks.json");

test("outputs/dataset_demo.json is what the modules compute today", () => {
  const walk = (a, b, at) => {
    if (typeof a === "number" && typeof b === "number") return assert.ok(Math.abs(a - b) <= 0.002 + 0.001 * Math.abs(a), `${at}: ${a} ≠ ${b}`);
    if (a && typeof a === "object") { assert.deepStrictEqual(Object.keys(b), Object.keys(a), at); for (const k of Object.keys(a)) walk(a[k], b[k], `${at}.${k}`); return undefined; }
    return assert.strictEqual(b, a, at);
  };
  walk(json("outputs/dataset_demo.json"), evaluate(), "demo");
});

test("every metric says how it is worked out and what it is for", () => {
  const all = [...D.metrics, ...["progress", "pass", "similarity", "duplicate", "priority"].map((k) => T[k]), ...C.checks];
  for (const m of all) for (const k of ["label_zh", "formula_zh", "business_zh"]) assert.ok(m[k] && m[k].length > (k === "label_zh" ? 1 : 5), `${m.label_zh}: ${k}`);
  assert.deepStrictEqual(D.metrics.map((m) => m.key), ["raw", "processed", "qualified", "accepted", "gap", "recollect", "unit_cost", "settlement", "reuse"]);
});

test("numbers inside the explanations are the numbers in use", () => {
  const says = (text, n) => assert.ok(text.includes(String(n)), `“${text}” should mention ${n}`), of = (k) => D.metrics.find((m) => m.key === k).formula_zh;
  says(of("processed"), `${D.processed.min_labelled_pct}%`); says(T.progress.formula_zh, `${D.processed.min_labelled_pct}%`); says(T.pass.formula_zh, `+ ${T.priority.prior_strength})`);
  says(T.similarity.formula_zh, T.similarity.same_type_cost); says(T.duplicate.formula_zh, `达到 ${T.duplicate.threshold}`); for (const w of Object.values(T.duplicate.weights)) says(T.duplicate.formula_zh, `× ${w}`);
});
