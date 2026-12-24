"use strict";
// What the pages read from web/data.js. A missing field here means a view that stops half way.
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const root = path.resolve(__dirname, "../.."), js = (f) => path.join(root, "web/js", f);
const V = require(js("quality/verdict.js")), G = require(js("quality/gates.js")), W = require(js("quality/workorder.js")), Store = require(js("quality/store.js"));
const ctx = { window: {} };
vm.createContext(ctx);
for (const f of ["data.js", "physics_data.js"]) vm.runInContext(fs.readFileSync(path.join(root, "web", f), "utf8"), ctx);
const lab = ctx.window.UMI_LAB, physics = ctx.window.UMI_PHYSICS;

for (const b of lab.batches) {
  test(`${b.batch_id}: samples carry everything the tables show`, () => {
    for (const s of b.samples) {
      assert.ok(physics.items[`${b.batch_id}/${s.sample_id}`], s.sample_id);
      assert.ok(physics.scenes[s.task_id], s.task_id);
      for (const k of ["technical", "outcome", "behavior"]) assert.ok(V.ZH[k][s.verdict[k].status], `${s.sample_id} ${k}`);
      for (const g of lab.gates.gates) assert.ok(s.checks[g.key] && s.checks[g.key].status, `${s.sample_id} ${g.key}`);
      assert.ok(s.attribution_zh && s.duration_s > 0 && Array.isArray(s.events));
    }
  });
  test(`${b.batch_id}: work orders carry a score or say there is none`, () => {
    for (const a of b.alerts) {
      for (const c of [a.confidence, ...a.findings.map((f) => f.confidence)]) assert.ok(c === null || c.score === null || (typeof c.score === "number" && c.level_zh), a.alert_id);
      for (const k of a.required_gates) assert.ok(G.find(lab.gates, k), `${a.alert_id} ${k}`);
      assert.ok(a.sop_steps.length && a.action_label && a.unlock_label);
    }
  });
  test(`${b.batch_id}: delivered time never exceeds technically sound time`, () => {
    for (const o of lab.orders.orders) {
      const f = V.funnel(b.samples, {}, o);
      assert.ok(f.raw >= f.technical && f.technical >= f.accepted && f.accepted >= 0, o.order_id);
      assert.strictEqual(f.n, b.total_samples);
    }
  });
}

test("human reviews and order states survive a reload; a review needs a verdict and a reason", () => {
  const mem = new Map(), storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v) };
  const b = lab.batches[1], s = b.samples.find((x) => x.verdict.technical.status === "review"), order = b.alerts[0];
  let st = Store.create(storage);
  assert.throws(() => st.addReview(b.batch_id, s.sample_id, { reason: "x" }));
  assert.throws(() => st.addReview(b.batch_id, s.sample_id, { technical: "pass", reason: "  " }));
  st.addReview(b.batch_id, s.sample_id, { technical: "pass", reason: " 物体全程可见 ", by: "T", at: 1 });
  st.setOrder(b.batch_id, order.alert_id, W.stop(order, st.order(b.batch_id, order.alert_id), { at: 2, by: "T", version: b.gates_version }));
  st = Store.create(storage);
  assert.strictEqual(st.latest(b.batch_id)[s.sample_id].reason, "物体全程可见");
  assert.strictEqual(V.effective(s, st.latest(b.batch_id)[s.sample_id]).technical, "pass");
  assert.strictEqual(st.order(b.batch_id, order.alert_id).status, "stopped");
  assert.strictEqual(st.order(lab.batches[0].batch_id, "none").status, "open");
  st.reset(b.batch_id);
  assert.deepStrictEqual(Store.create(storage).latest(b.batch_id), {});
});

test("unreadable saved state starts clean instead of breaking the page", () => {
  const st = Store.create({ getItem: () => "{broken", setItem: () => { throw new Error("full"); } });
  st.person = "T";
  assert.strictEqual(st.person, "T");
});
