"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const K = require("./recording_kit.js"), A = K.js("recording/align.js"), R = K.js("recording/recording.js"), C = K.js("recording/checks.js"), N = K.js("recording/annotation.js"), P = K.js("recording/report.js"), M = K.js("dataset/model.js");
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what || ""} ${a} should be ${b} ± ${tol}`);
const row = (res, id, key) => res.streams[id].rows.find((r) => r.key === key);

test("offset of a made-up signal is found, with a small margin", () => {
  const f = (t) => Math.abs(Math.sin(1.3 * t) + 0.6 * Math.sin(3.1 * t + 1) + 0.3 * Math.sin(5.7 * t)), t = Float64Array.from({ length: 1500 }, (_, i) => i / 100), cause = { t, v: t.map(f) };
  for (const off of [-0.31, -0.04, 0, 0.123]) { const s = Float64Array.from({ length: 450 }, (_, i) => i / 30), got = A.estimate([cause], { t: s, v: s.map((x) => 2 * f(x - off) + 0.1) }, {}); near(got.offset_ms, 1000 * off, 4, "offset"); assert.ok(got.pm_ms < 5 && got.corr > 0.95); }
});
test("signals that have nothing in common give a reason instead of a number", () => {
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647), t = Float64Array.from({ length: 1500 }, (_, i) => i / 100);
  assert.match(A.estimate([{ t, v: t.map(rnd) }], { t, v: t.map(rnd) }, {}).why, /对不上/);
  assert.match(A.estimate([{ t: t.subarray(0, 5), v: t.subarray(0, 5) }], { t, v: t }, {}).why, /数据太少/);
});
test("sample: every estimate is within its own margin of the offset that was put in", async () => {
  const rec = await K.sample(), put = { "video:right_wrist": K.truth.offsets_ms.right_wrist, "imu:left": K.truth.offsets_ms.imu, "imu:right": K.truth.offsets_ms.imu };
  for (const s of rec.streams) if (!s.same_clock) { assert.ok(!s.found.why, s.id); near(s.found.offset_ms, put[s.id] || 0, Math.max(3, s.found.pm_ms), s.id); near(s.found.offset_ms, put[s.id] || 0, 8, s.id); }
});
test("less evidence never gives a wrong answer that looks sure", async () => {
  const limit = K.rules.checks.find((c) => c.key === "sync").limit;
  for (const drop of [["gripper_state.csv"], ["camera_pose.csv"], ["gripper_state.csv", "camera_pose.csv"]]) {
    const rec = await K.sample(K.NAMES.filter((n) => !drop.includes(n)));
    for (const s of rec.streams) if (s.kind === "video" && C.sure(s.found, limit)) near(s.found.offset_ms, s.role === "right_wrist" ? 120 : 0, limit, `${s.id} without ${drop}`);
  }
});
test("sample: the checks find exactly what was put in", async () => {
  const rec = await K.sample(), res = C.run(rec, K.rules), bad = (id) => res.streams[id].rows.filter((r) => r.status !== "pass").map((r) => `${r.key}:${r.status}`);
  assert.deepEqual(bad("video:exo"), ["coverage:fail", "gap:fail"]); assert.deepEqual(bad("video:right_wrist"), ["sync:fail"]); assert.deepEqual(bad("imu:left"), ["sync:fail"]); assert.deepEqual(bad("imu:right"), ["coverage:fail", "gap:fail", "sync:fail"]);
  assert.deepEqual(bad("video:ego"), ["sync:unknown"]); assert.deepEqual(bad("video:left_wrist"), []);
  for (const s of rec.streams) if (["ee_pose", "gripper", "camera_pose"].includes(s.kind)) assert.deepEqual(bad(s.id), [], s.id);
  const lost = K.truth.exo_dropped_s, at = row(res, "video:exo", "gap").at[0]; near(at, lost[0], 0.05); assert.equal(res.technical, "pass"); assert.ok(res.unusable.includes("video:exo"));
});
test("corrected offsets clear the sync findings, a person clears the unsure one", async () => {
  const rec = await K.sample();
  for (const s of rec.streams) if (C.sure(s.found, 15)) s.offset_ms = Math.round(s.found.offset_ms);
  K.stream(rec, "video:ego").confirmed = "OP-1";
  const res = C.run(rec, K.rules);
  assert.deepEqual(res.unusable, ["video:exo", "imu:right"]); assert.match(row(res, "video:ego", "sync").note, /OP-1 人工确认/);
});
test("a missing kind of data is listed, a dead gripper fails, an unreadable value is not a pass", async () => {
  const rec = await K.sample(["ego.mp4", "imu.csv", "ee_pose.csv", "calibration.json"]);
  let res = C.run(rec, K.rules); assert.deepEqual(res.missing, ["夹爪开合"]); assert.notEqual(res.technical, "fail");
  const all = await K.sample(), g = K.stream(all, "gripper:right"); g.c.deg = g.c.deg.map(() => 3); res = C.run(all, K.rules);
  assert.equal(row(res, "gripper:right", "travel").status, "fail"); assert.equal(res.technical, "fail"); assert.match(res.reasons.join(), /右手夹爪开合不通过/);
  const v = K.stream(all, "video:ego"); v.look = null; assert.equal(row(C.run(all, K.rules), "video:ego", "light").status, "unknown");
});
test("what is wrong with a stream has one name for every hand and camera, and an order can accept it by that name", async () => {
  const run = async (f, names) => { const rec = await K.sample(names); f(rec); return C.run(rec, K.rules); }, of = (res, id) => [...new Set(res.streams[id].faults.map((f) => f.zh))], both = (rec, f) => { for (const id of ["gripper:left", "gripper:right"]) f(K.stream(rec, id)); };
  for (const kind of [...K.rules.essential_kinds, "video"]) for (const c of K.rules.checks) if (c.severity === "fail" && (!c.kinds || c.kinds.includes(kind))) assert.equal(K.rules.problems.filter((p) => (!p.kind || p.kind === kind) && p.checks.includes(c.key)).length, 1, `one name for ${c.key} of ${kind}`);
  assert.equal(new Set(K.rules.problems.map((p) => p.zh)).size, K.rules.problems.length); assert.ok(K.rules.problems.every((p) => K.rules.accepted_as_zh[p.accepted_as]));
  let res = await run(() => {}); assert.deepEqual([of(res, "video:exo"), of(res, "video:right_wrist"), of(res, "imu:left"), of(res, "video:left_wrist")], [["视频丢帧"], ["时差超限"], ["时差超限"], []]);
  assert.deepEqual(res.streams["video:ego"].faults, [{ zh: "剩余时差没有核对", fail: false, accepted_as: null }], "what could not be worked out is not the same as beyond the limit");
  res = await run((rec) => both(rec, (g) => { g.c.deg = g.c.deg.map(() => 3); })); assert.deepEqual(res.reasons, ["左手夹爪开合、右手夹爪开合不通过"]); assert.deepEqual([of(res, "gripper:left"), of(res, "gripper:right")], [["夹爪开合不通过"], ["夹爪开合不通过"]]); assert.ok(res.problems.includes("夹爪开合不通过"));
  res = await run((rec) => { K.stream(rec, "ee_pose:left").c.x[200] += 0.5; const q = K.stream(rec, "ee_pose:right"); q.c.qw = q.c.qw.map((v) => 2 * v); K.stream(rec, "video:left_wrist").look.luma = 40; delete rec.calibration.cameras.exo; });
  assert.deepEqual([of(res, "ee_pose:left"), of(res, "ee_pose:right"), of(res, "video:left_wrist"), of(res, "video:exo")], [["末端位姿跳变"], ["末端位姿缺失或出错"], ["画面太暗"], ["视频丢帧", "相机标定要复核"]]);
  res = await run(() => {}, K.NAMES.filter((n) => !n.endsWith(".mp4"))); assert.deepEqual(res.reasons, ["没有视频"]); assert.ok(res.problems.includes("没有视频") && K.rules.problems.some((p) => p.zh === "没有视频"));
});
test("a picture that stands still counts only while a hand moves; damaged stretches count as missing", async () => {
  const rec = await K.sample(), v = K.stream(rec, "video:left_wrist");
  v.look = { luma: 120, runs: [[0.0, 0.02], [0.9, 1.7]], broken: [] }; assert.equal(row(C.run(rec, K.rules), "video:left_wrist", "frozen").status, "fail");
  for (const s of rec.streams) for (const k of s.kind === "ee_pose" ? ["x", "y", "z"] : s.kind === "imu" ? ["gx", "gy", "gz"] : []) s.c[k] = s.c[k].map(() => 0.1 * (s.kind === "ee_pose"));
  assert.equal(row(C.run(rec, K.rules), "video:left_wrist", "frozen").status, "pass");
  v.look = { luma: 120, runs: [], broken: [[6, 7]] }; const c = row(C.run(rec, K.rules), "video:left_wrist", "coverage"); near(c.value, 100 * (1 - 1 / rec.duration), 0.5); assert.match(c.note, /1\.00 秒是文件损坏/);
});
test("a video that nobody has looked at yet is not one that cannot be read", async () => {
  const rec = await K.sample(), v = K.stream(rec, "video:left_wrist"), why = (motion) => R.sync(rec, v, motion, K.rules).why;
  assert.equal(why(undefined), "画面还没有分析"); assert.match(why(null), /浏览器解不了这个视频/);
});
test("frame and pose lookup respect holes and offsets", async () => {
  const rec = await K.sample(), exo = K.stream(rec, "video:exo"), hand = K.stream(rec, "ee_pose:right");
  assert.equal(R.frame(exo, 6.2), null); assert.equal(R.frame(exo, 1.01).index, 30);
  exo.offset_ms = 100; assert.equal(R.frame(exo, 1.01).index, 33); assert.equal(R.pose(hand, 99), null);
  const q = R.pose(hand, 3.333).q; near(Math.hypot(...q), 1, 1e-9);
});
test("the recorded hand lands on the picture where the camera says it is", async () => {
  const rec = await K.sample(), cal = rec.calibration.cameras;
  for (const role of ["ego", "exo"]) { const u = R.pixel(R.cameraPose(rec, role, 4.2), cal[role], R.pose(K.stream(rec, "ee_pose:right"), 4.2).p); assert.ok(u[0] > 0 && u[0] < 480 && u[1] > 0 && u[1] < 360, `${role} ${u}`); }
  // tracked pose and calibration of a wrist camera must agree
  const tracked = R.cameraPose(rec, "right_wrist", 4.2), hand = R.pose(K.stream(rec, "ee_pose:right"), 4.2), fixed = R.compose(hand, R.fromMatrix(cal.right_wrist.T_ee_camera));
  tracked.p.forEach((v, i) => near(v, fixed.p[i], 0.003, "wrist camera")); assert.equal(R.pixel(tracked, cal.ego, tracked.p), null);
});

test("labels: marking, splitting, moving edges never leaves holes or overlaps, and never changes the old state", () => {
  const a = N.clean({ segments: [{ start_s: 0, end_s: 4, phase: "approach", hand: "right" }] }, { duration: 10 }), frozen = JSON.stringify(a);
  const b = N.mark(a, "right", 1.5, "grasp", 10); assert.deepEqual(b.segments.map((s) => [s.start_s, s.end_s, s.phase]), [[0, 1.5, "approach"], [1.5, 4, "grasp"]]);
  const c = N.mark(b, "right", 5, "place", 10); assert.deepEqual(c.segments.at(-1).end_s, 10);
  const d = N.moveEdge(c, 0, "end", 2.2); assert.equal(d.segments[1].start_s, 2.2); assert.equal(N.moveEdge(c, 0, "end", 99).segments[0].end_s, 3.95);
  assert.throws(() => N.split(c, 0, 0.01), /中间/); assert.equal(N.split(c, 0, 0.7).segments.length, 4); assert.equal(JSON.stringify(a), frozen);
  assert.equal(N.mark(c, "left", 1, "hold", 10).segments.filter((s) => s.hand === "right").length, 3);
});
test("labels: recovery time, and labels that contradict each other", async () => {
  const rec = await K.sample(), a = N.clean(rec.annotation, { duration: rec.duration }), r = N.review(a, rec.duration, K.rules.annotation);
  assert.deepEqual(r.notes, []); near(r.recoveries[0].seconds, 2.4, 0.02); assert.ok(r.labelled_pct > 99);
  assert.match(N.review({ ...a, outcome: "success" }, rec.duration, K.rules.annotation).notes.join(), /恢复后成功/);
  assert.match(N.review(N.removeEvent(a, 1), rec.duration, K.rules.annotation).notes.join(), /没有对应的恢复/);
  assert.match(N.review(N.removeSegment(N.removeSegment(a, 0), 0), rec.duration, K.rules.annotation).notes.join(), /只标了/);
});
test("report: page, table and aligned data say the same as the checks", async () => {
  const rec = await K.sample(), result = C.run(rec, K.rules), ann = N.clean(rec.annotation, { duration: rec.duration }), x = { rec, result, ann, rules: K.rules, meta: { origin: "Synthetic", task_id: "HOM-007" } };
  const j = P.json(x); assert.equal(j.technical, result.technical); assert.equal(j.streams.length, 14); assert.equal(j.annotation.recoveries.length, 1); assert.ok(j.streams.every((s) => s.checks.length));
  const lines = P.aligned(x, 30).trim().split("\n"), head = lines[0].split(","), at = (T, k) => lines[1 + Math.round(30 * T)].split(",")[head.indexOf(k)];
  assert.equal(lines.length, Math.floor(rec.duration * 30) + 2); assert.equal(at(6.2, "exo_frame"), ""); assert.equal(at(1, "ego_frame"), "30"); assert.equal(at(3, "phase_left"), "hold");
  assert.equal(P.csv(x).trim().split("\r\n").length, 1 + rec.streams.reduce((a, s) => a + result.streams[s.id].rows.length, 0));
  const html = P.html({ ...x, meta: { origin: "Synthetic", operator_id: "<img src=x>" } }); assert.ok(!html.includes("<img")); assert.match(html, /右腕视频/); assert.match(html, /计算方法/);
});
test("a checked recording becomes an episode; a modality with one bad stream is not offered", async () => {
  const rec = await K.sample();
  for (const s of rec.streams) if (C.sure(s.found, 15)) s.offset_ms = Math.round(s.found.offset_ms);
  K.stream(rec, "video:ego").confirmed = "OP-1";
  const ann = N.clean(rec.annotation, { duration: rec.duration }), e = M.fromRecording({ rec, result: C.run(rec, K.rules), ann, rules: K.rules, meta: { origin: "Synthetic", operator_id: "OP-SIM", consent: true } });
  assert.deepEqual(e.faulty, ["exo_video", "imu"]); assert.deepEqual(e.modalities, ["ego_video", "wrist_video", "ee_pose", "gripper", "camera_pose", "calibration"]);
  assert.equal(e.outcome, "recovered_success"); assert.equal(e.failures, 1); assert.equal(e.recoveries, 1); near(e.raw_s, 10.65, 0.02); assert.ok(e.processed_s <= e.raw_s && e.processed_s > 10); assert.equal(e.commercial, false);
});
test("a curve without a single number has no scale, a flat one still has a height", () => {
  assert.equal(A.scale([]), null); assert.equal(A.scale([[NaN, Infinity], []]), null);
  assert.deepEqual(A.scale([[2, NaN, 5], [3]]), { min: 0, max: 5 }); assert.deepEqual(A.scale([[9.7, 9.9]], false), { min: 9.7, max: 9.9 }); assert.deepEqual(A.scale([[0, 0]]), { min: 0, max: 1 });
});
