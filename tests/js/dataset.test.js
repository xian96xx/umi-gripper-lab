"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const ROOT = path.join(__dirname, "..", ".."), js = (p) => require(path.join(ROOT, "web/js", p)), json = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8")), copy = (x) => JSON.parse(JSON.stringify(x));
const T = js("task/task_table.js"), createLibrary = js("dataset/library.js"), createSelector = js("dataset/select.js"), E = js("dataset/economics.js"), P = js("dataset/plan.js"), D = js("dataset/delivery.js"), X = js("dataset/exports.js"), M = js("dataset/model.js");
const rules = json("configs/dataset_rules.json"), { tasks } = T.fromCsv(fs.readFileSync(path.join(ROOT, "assets/tasks/sample_tasks.csv"), "utf8"), json("configs/task_library.json"));
const lib = createLibrary({ sample: { tasks, ledger: json("outputs/sample_ledger.json"), rules }, storage: { getItem: () => null, setItem() {} } }), S = createSelector({ rules, task: lib.task }), all = S.runAll(lib.orders(), lib.episodes(), []);
const near = (a, b, d) => assert.ok(Math.abs(a - b) <= (d || 1e-6), `${a} ≠ ${b}`);

const order = (x) => ({ ...copy(lib.orders()[0]), order_id: "O", target_hours: 1, domains: { 家庭: 1 }, caps: {}, modalities: ["ego_video"], ...x });
const episode = (x) => ({ episode_id: "E1", task_id: "HOM-003", scene_id: "", location_id: "L1", operator_id: "P1", device_id: "", recorded_on: "", origin: "Synthetic", source: "ledger", raw_s: 70, processed_s: 60, labelled_pct: 100, technical: "pass", reasons: [], modalities: ["ego_video"], faulty: [], outcome: "success", behavior: "standard_demo", failures: 0, recoveries: 0, consent: true, commercial: true, deidentified: true, rules_version: "", streams: null, ...x });
const one = (o, e, d) => S.runAll([o], [episode(e)], d || []).get("O"), why = (o, e) => { const r = one(order(o), e).rows.get("E1"); return r.why.length ? r.why[0].key : r.state; };

test("each rule rejects for its own reason", () => {
  assert.strictEqual(why({}, {}), "in");
  assert.strictEqual(why({}, { technical: "review" }), "review"); assert.strictEqual(why({}, { labelled_pct: 80 }), "unlabelled");
  assert.strictEqual(why({}, { technical: "fail", reasons: ["画面太暗"] }), "technical"); assert.strictEqual(why({ tolerate: ["画面太暗"] }, { technical: "fail", reasons: ["画面太暗"] }), "in", "a tolerated problem");
  assert.strictEqual(why({ tolerate: ["画面太暗"] }, { technical: "fail", reasons: ["画面太暗", "视频丢帧"] }), "technical");
  assert.strictEqual(why({}, { outcome: "failure", behavior: "failure_case" }), "outcome"); assert.strictEqual(why({ behaviors: ["recovery"] }, {}), "behavior");
  assert.strictEqual(why({ modalities: ["ego_video", "imu"] }, { faulty: ["imu"] }), "modality"); assert.strictEqual(why({ min_labelled_pct: 99 }, { labelled_pct: 97 }), "label");
  assert.strictEqual(why({ origins: ["Measured"] }, {}), "origin");
  for (const k of ["consent", "commercial", "deidentified"]) assert.strictEqual(why({}, { [k]: false }), k);
  assert.match(one(order({ modalities: ["imu"] }), { faulty: ["imu"] }).rows.get("E1").why[0].zh, /IMU（有，但不能用）/);
});

/* Real recordings used to be refused whatever the order accepted, because their reasons say which hand it is. */
const K = require("./recording_kit.js"), C = js("recording/checks.js"), N = js("recording/annotation.js"), dead = (rec, ...ids) => { for (const id of ids.length ? ids : ["gripper:left", "gripper:right"]) { const g = K.stream(rec, id); g.c.deg = g.c.deg.map(() => 3); } };
/** The sample recording with its clocks corrected, then damaged by f, as an episode of the dataset. */
async function recorded(f) {
  const rec = await K.sample(); for (const s of rec.streams) if (C.sure(s.found, 15)) s.offset_ms = Math.round(s.found.offset_ms); K.stream(rec, "video:ego").confirmed = "OP-1"; f(rec);
  const e = M.fromRecording({ rec, result: C.run(rec, K.rules), ann: N.clean(rec.annotation, { duration: rec.duration }), rules: K.rules, meta: { origin: "Synthetic", operator_id: "OP", consent: true, commercial: true, deidentified: true } });
  return JSON.parse(JSON.stringify({ ...e, episode_id: "E1", task_id: "HOM-003", labelled_pct: 100 }));                    // as it comes back from the browser
}
const ask = (e, tolerate, ...modalities) => { const r = S.runAll([order({ outcomes: [e.outcome], behaviors: [e.behavior], tolerate, ...(modalities.length ? { modalities } : {}) })], [e], []).get("O").rows.get("E1"); return [r.state, ...r.why.map((w) => w.zh)]; };

test("sample data, sample orders and recordings use the same names for a problem", () => {
  const names = K.rules.problems.map((p) => p.zh);
  for (const x of [...rules.ledger.fail_reasons, rules.ledger.bad_device.reason, ...json("outputs/sample_ledger.json").reasons.filter(Boolean), ...rules.orders.flatMap((o) => o.tolerate)]) assert.ok(names.includes(x), x);
});
test("an order that accepts a problem takes the recording, whichever hand or camera has it", async () => {
  const G = "夹爪开合不通过", J = "末端位姿跳变", said = "技术质量不合格：左手夹爪开合、右手夹爪开合不通过。订单没有接受：夹爪开合不通过", e = await recorded((rec) => dead(rec));
  assert.deepStrictEqual(ask(e, []), ["out", said]); assert.deepStrictEqual(ask(e, ["画面太暗"]), ["out", said]); assert.deepStrictEqual(ask(e, [G]), ["in"]);
  assert.deepStrictEqual(ask(await recorded((rec) => dead(rec, "gripper:right")), [G]), ["in"]);
  // two problems need two ticks, and the reason names the one that is missing
  const two = await recorded((rec) => { dead(rec); K.stream(rec, "ee_pose:left").c.x[200] += 0.5; }); assert.deepStrictEqual(ask(two, [G]), ["out", "技术质量不合格：左手末端位姿不通过。订单没有接受：末端位姿跳变"]); assert.deepStrictEqual(ask(two, [J, G]), ["in"]);
  // no usable video at all
  const blind = await recorded((rec) => { for (const s of rec.streams) if (s.kind === "video") s.look.broken = [[1, 5]]; }); assert.deepStrictEqual(ask(blind, []), ["out", "技术质量不合格：所有视频都不通过。订单没有接受：视频丢帧", "缺少必需模态：Ego 视频（有，但不能用：视频丢帧）"]); assert.deepStrictEqual(ask(blind, ["视频丢帧"]), ["in"]);
});
test("an accepted problem leaves the data usable, or counts as not recorded: the same for the sample and for recordings", async () => {
  const late = (rec) => { K.stream(rec, "video:right_wrist").offset_ms += 60; }, dark = (rec) => { K.stream(rec, "video:left_wrist").look.luma = 40; }, jump = (rec) => { K.stream(rec, "ee_pose:left").c.x[200] += 0.5; }, holes = (rec) => { K.stream(rec, "video:left_wrist").look.broken = [[1, 5]]; };
  for (const [f, name, need] of [[late, "时差超限", "wrist_video"], [dark, "画面太暗", "wrist_video"], [holes, "视频丢帧", "wrist_video"], [jump, "末端位姿跳变", "ee_pose"]]) { const e = await recorded(f), no = ask(e, [], need); assert.strictEqual(no[0], "out", name); assert.ok(no.at(-1).endsWith(`（有，但不能用：${name}）`), no.at(-1)); assert.deepStrictEqual(ask(e, [name], need), ["in"], name); }
  const e = await recorded((rec) => dead(rec)); assert.deepStrictEqual(ask(e, ["夹爪开合不通过"], "gripper"), ["out", "缺少必需模态：夹爪状态（有，但不能用：夹爪开合不通过）"]);
  // the sample ledger marks the gripper of the broken device the same way
  const s = { outcome: "success", behavior: "standard_demo", technical: "fail", reasons: ["夹爪开合不通过"], faulty: ["gripper"] }; assert.deepStrictEqual(ask(episode(s), ["夹爪开合不通过"]), ["in"]); assert.deepStrictEqual(ask(episode(s), ["夹爪开合不通过"], "gripper"), ["out", "缺少必需模态：夹爪状态（有，但不能用）"]);
});
test("accepting a problem never covers what nobody has checked, or a hand that was not recorded", async () => {
  const all = K.rules.problems.map((p) => p.zh), pose = "ee_pose:left", open = (rec) => { dead(rec); K.stream(rec, pose).no_rotation = true; };
  assert.deepStrictEqual(ask(await recorded(open), all), ["open", "质检待复核：左手末端位姿还有没核对的项目"], "without the grippers it would wait for a person too");
  assert.deepStrictEqual(ask(await recorded((rec) => { K.stream(rec, "video:left_wrist").look = null; }), all, "wrist_video"), ["out", "缺少必需模态：腕部视频（有，但不能用：画面亮度没有核对、画面卡住没有核对）"]);
  assert.deepStrictEqual(ask(await recorded((rec) => { delete rec.calibration.cameras.left_wrist; }), [...all, "相机标定要复核"], "wrist_video"), ["out", "缺少必需模态：腕部视频（有，但不能用：相机标定要复核）"], "only what the rules name can be accepted");
  assert.deepStrictEqual(ask(await recorded((rec) => { rec.streams = rec.streams.filter((s) => s.id !== pose); rec.reference = K.stream(rec, "ee_pose:right"); }), all, "ee_pose"), ["out", "缺少必需模态：末端位姿（有，但不能用：只录了一只手）"]);
  // stored before problems had names: refused as before, until the recording is added again
  const old = await recorded((rec) => dead(rec)); for (const s of old.streams) delete s.faults; delete old.problems; assert.deepStrictEqual(ask(old, all), ["out", "技术质量不合格：左手夹爪开合、右手夹爪开合不通过"]);
});
test("exports name the problems, a frozen version notices another problem behind the same words", async () => {
  const e = await recorded((rec) => dead(rec)), t = X.tables({ project: { project_id: "P" }, orders: [], tasks, episodes: [e, episode({ episode_id: "E2", technical: "fail", reasons: ["画面太暗"] })], datasets: [], deliveries: [] });
  assert.ok(t.quality_reports[0].problems.includes("夹爪开合不通过")); assert.deepStrictEqual(t.quality_reports[1].problems, ["画面太暗"]);
  const print = (x, tolerate) => D.freeze(order({ tolerate }), [x], [], 0), ds = print(e, ["夹爪开合不通过"]), seen = (x) => D.verify(ds, new Map([["E1", x]])).altered, { problems, ...old } = e; assert.deepStrictEqual(seen(e), []); assert.deepStrictEqual(seen({ ...e, problems: ["时差超限"] }), ["E1"]);
  assert.strictEqual(print(e, []).checksum, print(old, []).checksum, "nothing accepted: a version frozen before problems had names stays as it was when the recording is added again"); assert.strictEqual(print(episode({}), ["画面太暗"]).checksum, print(episode({ problems: [] }), ["画面太暗"]).checksum);
});

test("hours are counted once at every step and the losses add up", () => {
  for (const r of all.values()) {
    const { raw, processed, qualified, selected } = r.hours; assert.ok(raw >= processed && processed >= qualified - 1e-6 && qualified >= selected - 1e-6 && selected > 0);
    assert.strictEqual(r.rows.size, r.scope.length); assert.strictEqual(r.losses.reduce((n, l) => n + l.n, 0) + r.chosen.length, r.scope.length);
    near(r.losses.reduce((s, l) => s + l.s, 0) + selected, r.scope.reduce((s, e) => s + e.processed_s, 0), 1e-3);
  }
});

test("quotas and caps are never exceeded and the choice is close to the best possible", () => {
  for (const r of all.values()) {
    for (const u of r.usage) assert.ok(u.used <= u.cap + 1e-3, `${u.dim} ${u.value}`);
    assert.ok(r.hours.selected <= r.bound + 1e-3); assert.ok(r.hours.selected >= 0.97 * r.bound, `${r.order.order_id}: ${r.hours.selected} of ${r.bound}`);
  }
  assert.deepStrictEqual(S.runAll(lib.orders(), [...lib.episodes()].reverse(), []).get("DEMO-A").chosen.map((e) => e.episode_id), all.get("DEMO-A").chosen.map((e) => e.episode_id), "the order of the ledger does not matter");
});

test("the upper bound holds against every possible choice in small cases", () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, pick = (a) => a[Math.floor(rnd() * a.length)];
  let sum = 0, best = 0;
  for (let round = 0; round < 60; round++) {
    const list = Array.from({ length: 11 }, (_, i) => episode({ episode_id: `E${i}`, task_id: pick(["HOM-003", "HOM-004", "HOM-006", "RET-003"]), operator_id: pick(["P1", "P2", "P3"]), location_id: pick(["L1", "L2"]), processed_s: 20 + Math.round(rnd() * 80) }));
    const o = order({ target_hours: 0.1, domains: { 家庭: 0.7, 商超: 0.3 }, caps: { scene: 0.5, skill: 0.5, operator: 0.45, location: 0.6 } }), r = S.runAll([o], list, []).get("O"), limit = S.limits(o), places = list.map(S.place);
    let top = 0;
    for (let mask = 0; mask < 1 << list.length; mask++) {
      let s = 0; const used = {}; let ok = true;
      for (let i = 0; ok && i < list.length; i++) if (mask & (1 << i)) { s += list[i].processed_s; for (const d of S.DIMS) { const k = d + places[i][d]; used[k] = (used[k] || 0) + list[i].processed_s; if (used[k] > limit(d, places[i][d]) + 1e-6) ok = false; } }
      if (ok && s <= 360 && s > top) top = s;
    }
    assert.ok(r.bound >= top - 1e-6, `bound ${r.bound} below the best choice ${top}`); assert.ok(r.hours.selected <= top + 1e-6);
    sum += r.hours.selected; best += top;
  }
  assert.ok(sum / best > 0.93, `average ${sum / best}`);
});

test("an exclusive order and the ones after it never share an episode; what customers accepted stays", () => {
  const b = new Set(all.get("DEMO-B").chosen.map((e) => e.episode_id)); assert.ok(all.get("DEMO-B").order.licence.exclusive);
  assert.ok(!all.get("DEMO-C").chosen.some((e) => b.has(e.episode_id)));
  const o = order({}), open = order({ order_id: "Q" }), deliveries = [{ order_id: "Q", exclusive: true, results: { E1: { ok: true, reason: "" }, E2: { ok: false, reason: "看不清" } } }], list = [episode({}), episode({ episode_id: "E2" })], r = S.runAll([o, open], list, deliveries);
  assert.strictEqual(r.get("O").rows.get("E1").why[0].key, "exclusive"); assert.strictEqual(r.get("O").rows.get("E2").state, "in");
  assert.strictEqual(r.get("Q").rows.get("E1").state, "in"); assert.strictEqual(r.get("Q").rows.get("E2").why.find((w) => w.key === "refused").zh, "客户已退回：看不清");
});

test("cost and settlement can be checked by hand", () => {
  const c = E.cost([episode({ raw_s: 3600, processed_s: 1800 }), episode({ raw_s: 3600, processed_s: 1800, labelled_pct: 0 })], { crew_hours_per_raw_hour: 2, crew_yuan_per_hour: 50, site_yuan_per_crew_hour: 30, label_hours_per_hour: 4, label_yuan_per_hour: 40, check_yuan_per_episode: 1 });
  assert.deepStrictEqual(c, { collect: 320, label: 80, check: 2, total: 402 });
  const o = order({ settlement: { price_per_hour: 1000, difficulty: { 4: 1.2 }, recovery: 1.5, addons: { imu: 0.1 }, tiers: [{ over_hours: 1, rate: 0.9 }], holdback_pct: 10 } });        // HOM-003 has difficulty 4
  const m = E.settle([episode({ processed_s: 3600 }), episode({ processed_s: 3600, recoveries: 1, modalities: ["ego_video", "imu"] })], o, lib.task);
  near(m.base, 2000); near(m.difficulty, 400); near(m.recovery, 600); near(m.addons, 180); near(m.tiers, -159); near(m.total, 3021); near(m.holdback, 302.1); near(m.now, 2718.9);
  assert.strictEqual(E.settle([], o, lib.task).total, 0);
});

test("reuse", () => {
  const a = episode({}), b = episode({ episode_id: "E2" }), r = E.reuse(new Map([["X", [a, b]], ["Y", [a]]]));
  near(r.rate, 1.5); near(r.unique_h * 3600, 120); near(r.shared_h * 3600, 60); near(r.both("X", "Y") * 3600, 60);
});

test("the plan fills the gap, keeps to the caps and says what recording more cannot solve", () => {
  const r = all.get("DEMO-B"), limit = S.limits(r.order), p = P.plan(r, lib.tasks(), { score: (t) => t.difficulty, selector: S, prior: 0.7 }), gap = P.gaps(r).filter((g) => !g.met).reduce((s, g) => s + g.gap, 0);
  near(p.rows.reduce((s, x) => s + x.s, 0) + p.unmet.reduce((s, u) => s + u.s, 0), gap, 1);
  for (const dim of ["scene", "skill"]) for (const u of r.usage.filter((x) => x.dim === dim)) assert.ok(u.used + p.rows.filter((x) => x[dim] === u.value).reduce((s, x) => s + x.s, 0) <= limit(dim, u.value) + 1, `${dim} ${u.value}`);
  for (const x of p.rows) { const has = M.givenBy(x.task.capture); assert.ok(r.order.modalities.every((m) => has.has(m))); assert.ok(x.n >= x.ok); }
  assert.strictEqual(p.unmet[0].domain, "工厂"); assert.match(p.unmet[0].zh, /新增别的场景或技能/); assert.ok(p.unfit.some((x) => x.task.task_id === "WHS-005"));
  assert.deepStrictEqual(P.plan(all.get("DEMO-A"), lib.tasks(), { score: () => 1, selector: S, prior: 0.7 }).avoid.location, ["样板间 1", "演示店 2"]);
});

test("a version is frozen, later changes are seen, the customer's answer is read strictly", () => {
  const r = all.get("DEMO-A"), ds = D.freeze(r.order, r.chosen, [], 0), by = new Map(lib.episodes().map((e) => [e.episode_id, e])), id = ds.rows[0][0];
  assert.strictEqual(ds.dataset_id, "DS-DEMO-A-v1"); assert.strictEqual(D.freeze(r.order, r.chosen, [ds], 0).version, 2); near(ds.hours * 3600, r.hours.selected, 1e-3);
  assert.deepStrictEqual(D.verify(ds, by), { intact: true, gone: [], altered: [] });
  by.set(id, { ...by.get(id), technical: "fail" }); assert.deepStrictEqual(D.verify(ds, by).altered, [id]); assert.strictEqual(D.verify({ ...ds, rows: ds.rows.slice(1) }, by).intact, false);
  const a = ds.rows[1][0], got = D.readResults(`条目编号,结果,原因\n${id},通过,\n${a},退回,手被挡住\nEP-99999,通过,\n${ds.rows[2][0]},可能吧,\n`, ds);
  assert.deepStrictEqual(got.results, { [id]: { ok: true, reason: "" }, [a]: { ok: false, reason: "手被挡住" } }); assert.strictEqual(got.notes.length, 2);
  const sent = D.send(ds, 0), part = D.decide(sent, ds, got.results, "Measured", 0); assert.strictEqual(part.status, "partly"); assert.strictEqual(D.waiting(part, ds), ds.rows.length - 2);
  const demo = D.sampleResults(ds), full = D.decide(sent, ds, demo, "Synthetic", 0), back = Object.values(demo).filter((x) => !x.ok).length; assert.ok(back > 0 && back < 0.1 * ds.rows.length); assert.strictEqual(full.status, "partly"); assert.strictEqual(D.waiting(full, ds), 0);
  assert.throws(() => D.readResults("a,b\n1,2", ds), /需要两列/);
});

test("the export holds ten linked tables without loose ends", () => {
  const r = all.get("DEMO-A"), ds = D.freeze(r.order, r.chosen, [], 0), d = D.send(ds, 0), byId = new Map(lib.episodes().map((e) => [e.episode_id, e]));
  const whole = X.tables({ project: lib.project(), orders: lib.orders(), tasks: lib.tasks(), episodes: lib.episodes(), datasets: [ds], deliveries: [d] });
  assert.deepStrictEqual(Object.keys(whole), Object.keys(X.KEYS)); assert.strictEqual(Object.keys(whole).length, 10); assert.deepStrictEqual(X.broken(whole), []);
  assert.strictEqual(whole.annotations.length, 1894); assert.ok(whole.sensor_streams.length > 5000);
  const m = X.manifest(ds, { project: lib.project(), tasks: lib.tasks(), byId, deliveries: [d], now: 0 }); assert.deepStrictEqual(X.broken(m), []); assert.strictEqual(m.episodes.length, ds.rows.length); assert.match(m.note_zh, /Synthetic/);
  whole.episodes[0].task_id = "nowhere"; assert.deepStrictEqual(X.broken(whole), ["episodes.task_id=nowhere"]);
  const lines = X.episodeCsv(r, lib.task).split("\r\n"); assert.strictEqual(lines.length, r.scope.length + 1);
});

test("the acceptance report escapes names and shows the amounts", () => {
  const r = all.get("DEMO-A"), o = { ...copy(r.order), name: "<b>x</b>" }, ds = D.freeze(o, r.chosen, [], 0), d = D.decide(D.send(ds, 0), ds, D.sampleResults(ds), "Synthetic", 0), ok = r.chosen.filter((e) => d.results[e.episode_id].ok), money = E.settle(ok, o, lib.task);
  const html = X.acceptanceHtml({ project: lib.project(), dataset: ds, delivery: d, accepted: ok, refused: r.chosen.filter((e) => !d.results[e.episode_id].ok), money, waiting: 0, task: lib.task, now: 0 });
  assert.ok(!html.includes("<b>x</b>") && html.includes("&lt;b&gt;x&lt;/b&gt;")); assert.ok(html.includes(Math.round(money.now).toLocaleString("zh-CN"))); assert.match(html, /不是真实客户的回复/);
});
