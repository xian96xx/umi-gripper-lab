/* What real recordings showed that the simulated sample could not. Results and conditions: docs/modules/data-viewer.md. */
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const K = require("./recording_kit.js"), I = K.js("recording/importer.js"), R = K.js("recording/recording.js"), C = K.js("recording/checks.js"), N = K.js("recording/annotation.js"), M = K.js("dataset/model.js"), { Meter } = K.js("recording/video_motion.js"), E = require("../../scripts/check_recording.js");
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what || ""} ${a} should be ${b} ± ${tol}`), row = (res, id, key) => res.streams[id].rows.find((r) => r.key === key);
/** Lines of a table of the sample, chosen and changed one by one. */
const table = (name, line) => { const [head, ...rows] = fs.readFileSync(path.join(K.DIR, name), "utf8").trim().split("\n"); return K.file(name, [head, ...rows.map((r) => line(r.split(","))).filter(Boolean).map((r) => r.join())].join("\n")); };
const manifest = (clocks) => K.file("manifest.json", JSON.stringify({ recording_id: "X", files: Object.entries(clocks).map(([file, clock]) => ({ file, clock })) }));
const look = (rec) => { for (const s of rec.streams) { const m = s.kind === "video" && K.motion[s.role]; if (m) { s.motion = { t: Float64Array.from(m.t), v: Float64Array.from(m.v, (x) => (x == null ? NaN : x)) }; s.look = { luma: m.luma, runs: m.runs, broken: [] }; } s.found = R.sync(rec, s, s.motion, K.rules); } return rec; };

test("a pose that starts late does not move the video that runs on the same clock", async () => {
  const late = [K.disk("right_wrist.mp4"), table("ee_pose.csv", (r) => (Number(r[0]) >= 3 ? r : null)), table("gripper_state.csv", (r) => r), manifest({ "right_wrist.mp4": "a", "ee_pose.csv": "a", "gripper_state.csv": "a" })];
  const rec = look(R.create(await I.read(late, {}))), v = K.stream(rec, "video:right_wrist"), g = K.stream(rec, "gripper:right");
  near(rec.duration, 7.65, 0.02); assert.ok(v.same_clock);
  near(R.frame(v, 0).time, 3, 0.02, "the recording starts in second 3 of the file"); near(R.common(v, 5), 2, 1e-9); near(R.common(g, g.t[0]), -3, 0.02);
  assert.equal(row(C.run(rec, K.rules), v.id, "coverage").status, "pass"); assert.match(rec.notes.join(), /右手末端位姿只有 7\.7 秒，同一时钟的其他数据有 10\.7 秒.*多出的 3\.0 秒/);
  v.same_clock = false; near(R.sync(rec, v, v.motion, K.rules).offset_ms, K.truth.offsets_ms.right_wrist, 15, "measured instead of trusted");
});
test("a pose in calendar time cannot vouch for the start of a video", async () => {
  const rec = R.create(await I.read([K.disk("ego.mp4"), table("ee_pose.csv", (r) => [1.79e9 + Number(r[0]), ...r.slice(1)]), manifest({ "ego.mp4": "a", "ee_pose.csv": "a" })], {}));
  assert.equal(K.stream(rec, "video:ego").same_clock, false); assert.ok(K.stream(rec, "ee_pose:left").same_clock); near(R.frame(K.stream(rec, "video:ego"), 0).time, 0, 1e-9);
});
test("files that say they share a clock are checked all the same", async () => {
  const names = ["right_wrist.mp4", "ego.mp4", "imu.csv", "ee_pose.csv", "gripper_state.csv"], rec = look(R.create(await I.read([...names.map((n) => K.disk(n)), manifest(Object.fromEntries(names.map((n) => [n, "a"])))], {}))), res = C.run(rec, K.rules), v = row(res, "video:right_wrist", "sync");
  assert.ok(rec.streams.every((s) => s.same_clock)); assert.equal(v.status, "fail"); near(v.value, K.truth.offsets_ms.right_wrist, 8); assert.match(v.note, /矛盾/); assert.equal(row(res, "imu:right", "sync").status, "fail");
  assert.equal(row(res, "video:ego", "sync"), undefined, "too uncertain to contradict anything"); assert.equal(row(res, "gripper:right", "sync"), undefined); assert.equal(row(res, rec.reference.id, "sync"), undefined);
  const s = K.stream(rec, "imu:right"); s.t = s.t.map((t) => t + 5); s.found = R.sync(rec, s, null, K.rules); const late = row(C.run(rec, K.rules), s.id, "sync"); assert.equal(late.status, "unknown"); assert.match(late.text, /标为和参考同一时钟，但两边的动作对不上/);
  s.t = s.t.map((t) => t - 5 - K.truth.offsets_ms.imu / 1000); s.found = R.sync(rec, s, null, K.rules); const good = row(C.run(rec, K.rules), s.id, "sync"); assert.equal(good.status, "pass"); assert.match(good.note, /相符/);
});
test("a hand without a pose is named, and the other hand does not stand in for it", async () => {
  const names = K.NAMES.filter((n) => !["ee_pose.csv", "camera_pose.csv"].includes(n)), rec = look(R.create(await I.read([...names.map((n) => K.disk(n)), table("ee_pose.csv", (r) => (r[1] === "left" ? r : null))], {}))), res = C.run(rec, K.rules);
  assert.deepEqual(res.missing, ["右手末端位姿"]); assert.deepEqual(res.partial, ["ee_pose"]);
  for (const id of ["video:right_wrist", "imu:right"]) { assert.match(K.stream(rec, id).found.why, /没有右手的末端位姿/); assert.equal(row(res, id, "sync").status, "unknown"); }
  near(K.stream(rec, "imu:left").found.offset_ms, K.truth.offsets_ms.imu, 3);
  const e = M.fromRecording({ rec, result: res, ann: N.clean(rec.annotation, { duration: rec.duration }), rules: K.rules, meta: { origin: "Synthetic" } });
  assert.ok(e.faulty.includes("ee_pose") && !e.modalities.includes("ee_pose"), "an order that needs poses does not get a recording with one hand missing");
  assert.deepEqual(C.run(await K.sample(), K.rules).partial, []);
});
test("limits are judged as the numbers are shown: 29.97 Hz is 30, two frames lost at that rate are 100 ms", async () => {
  const rec = await K.sample(), p = K.stream(rec, "ee_pose:right"), v = K.stream(rec, "video:left_wrist"), at = (lost) => Float64Array.from({ length: 319 }, (_, i) => ((i > 150 ? i + lost : i) * 1001) / 30000);
  p.step = 1001 / 30000; assert.deepEqual([row(C.run(rec, K.rules), p.id, "rate")].map((r) => [r.text, r.status]), [["30.0 Hz", "pass"]]); p.step = 1 / 29; assert.equal(row(C.run(rec, K.rules), p.id, "rate").status, "fail");
  v.step = 1001 / 30000; v.t = at(2); assert.deepEqual([row(C.run(rec, K.rules), v.id, "gap")].map((r) => [r.text, r.status]), [["100 ms", "pass"]]); v.t = at(3); assert.equal(row(C.run(rec, K.rules), v.id, "gap").status, "fail");
});
test("a frozen picture is found although every key frame changes it a little; creeping is not frozen", () => {
  const W = 96, H = 72, hz = 60; let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const picture = (x, noise) => Float32Array.from({ length: W * H }, (_, i) => (Math.abs((i % W) - x) < 9 && Math.abs(Math.floor(i / W) - 36) < 16 ? 230 : 100 + 60 * Math.sin((i % W) / 5)) + noise * (2 * rnd() - 1));
  const still = (x, noise, gap) => { const m = new Meter(1 / hz); for (let k = 0; k < 120; k++) { if (k === gap) m.cut(); m.add(picture(x(k), noise(k)), k / hz); } return m.still().map((r) => r.map((t) => Number(t.toFixed(2)))); };
  assert.deepEqual(still((k) => (k < 30 ? k : k < 90 ? 30 : k - 60), (k) => (k % 15 ? 0 : 3)), [[0.5, 1.5]]);
  assert.deepEqual(still((k) => 20 + k / 6, () => 1), []);
  assert.deepEqual(still(() => 30, () => 1, 60), [[0, 0.98], [1, 1.98]]);      // nothing is said about a stretch that could not be decoded
});
test("a wrist camera may stand still while only the other hand moves; the pose or the gyroscope of its own hand decides", async () => {
  const rec = await K.sample(), hold = (id, a, b) => { K.stream(rec, id).look = { luma: 120, runs: [[a, b]], broken: [] }; return row(C.run(rec, K.rules), id, "frozen"); };
  assert.equal(hold("video:left_wrist", 3, 4.2).status, "pass"); assert.equal(hold("video:right_wrist", 3.5, 4.4).status, "fail"); assert.equal(hold("video:exo", 3, 4.2).status, "fail"); assert.equal(hold("video:left_wrist", 0.9, 1.7).status, "fail");
  rec.streams = rec.streams.filter((s) => s.id !== "ee_pose:left");            // tracking lost the hand for the whole recording, as it did on the real one
  assert.equal(hold("video:left_wrist", 3, 4.2).status, "pass"); assert.equal(hold("video:left_wrist", 0.1, 0.9).status, "fail");
  rec.streams = rec.streams.filter((s) => s.id !== "imu:left");
  const r = hold("video:left_wrist", 3, 4.2); assert.equal(r.status, "unknown"); assert.match(r.text, /1\.2 秒没有变化，没有左手的末端位姿和 IMU/); near(r.at[0], 3, 1e-9); assert.equal(hold("video:left_wrist", 3, 3.4).status, "pass");
});
test("fisheye lens: same pixels as OpenCV", () => {
  const cam = { p: [0, 0, 0], q: [0, 0, 0, 1] }, cal = { fx: 336.626, fy: 336.626, cx: 480.636, cy: 358.193, distortion_model: "fisheye", distortion: [-0.0560438, -0.0599787, 0.0694283, -0.0286672] };
  // cv2.fisheye.projectPoints
  for (const [P, u] of [[[0, 0.086, 0.21965], [480.636, 482.712]], [[0.3, -0.2, 0.25], [731.983, 190.629]], [[-0.5, 0.4, 0.3], [213.178, 572.159]], [[0, 0, 1], [480.636, 358.193]]]) R.pixel(cam, cal, P).slice(0, 2).forEach((v, k) => near(v, u[k], 0.002, `${P}`));
});
test("no margin is given that is smaller than the errors seen on real recordings", async () => {
  const rec = await K.sample();
  for (const s of rec.streams) if (s.found && !s.found.why) assert.ok(s.found.pm_ms >= (s.kind === "imu" ? 2 : 8), s.id);
});
test("a head camera is left to a person when the pose of the head is missing: the head follows the hands later, which passes for a clock offset", async () => {
  // On the second real recording the hands alone gave +35 ± 13 ms for a true offset of 0, sure enough to be adopted.
  const bare = look(R.create(await I.read(K.NAMES.filter((n) => n !== "camera_pose.csv").map((n) => K.disk(n)), {}))), v = K.stream(bare, "video:ego"), again = (rec) => R.sync(rec, K.stream(rec, "video:ego"), v.motion, K.rules);
  assert.match(v.found.why, /没有同一时钟的头部位姿/); assert.equal(C.sure(v.found, 15), false); assert.equal(row(C.run(bare, K.rules), v.id, "sync").status, "unknown"); assert.ok(!K.stream(bare, "video:exo").found.why, "a camera on a stand is measured");
  v.same_clock = true; assert.equal(row(C.run(bare, K.rules), v.id, "sync"), undefined, "that it cannot be checked does not contradict the files");
  bare.calibration.cameras.ego.T_world_camera = bare.calibration.cameras.exo.T_world_camera; assert.ok(!again(bare).why, "one with a fixed position is on a stand, whatever it is called");
  const rec = await K.sample(); assert.ok(!again(rec).why); K.stream(rec, "camera_pose:ego").same_clock = false; assert.match(again(rec).why, /同一时钟/, "a head pose with a clock of its own does not help");
});
test("an opening in mm that changes little is for a person to judge, the jaw may just be small", async () => {
  // Both grippers of the second real recording work and move 4 to 10 mm. As an angle of this project's jaw that is less than the limit.
  const rec = await K.sample(), g = K.stream(rec, "gripper:right"), jaw = (half) => { g.c = { mm: Float64Array.from(g.t, (_, i) => 54 + half * Math.sin(i / 9)) }; return row(C.run(rec, K.rules), g.id, "travel"); };
  const small = jaw(5); assert.equal(small.status, "review"); assert.match(small.note, /开口变化 (9\.9|10\.0) mm/); assert.equal(jaw(0.2).status, "review"); assert.equal(jaw(25).status, "pass");
});
test("check_recording.js compares with offsets that were measured by other means", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "edl-")), dir = path.join(base, "REC"), { right_wrist, imu } = K.truth.offsets_ms;
  try {
    fs.cpSync(K.DIR, dir, { recursive: true }); fs.writeFileSync(`${dir}.motion.json`, JSON.stringify(K.motion)); fs.writeFileSync(`${dir}.truth.json`, JSON.stringify({ offsets_ms: { right_wrist, imu, "imu:left": 7 } }));
    const rec = await E.open(dir); assert.deepEqual(rec.streams.filter((s) => s.true_ms).map((s) => [s.id, s.true_ms]).sort(), [["imu:left", 7], ["imu:right", imu], ["video:right_wrist", right_wrist]]);
    for (const s of rec.streams) if (s.id !== "video:right_wrist") s.same_clock = true;
    const [got, ...rest] = E.offsets(rec); assert.equal(rest.length, 0); assert.equal(got.truth_ms, right_wrist); near(got.whole.offset_ms, right_wrist, 8); assert.ok(E.sum(got.shifted).max_error_ms < 8);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
test("check_recording.js finds known shifts and judges every fault as expected", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "edl-")), dir = path.join(base, "REC");
  try {
    fs.cpSync(K.DIR, dir, { recursive: true }); fs.writeFileSync(`${dir}.motion.json`, JSON.stringify(K.motion));
    const rec = await E.open(dir), imu = K.stream(rec, "imu:right"), right = K.stream(rec, "video:right_wrist");
    near(E.found(rec, imu, 120).offset_ms, 120 + K.truth.offsets_ms.imu, 3); near(E.found(rec, right, -45).offset_ms, K.truth.offsets_ms.right_wrist - 45, 8);
    const part = E.cut(rec, 2, 9); near(part.duration, 7, 1e-9); near(E.found(part, part.streams[rec.streams.indexOf(imu)], 0).offset_ms, K.truth.offsets_ms.imu, 5);
    // the faults of the sample itself out of the way first
    for (const s of rec.streams) if (["imu", "video"].includes(s.kind)) s.offset_ms = (s.kind === "imu" ? K.truth.offsets_ms.imu : K.truth.offsets_ms[s.role]) || 0;
    const { faults } = E.faults(rec), unsure = faults.filter((f) => f.after === "unknown"), wrong = faults.filter((f) => f.after !== "unknown" && ["fail", "review"].includes(f.after) !== f.expected);
    assert.equal(faults.length, 34); assert.deepEqual(wrong.map((f) => `${f.key} ${f.id} ${f.what}`), ["sync video:ego 标为同一时钟，其实晚 40 ms"], "a margin of 45 ms cannot contradict what the files say");
    assert.deepEqual([...new Set(unsure.map((f) => `${f.key} ${f.id}`))], ["sync video:ego", "sync imu:left"], "a margin of 45 ms and a shift of 5 s are left to a person");
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
