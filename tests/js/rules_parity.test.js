// The browser rules must give the same answer as the Python rules on shared fixtures.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const ROOT = path.resolve(__dirname, "../.."), js = (p) => require(path.join(ROOT, "web/js", p));
const load = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const gates = js("quality/gates.js"), verdict = js("quality/verdict.js"), TaskFSM = js("simulation/task_fsm.js");

test("gate results, limits and texts match Python", () => {
  const cfg = load("configs/quality_gates.json"), cases = load("tests/fixtures/gate_cases.json").cases;
  assert.ok(cases.length > 60);
  for (const c of cases) {
    const g = gates.find(cfg, c.key);
    assert.equal(gates.check(g, c.value), c.status, `${c.key} ${c.value}`);
    assert.equal(gates.limitText(g), c.limit_text);
    assert.equal(gates.valueText(g, c.value), c.value_text);
  }
});

test("a missing measurement never passes a gate", () => {
  for (const g of load("configs/quality_gates.json").gates) for (const v of [null, undefined, NaN]) assert.notEqual(gates.check(g, v), "pass", g.key);
});

test("delivery rule matches Python for every combination", () => {
  const orders = Object.fromEntries(load("configs/delivery_orders.json").orders.map((o) => [o.order_id, o]));
  const cases = load("tests/fixtures/delivery_cases.json").cases;
  assert.equal(cases.length, 3 * 5 * 5 * 3);
  for (const c of cases) assert.deepEqual(verdict.judgeDelivery(c.technical, c.outcome, c.behavior, orders[c.order_id]), { status: c.status, reasons: c.reasons });
});

for (const c of load("tests/fixtures/fsm_cases.json").cases) {
  test(`state machine: ${c.name}`, () => {
    const fsm = new TaskFSM(), v = (r, i) => [r[i] / 1000, r[i + 1] / 1000, r[i + 2] / 1000];
    for (const r of c.rows) {
      const f = r[8];
      fsm.step({ t: r[0], gapMm: r[1], widthMm: c.width_mm, tcp: v(r, 2), obj: v(r, 5), touching: f.includes("T"), holding: f.includes("H"), supported: f.includes("S"), inTarget: f.includes("I"), collision: f.includes("C") });
    }
    assert.deepEqual(fsm.events.map((e) => e.event), c.expect);
    assert.equal(fsm.done, c.done);
    assert.equal(fsm.recovered, c.recovered);
    assert.deepEqual(fsm.events, c.events, "event times and details match Python");
    assert.deepEqual(fsm.summary(), c.summary);
  });
}
