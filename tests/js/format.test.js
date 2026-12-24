"use strict";
const test = require("node:test"), assert = require("node:assert"), path = require("node:path");
const F = require(path.resolve(__dirname, "../../web/js/core/format.js"));

test("durations never read 60 seconds", () => {
  assert.strictEqual(F.duration(10.31), "10.3 秒");
  assert.strictEqual(F.duration(59.97), "1 分 00 秒");
  assert.strictEqual(F.duration(119.7), "2 分 00 秒");
  assert.strictEqual(F.duration(156.9), "2 分 37 秒");
});
test("a finding without a score says so", () => {
  assert.strictEqual(F.confidence({ score: null, level_zh: "不足" }), "证据不足");
  assert.strictEqual(F.confidence(null), "证据不足");
  assert.strictEqual(F.confidence({ score: 0.857, level_zh: "高" }), "高（0.86）");
});
test("exported text cannot run as a spreadsheet formula, numbers stay numbers", () => {
  assert.strictEqual(F.csvCell("=1+1"), "\"'=1+1\"");
  assert.strictEqual(F.csvCell("@SUM"), "\"'@SUM\"");
  assert.strictEqual(F.csvCell(-3.5), "\"-3.5\"");
  assert.strictEqual(F.csvCell('a "b"'), '"a ""b"""');
});
test("names typed by people are escaped", () => {
  assert.strictEqual(F.esc('<img src=x onerror="a">'), "&lt;img src=x onerror=&quot;a&quot;&gt;");
  assert.ok(F.pill("<b>", "ok").includes("&lt;b&gt;"));
});
