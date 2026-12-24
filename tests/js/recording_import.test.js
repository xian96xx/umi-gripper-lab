"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const K = require("./recording_kit.js"), T = K.js("recording/table.js"), I = K.js("recording/importer.js"), mp4 = K.js("recording/mp4.js"), R = K.js("recording/recording.js");
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what || ""} ${a} should be ${b} ± ${tol}`);

test("CSV: quotes, byte-order mark, separators, blank lines", () => {
  assert.deepEqual(T.parse('\ufeffa;b\r\n1;"x;""y"""\r\n\r\n2;z').rows, [["1", 'x;"y"'], ["2", "z"]]);
  assert.deepEqual(T.parse("t\tx\n0\t1\n").head, ["t", "x"]);
  assert.ok(Number.isNaN(T.number("")) && Number.isNaN(T.number("abc")) && T.number(" 1.5e2 ") === 150);
});
test("time unit comes from the column name, otherwise from the step", () => {
  assert.equal(T.timeUnit("timestamp_ns", []), 1e-9); assert.equal(T.timeUnit("time (ms)", []), 1e-3); assert.equal(T.timeUnit("t_s", []), 1);
  const steps = (d) => Float64Array.from({ length: 50 }, (_, i) => i * d);
  assert.equal(T.timeUnit("timestamp", steps(0.005)), 1); assert.equal(T.timeUnit("timestamp", steps(5)), 1e-3);
  assert.equal(T.timeUnit("timestamp", steps(5000)), 1e-6); assert.equal(T.timeUnit("timestamp", steps(5e6)), 1e-9);
});
test("frame table of an MP4: every frame, and the half second that Exo lost", async () => {
  const ego = await mp4.probe(K.disk("ego.mp4")), exo = await mp4.probe(K.disk("exo.mp4"));
  assert.equal(ego.frames.length, 319); assert.equal(ego.width, 480); assert.equal(ego.height, 360); assert.match(ego.codec, /^avc1\./); assert.equal(ego.lost, 0);
  const gaps = Array.from(exo.frames).map((t, i, a) => (i ? t - a[i - 1] : 0)), k = gaps.indexOf(Math.max(...gaps));
  near(gaps[k], 0.5, 0.001, "gap"); near(exo.frames[k - 1], 5.967, 0.002, "start of the gap");
  assert.equal(K.truth.frames ? K.truth.frames.exo : exo.frames.length, exo.frames.length);
});
test("a video that was cut off keeps only the frames whose data is there", async () => {
  const b = fs.readFileSync(path.join(K.DIR, "ego.mp4")), p = await mp4.probe(K.file("ego.mp4", b.subarray(0, b.length >> 1)));
  assert.ok(p.frames.length > 100 && p.frames.length < 319); assert.equal(p.frames.length + p.lost, 319);
  const raw = await I.read([K.file("ego.mp4", b.subarray(0, b.length >> 1)), K.disk("ee_pose.csv")], {});
  assert.match(raw.notes.join(), /文件不完整/);
});
test("something that is not a video gives no frame table", async () => {
  assert.equal(await mp4.probe(K.file("x.mp4", "hello world, this is text")), null);
  const raw = await I.read([K.file("x.mp4", "hello"), K.disk("ee_pose.csv")], { videoInfo: async () => null });
  assert.match(raw.notes.join(), /打不开这个视频/);
});
test("the sample imports completely and without a guess", async () => {
  const rec = await K.sample();
  assert.equal(rec.id, "REC-DEMO-01"); assert.equal(rec.origin, "Synthetic"); assert.deepEqual(rec.notes, []); assert.equal(rec.streams.length, 14);
  assert.equal(rec.reference.id, "ee_pose:right"); near(rec.duration, 10.65, 0.02);
  const hz = Object.fromEntries(rec.streams.map((s) => [s.id, Math.round(1 / s.step)]));
  assert.equal(hz["imu:left"], 200); assert.equal(hz["gripper:right"], 100); assert.equal(hz["ee_pose:left"], 60); assert.equal(hz["camera_pose:exo"], 30); assert.equal(hz["video:ego"], 30);
});
test("without a manifest: assumed clocks are marked, and the name is not a camera", async () => {
  const names = K.NAMES.filter((n) => n !== "manifest.json"), rec = await K.sample(names);
  assert.equal(rec.origin, ""); assert.ok(K.stream(rec, "gripper:left").assumed_clock); assert.ok(!K.stream(rec, "ee_pose:left").assumed_clock);
  const raw = await I.read([K.disk("ego.mp4"), K.disk("imu.csv")], {});
  assert.match(raw.id, /^REC-\d{8}-\d{6}$/);
  assert.equal((await I.read([K.disk("ego.mp4", "run42_ego.mp4"), K.disk("imu.csv", "run42_imu.csv")], {})).id, "run42");
});
test("one column per hand, nanoseconds, millimetres, g and degrees per second", async () => {
  const rows = [], imu = [], n = 400, t0 = 1.79e18;
  for (let i = 0; i < n; i++) { rows.push([t0 + i * 1e7, 100 + i, 0, 50, 1, 0, 0, 0, -100, i / 2, 60, 1, 0, 0, 0].join()); imu.push([t0 / 1e6 + i * 5, 0, 0, 1, 90, 0, 0].join()); }
  const head = ["timestamp_ns", ...["left", "right"].flatMap((s) => ["pos_x_mm", "pos_y_mm", "pos_z_mm", "qw", "qx", "qy", "qz"].map((k) => `${s}_${k}`))].join();
  const raw = await I.read([K.file("poses.csv", `${head}\n${rows.join("\n")}`), K.file("imu_right.csv", `time_ms,accel_x_g,accel_y_g,accel_z_g,gyro_x_dps,gyro_y_dps,gyro_z_dps\n${imu.join("\n")}`)], {}), rec = R.create(raw);
  assert.deepEqual(rec.streams.map((s) => s.id), ["ee_pose:left", "ee_pose:right", "imu:right"]);
  const left = K.stream(rec, "ee_pose:left"), g = K.stream(rec, "imu:right");
  near(left.c.x[10], 0.11, 1e-9); assert.equal(left.c.qw[0], 1); near(left.step, 0.01, 1e-5); near(left.t[0], 0, 1e-6);
  near(g.c.az[5], 9.80665, 1e-6); near(g.c.gx[5], Math.PI / 2, 1e-6); near(g.step, 0.005, 1e-4);
  assert.equal(raw.notes.filter((x) => /换算/.test(x)).length, 6);
});
test("rotation vectors, metres for the opening, a file without orientation", async () => {
  const rot = await I.read([K.file("right_pose.csv", "t,x,y,z,rx,ry,rz\n0,0,0,0.1,0,0,1.5707963\n0.02,0,0,0.1,0,0,0\n0.04,0,0,0.1,0,0,0")], {});
  near(rot.streams[0].c.qz[0], Math.SQRT1_2, 1e-6); near(rot.streams[0].c.qw[0], Math.SQRT1_2, 1e-6); assert.equal(rot.streams[0].role, "right");
  const grip = await I.read([K.file("gripper.csv", "t,opening\n0,0.08\n0.01,0.02\n0.02,0.05")], {});
  near(grip.streams[0].c.mm[0], 80, 1e-9); assert.match(grip.notes.join(), /像是米/);
  const flat = await I.read([K.file("ee.csv", "t,x,y,z\n0,0,0,0\n0.02,0,0,0")], {});
  assert.ok(flat.streams[0].no_rotation); assert.match(flat.notes.join(), /没有姿态列/);
});
test("clock steps back, empty cells and unknown files are counted, not hidden", async () => {
  const raw = await I.read([K.file("ee_pose.csv", "t_s,side,x,y,z,qx,qy,qz,qw\n0,left,0,0,0,0,0,0,1\n0.02,left,,0,0,0,0,0,1\n0.01,left,0,0,0,0,0,0,1\n0.04,left,0,0,0,0,0,0,1"), K.file("price.csv", "name,price\nfoo,3"), K.file("broken.json", "{"), K.file("a.txt2", "")], {});
  const s = raw.streams[0];
  assert.equal(s.order_errors, 1); assert.equal(s.invalid, 1); assert.deepEqual(Array.from(s.t), [0, 0.01, 0.02, 0.04]);
  assert.match(raw.notes.join("\n"), /price\.csv：找不到时间列/); assert.match(raw.notes.join("\n"), /broken\.json：不是有效的 JSON/); assert.match(raw.notes.join("\n"), /a\.txt2：不支持/);
});
test("camera names", () => {
  for (const [n, want] of [["ego.mp4", "ego"], ["head_cam", "ego"], ["third_person.mp4", "exo"], ["cam_left.mp4", "left_wrist"], ["右腕.mp4", "right_wrist"], ["GOPR0012.MP4", "other"]]) assert.equal(I.camera(n), want, n);
});
test("more files: each keeps its place, the same name replaces the old file, the recording keeps its name", async () => {
  const old = ["b.csv", "a.mp4", "c.csv"].map((n) => K.file(n, "old")), more = [K.file("d.json", "new"), K.file("dir/a.mp4", "new")], all = I.join(old, more);
  assert.deepEqual(all.map((f) => f.name), ["b.csv", "dir/a.mp4", "c.csv", "d.json"]);
  assert.equal(await all[1].text(), "new");
  assert.equal((await I.read([K.disk("imu.csv")], { id: "MY-REC" })).id, "MY-REC");
  assert.equal((await I.read(K.NAMES.map((n) => K.disk(n)), { id: "MY-REC" })).id, "REC-DEMO-01", "a manifest knows better");
});
test("corrections stay when files are added, but never against another reference clock", async () => {
  const open = async (names) => R.create(await I.read(names.map((n) => K.disk(n)), { id: "X" })), get = (rec, id) => K.stream(rec, id), place = (s, role) => { s.role = role; };
  const a = await open(["ego.mp4", "right_wrist.mp4"]); assert.equal(a.reference.id, "video:ego");
  Object.assign(get(a, "video:right_wrist"), { offset_ms: 70, confirmed: "someone", role: "left_wrist" });
  const b = await open(["ego.mp4", "right_wrist.mp4", "ee_pose.csv"]), w = get(b, "video:right_wrist"), fresh = w.same_clock;
  assert.equal(R.setClocks(b, R.clocks(a), place), false);
  assert.deepEqual([w.offset_ms, w.confirmed || "", w.same_clock, w.role], [0, "", fresh, "left_wrist"], "the offset belonged to the video clock, the camera did not");
  Object.assign(w, { offset_ms: 116, confirmed: "someone" });
  const c = await open(["ego.mp4", "right_wrist.mp4", "ee_pose.csv", "imu.csv"]);
  assert.equal(R.setClocks(c, R.clocks(b), place), true); assert.equal(get(c, "video:right_wrist").offset_ms, 116);
  const d = await open(["ego.mp4", "right_wrist.mp4", "ee_pose.csv"]);
  R.setClocks(d, R.clocks(b), place, new Set(["right_wrist.mp4"])); assert.equal(get(d, "video:right_wrist").offset_ms, 0, "a file that was replaced starts again");
});
