/* A person looks at a finding that asks for a look and accepts it: what that allows, what it never allows, and when it ends. */
"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const K = require("./recording_kit.js"), I = K.js("recording/importer.js"), R = K.js("recording/recording.js"), C = K.js("recording/checks.js"), N = K.js("recording/annotation.js"), P = K.js("recording/report.js"), M = K.js("dataset/model.js"), X = K.js("dataset/exports.js"), D = K.js("dataset/delivery.js"), createSelector = K.js("dataset/select.js");
const AT = "2026-12-28T03:04:05.000Z", OK = { by: "复核员", why: "只用画面，不需要内参", at: AT };
const row = (res, id, key) => res.streams[id].rows.find((r) => r.key === key), accept = (rec, id, key, x = OK) => C.accept(K.stream(rec, id), row(C.run(rec, K.rules), id, key), x);
/** The sample, but the calibration file knows only the other cameras. */
async function without(...roles) { const rec = await K.sample(); for (const r of roles) delete rec.calibration.cameras[r]; return rec; }
const bundle = (rec, meta) => ({ rec, result: C.run(rec, K.rules), ann: N.clean(rec.annotation, { duration: rec.duration }), rules: K.rules, meta: { origin: "Synthetic", ...meta } });

test("an accepted finding makes the stream usable, keeps its value and limit, and is not called a pass", async () => {
  const rec = await without("left_wrist"), before = C.run(rec, K.rules), old = row(before, "video:left_wrist", "calibration");
  assert.deepEqual([old.status, old.text, old.limit], ["review", "没有内参", "一致"]); assert.ok(before.unusable.includes("video:left_wrist"));
  accept(rec, "video:left_wrist", "calibration");
  const res = C.run(rec, K.rules), now = row(res, "video:left_wrist", "calibration");
  assert.deepEqual([now.status, now.machine, now.text, now.limit], ["confirmed", "review", "没有内参", "一致"]); assert.match(now.note, /复核员 人工确认：只用画面，不需要内参/);
  assert.equal(res.streams["video:left_wrist"].status, "confirmed"); assert.ok(res.modalities.includes("video:left_wrist") && !res.unusable.includes("video:left_wrist"));
  assert.deepEqual(res.confirmed, [{ stream: "video:left_wrist", stream_zh: "左腕视频", check: "calibration", check_zh: "相机标定", value_zh: "没有内参", limit_zh: "一致", machine_status: "review", by: "复核员", at: AT, reason_zh: "只用画面，不需要内参" }]);
  assert.equal(P.verdict(before), "待复核", "no other video is good"); assert.equal(P.verdict(res), "合格（含人工确认）"); assert.doesNotMatch(P.because(res), /都通过了检查/); assert.match(P.because(res), /1 项是人工确认，不算检查通过/);
  C.withdraw(K.stream(rec, "video:left_wrist"), "calibration"); assert.deepEqual(C.run(rec, K.rules), before);
});
test("a confirmation needs a name and a reason, and works only for what a person is asked to look at", async () => {
  const rec = await without("exo"), exo = K.stream(rec, "video:exo"), res = C.run(rec, K.rules);
  assert.throws(() => accept(rec, "video:exo", "calibration", { ...OK, by: " " }), /确认人/); assert.throws(() => accept(rec, "video:exo", "calibration", { ...OK, why: "" }), /理由/);
  for (const [id, key, status] of [["video:exo", "gap", "fail"], ["video:ego", "sync", "unknown"], ["video:exo", "light", "pass"]]) { assert.equal(row(res, id, key).status, status); assert.throws(() => accept(rec, id, key), /要复核/); }
  assert.deepEqual(exo.accepted, {});
  // not even when the stored record says so
  exo.accepted = Object.fromEntries(["coverage", "gap"].map((k) => { const r = row(res, exo.id, k); return [k, { ...OK, text: r.text, limit: r.limit }]; }));
  accept(rec, "video:exo", "calibration"); const now = C.run(rec, K.rules);
  assert.deepEqual(["coverage", "gap", "calibration"].map((k) => row(now, exo.id, k).status), ["fail", "fail", "confirmed"]); assert.ok(now.unusable.includes(exo.id), "a stream with a failure left stays out");
});
test("another value or another limit has to be accepted again", async () => {
  const rec = await K.sample(), v = K.stream(rec, "video:left_wrist"), g = K.stream(rec, "gripper:right"), strict = JSON.parse(JSON.stringify(K.rules));
  v.look = { ...v.look, luma: 40 }; accept(rec, v.id, "light", { ...OK, why: "夜班场景" }); assert.equal(row(C.run(rec, K.rules), v.id, "light").status, "confirmed");
  v.look = { ...v.look, luma: 31 }; let r = row(C.run(rec, K.rules), v.id, "light"); assert.equal(r.status, "review"); assert.equal(r.lapsed.text, "40"); assert.ok(C.run(rec, K.rules).unusable.includes(v.id));
  v.look = { ...v.look, luma: 40 }; strict.checks.find((c) => c.key === "light").limit = 80; r = row(C.run(rec, strict), v.id, "light"); assert.equal(r.status, "review"); assert.match(r.lapsed.limit, /60/);
  // the sentence of a gripper that opens a few millimetres
  g.c = { mm: g.t.map((t) => 30 + 4 * Math.sin(t)) }; accept(rec, g.id, "travel"); assert.equal(C.run(rec, K.rules).technical, "pass"); g.c = { mm: g.t.map((t) => 30 + 1 * Math.sin(t)) }; assert.equal(C.run(rec, K.rules).technical, "review");
});
test("accepted findings follow the rule of the corrections: kept when files are added, dropped with another reference clock or a replaced file", async () => {
  const open = async (names) => { const rec = R.create(await I.read(names.map((n) => K.disk(n)), { id: "X" })); for (const s of rec.streams) if (s.kind === "video") s.look = { luma: 120, runs: [], broken: [] }; return rec; }, place = (s, role) => { s.role = role; }, state = (rec) => row(C.run(rec, K.rules), "video:right_wrist", "calibration").status;
  const names = ["ego.mp4", "right_wrist.mp4", "ee_pose.csv"], a = await open(names); assert.equal(state(a), "review"); accept(a, "video:right_wrist", "calibration"); assert.equal(state(a), "confirmed");
  const saved = JSON.parse(JSON.stringify(R.clocks(a)));                                                        // as it comes back from the browser
  const b = await open([...names, "imu.csv"]); assert.equal(R.setClocks(b, saved, place), true); assert.equal(state(b), "confirmed"); assert.equal(K.stream(b, "video:right_wrist").accepted.calibration.by, "复核员");
  const c = await open(names); R.setClocks(c, saved, place, new Set(["right_wrist.mp4"])); assert.equal(state(c), "review", "a file that was replaced starts again");
  const d = await open(["ego.mp4", "right_wrist.mp4"]); assert.equal(R.setClocks(d, saved, place), false); assert.equal(state(d), "review", "another reference clock");
  // undo works on snapshots, so an old one must not change with the recording; records from before there were confirmations still open
  const undo = R.clocks(a); C.withdraw(K.stream(a, "video:right_wrist"), "calibration"); assert.equal(state(a), "review"); R.setClocks(a, undo, place); assert.equal(state(a), "confirmed");
  R.setClocks(a, { reference: saved.reference, streams: { "video:right_wrist": [0, "", false, "right_wrist"] } }, place); assert.equal(state(a), "review");
});
test("a clock confirmed by its own tick is shown as confirmed too, with what the machine found", async () => {
  const rec = await K.sample(), ego = K.stream(rec, "video:ego"), was = row(C.run(rec, K.rules), ego.id, "sync"); ego.confirmed = "OP-1";
  const r = row(C.run(rec, K.rules), ego.id, "sync"); assert.deepEqual([r.status, r.machine, r.text, r.value], ["confirmed", "unknown", was.text, null]); assert.match(was.text, /估算不可靠/);
  C.withdraw(ego, "sync"); assert.equal(ego.confirmed, ""); assert.equal(row(C.run(rec, K.rules), ego.id, "sync").status, "unknown");
});
test("the three reports say who accepted what, when and why", async () => {
  const rec = await without("left_wrist"); accept(rec, "video:left_wrist", "calibration", { by: "<b>甲</b>", why: '=HYPERLINK("x")', at: AT }); K.stream(rec, "video:ego").confirmed = "OP-1";
  const x = bundle(rec), j = JSON.parse(JSON.stringify(P.json(x))), s = j.streams.find((q) => q.id === "video:left_wrist"), q = s.checks.find((c) => c.key === "calibration");
  assert.deepEqual(j.confirmed.map((c) => [c.stream, c.check, c.by, c.at, c.reason_zh]), [["video:ego", "sync", "OP-1", null, "看过画面，确认对齐"], ["video:left_wrist", "calibration", "<b>甲</b>", AT, '=HYPERLINK("x")']]);
  assert.deepEqual([s.status, q.status, q.text_zh, q.limit], ["confirmed", "confirmed", "没有内参", "一致"]); assert.ok(j.usable_streams.includes("video:left_wrist"));
  const lines = P.csv(x).split("\r\n"), mine = lines.filter((l) => l.includes("人工确认")); assert.match(lines[0], /"confirmed_by","confirmed_at","confirmed_reason"$/); assert.equal(mine.length, 2);
  assert.ok(mine[1].includes(`"没有内参","一致"`) && mine[1].endsWith(`"<b>甲</b>","${AT}","'=HYPERLINK(""x"")"`), mine[1]); assert.ok(lines.every((l) => l.includes("人工确认") || !/甲|OP-1/.test(l)));
  const html = P.html(x); assert.ok(!html.includes("<b>甲") && html.includes("&lt;b&gt;甲")); assert.match(html, /<p class="big confirmed">数据技术质量：合格（含人工确认）/); assert.match(html, /相机标定 没有内参（要求 一致），人工确认/); assert.match(html, /<h2>人工确认<\/h2>/); assert.doesNotMatch(html, /必需的数据都通过了检查/);
  assert.doesNotMatch(P.html(bundle(await K.sample())), /人工确认/);
});
test("the episode and its quality report carry the confirmation; an order that asks for calibration does not take it", async () => {
  const rec = await without("left_wrist"); for (const s of rec.streams) if (C.sure(s.found, 15)) s.offset_ms = Math.round(s.found.offset_ms); K.stream(rec, "video:ego").confirmed = "OP-1";
  const meta = { operator_id: "OP-SIM", consent: true, commercial: true, deidentified: true }, make = () => M.fromRecording(bundle(rec, meta)); assert.ok(make().faulty.includes("wrist_video"));
  accept(rec, "video:left_wrist", "calibration"); const e = { ...make(), task_id: "T1" }; assert.ok(e.modalities.includes("wrist_video") && !e.faulty.includes("wrist_video"));
  assert.deepEqual(e.confirmed.map((c) => [c.stream, c.modality, c.check, c.by, c.reason_zh]), [["video:ego", "ego_video", "sync", "OP-1", "看过画面，确认对齐"], ["video:left_wrist", "wrist_video", "calibration", "复核员", "只用画面，不需要内参"]]);
  const task = { task_id: "T1", domain: "家庭", scene: "厨房", skills: ["抓取"] }, t = X.tables({ project: { project_id: "P" }, orders: [], tasks: [task], episodes: [e], datasets: [], deliveries: [] });
  assert.deepEqual(X.broken(t), []); const c = t.quality_reports[0].confirmed[1]; assert.deepEqual([c.stream_id, c.value_zh, c.limit_zh, c.by, c.at, c.reason_zh], [`${e.episode_id}/video:left_wrist`, "没有内参", "一致", "复核员", AT, "只用画面，不需要内参"]);
  assert.equal(t.sensor_streams.find((s) => s.stream_id === c.stream_id).status, "confirmed");
  const S = createSelector({ rules: K.json("configs", "dataset_rules.json"), task: () => task }), order = (...modalities) => ({ modalities, technical: ["pass"], outcomes: [e.outcome], behaviors: [e.behavior], min_labelled_pct: 0, origins: ["Synthetic"], licence: {}, domains: { 家庭: 1 } }), none = { busy: () => null, refused: () => null }, why = (...m) => S.reasons(e, order(...m), none).map((r) => r.zh);
  assert.deepEqual(why("wrist_video", "gripper"), []); assert.deepEqual(why("ego_video", "calibration"), [], "this camera is calibrated, only its clock was confirmed"); assert.deepEqual(why("wrist_video", "calibration"), ["缺少必需模态：腕部视频的标定（只有人工确认）"]);
  // a frozen version notices when a confirmation changes; one without confirmations keeps the fingerprint it had before they existed
  const ds = D.freeze({ order_id: "O" }, [e], [], 0), other = { ...e, confirmed: e.confirmed.map((c) => ({ ...c, reason_zh: "别的理由" })) }, seen = (x) => D.verify(ds, new Map([[e.episode_id, x]])).altered; assert.deepEqual(seen(e), []); assert.deepEqual(seen(other), [e.episode_id]);
  const { confirmed, ...old } = e; assert.equal(D.freeze({ order_id: "O" }, [{ ...e, confirmed: [] }], [], 0).checksum, D.freeze({ order_id: "O" }, [old], [], 0).checksum); assert.equal(D.freeze({ order_id: "O" }, [old], [], 0).rows[0][2], D.hash(JSON.stringify(D.FIELDS.map((k) => old[k]))));
});
