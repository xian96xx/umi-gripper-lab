// Release rule for work orders. Uses the real generated batches and the real gate config.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const ROOT = path.resolve(__dirname, "../.."), load = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const W = require(path.join(ROOT, "web/js/quality/workorder.js"));
const cfg = load("configs/quality_gates.json"), A = load("outputs/pilot_batch.json"), B = load("outputs/pilot_batch_extended.json");
const V = A.gates_version, repairable = [...A.alerts, ...B.alerts].filter((o) => o.trials.length);
const trial = (o, level) => o.trials.find((t) => t.level === level);
const rec = (o, level, at, extra) => ({ at, by: "测试员", ...trial(o, level), ...extra });
const allSteps = (o, s) => o.sop_steps.reduce((x, _, i) => W.setStep(o, x, i, true), s);
const stopped = (o) => W.stop(o, W.initial(), { at: 100, by: "测试员", version: V });
const release = (o, s, extra) => W.release(o, s, { at: 900, by: "主管", cfg, version: V, batchOrigin: "Synthetic", ...extra });

test("both batches have repairable work orders", () => assert.equal(repairable.length, 6));

for (const o of repairable) {
  test(`${o.alert_id}: ticking every step does not release it`, () => {
    const s = allSteps(o, stopped(o));
    assert.equal(W.releaseCheck(o, s, cfg, V, "Synthetic").ok, false);
    assert.throws(() => release(o, s), /复验/);
  });
  for (const level of ["none", "partial"]) {
    test(`${o.alert_id}: re-verification with repair '${level}' fails and keeps it stopped`, () => {
      const s = W.addRecord(o, allSteps(o, stopped(o)), rec(o, level, 200), cfg, V, "Synthetic");
      assert.equal(s.status, "failed");
      assert.throws(() => release(o, s));
    });
  }
  test(`${o.alert_id}: full repair, steps done, passes and releases`, () => {
    const s = W.addRecord(o, allSteps(o, stopped(o)), rec(o, "full", 200), cfg, V, "Synthetic");
    assert.equal(s.status, "ready");
    const r = release(o, s);
    assert.equal(r.status, "released");
    assert.deepEqual(r.history.map((h) => h.to), ["stopped", "ready", "released"]);
    assert.ok(r.history.every((h) => h.at && h.by && h.action));
    assert.equal(r.records[0].config_version, V);
  });
}

const dev = A.alerts.find((o) => o.type === "device");
test("passing numbers are not enough while steps are missing", () => {
  const s = W.addRecord(dev, stopped(dev), rec(dev, "full", 200), cfg, V, "Synthetic");
  assert.throws(() => release(dev, s), /处理步骤/);
});
test("a later failed re-verification overrides an earlier pass", () => {
  let s = W.addRecord(dev, allSteps(dev, stopped(dev)), rec(dev, "full", 200), cfg, V, "Synthetic");
  s = W.addRecord(dev, s, rec(dev, "partial", 300), cfg, V, "Synthetic");
  assert.equal(s.status, "failed");
  assert.throws(() => release(dev, s));
  assert.equal(s.records.length, 2);
});
test("a record taken before the latest stop does not count", () => {
  let s = W.addRecord(dev, allSteps(dev, stopped(dev)), rec(dev, "full", 200), cfg, V, "Synthetic");
  s = release(dev, s);
  s = allSteps(dev, W.stop(dev, s, { at: 1000, by: "测试员", version: V }));
  assert.equal(s.status, "stopped");
  assert.throws(() => release(dev, s), /停用之后做过复验/);
});
test("changing the gate version invalidates the old record", () => {
  const s = W.addRecord(dev, allSteps(dev, stopped(dev)), rec(dev, "full", 200), cfg, V, "Synthetic");
  assert.throws(() => release(dev, s, { version: "1.2.0+deadbeef" }), /当前门槛版本/);
});
test("too few trial takes are rejected", () => {
  const s = W.addRecord(dev, allSteps(dev, stopped(dev)), rec(dev, "full", 200, { episodes: 2 }), cfg, V, "Synthetic");
  assert.equal(s.status, "failed");
});
test("a missing measurement blocks release", () => {
  const r = rec(dev, "full", 200);
  const s = W.addRecord(dev, allSteps(dev, stopped(dev)), { ...r, values: { ...r.values, tcp: null } }, cfg, V, "Synthetic");
  assert.equal(s.status, "failed");
});
test("synthetic data cannot release a target in a measured batch", () => {
  const s = W.addRecord(dev, allSteps(dev, stopped(dev)), rec(dev, "full", 200), cfg, V, "Measured");
  assert.throws(() => release(dev, s, { batchOrigin: "Measured" }), /真机/);
  const m = W.addRecord(dev, s, rec(dev, "full", 300, { origin: "Measured" }), cfg, V, "Measured");
  assert.equal(release(dev, m, { batchOrigin: "Measured" }).status, "released");
});
test("records without an origin label are refused, and records need a stop first", () => {
  assert.throws(() => W.addRecord(dev, stopped(dev), rec(dev, "full", 200, { origin: undefined }), cfg, V, "Synthetic"), /Synthetic/);
  assert.throws(() => W.addRecord(dev, W.initial(), rec(dev, "full", 200), cfg, V, "Synthetic"), /先停用/);
});
test("history entries cannot be edited", () => {
  const s = stopped(dev);
  assert.throws(() => { "use strict"; s.history[0].by = "x"; }, TypeError);
});
test("manual review orders close only with a written conclusion", () => {
  const o = B.alerts.find((x) => x.type === "review");
  assert.throws(() => W.stop(o, W.initial(), { at: 1, by: "x", version: V }));
  const s = W.startReview(o, W.initial(), { at: 1, by: "x" });
  assert.throws(() => W.conclude(o, s, { at: 2, by: "x", category: "operator", text: " " }));
  assert.equal(W.conclude(o, s, { at: 2, by: "x", category: "operator", text: "回看录像，两次都提前松手" }).status, "concluded");
});
