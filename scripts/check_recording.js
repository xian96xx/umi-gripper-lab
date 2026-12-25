/* How far can the offsets and the 14 checks of the Data Viewer be trusted on a given recording?
 *
 *   python scripts/convert_umi_recording.py FOLDER --motion      measure the pictures once, writes FOLDER.motion.json
 *   node scripts/check_recording.js FOLDER [--json OUT.json]
 *
 * Works with any folder the page can import. It needs a manifest that names the clock of every file: streams of one device
 * share a clock, so their true offset is taken to be zero. Where it was measured by other means, FOLDER.truth.json has the result,
 * { "offsets_ms": { "right_wrist": -6.1, "imu:left": 2.2 } }, by role of a video, id of a stream or kind of data.
 * That known offset is what the estimates are compared with, in three ways:
 *   whole   the recording as it is
 *   shifted the same after moving a stream by a known number of milliseconds
 *   pieces  short stretches of it, with a known shift. Pieces of one recording are not independent samples.
 * Moving a stream proves that a shift is found; it does not add a sample, because the error stays the same.
 * After that, one fault at a time is put into the recording, once clearly beyond the limit of a check and once within it.
 * A check that already reports the recording as it is cannot show that it finds the fault: those are counted apart. */
"use strict";
const fs = require("node:fs"), path = require("node:path"), ROOT = path.join(__dirname, "..");
const js = (f) => require(path.join(ROOT, "web", "js", "recording", f)), I = js("importer.js"), R = js("recording.js"), C = js("checks.js"), A = js("align.js"), { median } = js("table.js");
const rules = JSON.parse(fs.readFileSync(path.join(ROOT, "configs", "recording_checks.json"), "utf8")), LIMIT = rules.checks.find((c) => c.key === "sync").limit;
const SHIFTS = [-300, -120, -45, -20, 20, 45, 120, 300], PIECES = [10, 20], PIECE_SHIFTS = [-120, 0, 45];

const disk = (dir, name) => { const b = new Blob([fs.readFileSync(path.join(dir, name))]); return { name, size: b.size, lastModified: 0, slice: (a, z) => b.slice(a, z), text: () => b.text() }; };
/** Imports the files of one device only, or all of them. Every stream but the pose, the opening and the camera pose counts as not yet aligned. */
async function open(dir, clock) {
  const m = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")), names = m.files.filter((f) => !clock || !f.clock || f.clock === clock).map((f) => f.file);
  const beside = (what) => (fs.existsSync(`${dir}.${what}.json`) ? JSON.parse(fs.readFileSync(`${dir}.${what}.json`, "utf8")) : {}), pictures = beside("motion"), known = beside("truth").offsets_ms || {};
  const rec = R.create(await I.read([...names, "manifest.json"].map((n) => disk(dir, n)), {}));
  for (const s of rec.streams) {
    s.true_ms = known[s.id] ?? (s.kind === "video" ? known[s.role] : known[s.kind]) ?? 0;
    const q = s.kind === "video" && pictures[s.file.replace(/\.[^.]+$/, "")];
    s.motion = q ? { t: Float64Array.from(q.t), v: Float64Array.from(q.v, (x) => (x == null ? NaN : x)) } : null;
    if (q) s.look = { luma: q.luma, runs: q.runs.map((r) => r.map((t) => t - s.zero_s)), broken: q.broken || [] };
    if (s.zero_s) { s.t = s.t.map((t) => t - s.zero_s); if (q) s.motion.t = s.motion.t.map((t) => t - s.zero_s); s.zero_s = 0; }      // nothing is played here
    if (clock && ["video", "imu"].includes(s.kind)) s.same_clock = false;
  }
  return rec;
}
const map = (o, f) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));
/** The stretch from a to b as a recording of its own. */
function cut(rec, a, b) {
  const part = (t) => [A.before(t, a - 1e-9) + 1, A.before(t, b) + 1], out = { ...rec, duration: b - a };
  out.streams = rec.streams.map((s) => { const [i, j] = part(s.t), [p, q] = s.motion ? part(s.motion.t) : [0, 0]; return { ...s, t: s.t.slice(i, j).map((x) => x - a), c: s.c && map(s.c, (v) => v.slice(i, j)), motion: s.motion && { t: s.motion.t.slice(p, q).map((x) => x - a), v: s.motion.v.slice(p, q) } }; });
  out.reference = out.streams[rec.streams.indexOf(rec.reference)];
  return out;
}
/** Offset found for a stream after its time stamps were moved by ms. */
function found(rec, s, ms) {
  const late = (x) => x && { ...x, t: x.t.map((v) => v + ms / 1000) }, moved = late(s);
  return R.sync({ ...rec, streams: rec.streams.map((x) => (x === s ? moved : x)) }, moved, late(s.motion), rules);
}
/** What a list of { got, truth } says about the estimator. "sure" is what the page would adopt without asking a person. */
function sum(list) {
  const known = list.filter((x) => !x.got.why), sure = known.filter((x) => C.sure(x.got, LIMIT)), err = (l) => l.map((x) => Math.abs(x.got.offset_ms - x.truth));
  return { tries: list.length, answered: known.length, inside_margin: known.filter((x) => Math.abs(x.got.offset_ms - x.truth) <= x.got.pm_ms).length, sure: sure.length, sure_but_wrong: err(sure).filter((e) => e > LIMIT).length, median_error_ms: median(err(sure)), max_error_ms: sure.length ? Math.max(...err(sure)) : NaN, max_error_all_ms: known.length ? Math.max(...err(known)) : NaN };
}

function offsets(rec) {
  return rec.streams.filter((s) => !s.same_clock && (s.kind === "imu" || s.motion)).map((s) => {
    const truth_ms = s.true_ms || 0, at = (r, x, ms) => ({ truth: truth_ms + ms, got: found(r, x, ms) }), pieces = {};
    for (const len of PIECES) {
      const list = [];
      for (let a = 0; a + len <= rec.duration + 0.05; a += len / 2) { const p = cut(rec, a, a + len); list.push({ from: a, ...at(p, p.streams[rec.streams.indexOf(s)], PIECE_SHIFTS[list.length % PIECE_SHIFTS.length]) }); }
      if (list.length) pieces[len] = { ...sum(list), list };
    }
    return { id: s.id, label: s.label, truth_ms, whole: found(rec, s, 0), shifted: SHIFTS.map((ms) => at(rec, s, ms)), pieces };
  });
}

/* ---- faults: [check, stream kind, what, change, should it be reported] ---- */
const keep = (s, f) => { const i = Array.from(s.t.keys()).filter(f); return { ...s, t: Float64Array.from(i, (k) => s.t[k]), c: s.c && map(s.c, (v) => Float64Array.from(i, (k) => v[k])) }; };
const hole = (ms) => (s, rec) => { const a = rec.duration / 2; return keep(s, (k) => !(s.t[k] > a && s.t[k] < a + ms / 1000 - s.step)); };
const to = (hz) => (s) => every(Math.max(1, Math.round(1 / s.step / hz)))(s);
const every = (n) => (s) => { const x = keep(s, (k) => k % n === 0); x.step = A.usual(x.t); return x; };
const values = (s, f) => ({ ...s, c: Object.fromEntries(Object.entries(s.c).map(([k, v]) => [k, v.map((x, i) => f(k, x, i))])) });
const empty = (share) => (s) => ({ ...s, invalid: Math.round(share * s.rows) });
const wobble = (share, size) => (s) => { let n = 1; const rnd = () => ((n = (n * 16807) % 2147483647) / 2147483647); return { ...s, t: s.t.map((x) => (rnd() < share ? x + size * s.step : x)) }; };
const late = (ms) => (s) => ({ ...s, t: s.t.map((x) => x + ms / 1000), motion: s.motion && { ...s.motion, t: s.motion.t.map((x) => x + ms / 1000) } });
const named = (ms) => (s) => ({ ...late(ms)(s), same_clock: true });
const FAULTS = [
  ["rate", "video", "抽帧到 20 帧/秒", (s) => every(Math.round(1 / s.step / 20))(s), 1], ["rate", "video", "抽帧到 30 帧/秒", to(30), 0], ["rate", "ee_pose", "降到相机的 29.97 Hz", (s) => ({ ...s, step: 1001 / 30000 }), 0],
  ["rate", "imu", "降到 50 Hz", every(4), 1], ["coverage", "video", "丢掉 3% 的时长", (s, r) => hole(30 * r.duration)(s, r), 1], ["coverage", "imu", "丢掉 1% 的时长", (s, r) => hole(10 * r.duration)(s, r), 0],
  ["gap", "video", "缺 200 ms", hole(200), 1], ["gap", "video", "缺 80 ms", hole(80), 0], ["gap", "video", "30 帧/秒里丢 2 帧", (s, r) => hole(100)(to(30)(s), r), 0], ["gap", "imu", "缺 150 ms", hole(150), 1], ["gap", "ee_pose", "缺 150 ms", hole(150), 1],
  ["jitter", "video", "一成的帧晚半帧", wobble(0.1, 0.5), 1], ["jitter", "video", "一成的帧晚 0.1 帧", wobble(0.1, 0.1), 0], ["order", "imu", "时间戳倒退 1 处", (s) => ({ ...s, order_errors: 1 }), 1],
  ["invalid", "ee_pose", "1% 空值", empty(0.01), 1], ["invalid", "ee_pose", "0.3% 空值", empty(0.003), 0],
  ["sync", "video", "晚 40 ms", late(40), 1], ["sync", "video", "早 40 ms", late(-40), 1], ["sync", "video", "晚 5 ms", late(5), 0], ["sync", "imu", "晚 40 ms", late(40), 1], ["sync", "imu", "晚 5 ms", late(5), 0],
  ["sync", "video", "标为同一时钟，其实晚 40 ms", named(40), 1], ["sync", "video", "标为同一时钟，晚 5 ms", named(5), 0], ["sync", "imu", "标为同一时钟，其实晚 5 秒", named(5000), 1],
  ["speed", "ee_pose", "定位跳 10 cm", (s) => values(s, (k, x, i) => (k === "x" && i >= s.t.length >> 1 ? x + 0.1 : x)), 1], ["speed", "ee_pose", "定位跳 2 cm", (s) => values(s, (k, x, i) => (k === "x" && i >= s.t.length >> 1 ? x + 0.02 : x)), 0],
  ["rotation", "ee_pose", "四元数只存两位小数", (s) => values(s, (k, x) => (k[0] === "q" ? Math.round(x * 100) / 100 : x)), 0], ["rotation", "ee_pose", "四元数少一列", (s) => values(s, (k, x) => (k === "qw" ? 0 : x)), 1],
  ["travel", "gripper", "编码器不动，只有噪声", (s) => values(s, (k, x, i) => 30 + 0.2 * Math.sin(i)), 1], ["gravity", "imu", "量程设错，读数减半", (s) => values(s, (k, x) => (k[0] === "a" ? x / 2 : x)), 1],
  ["calibration", "video", "用了别的分辨率的标定", (s) => ({ ...s, video: { ...s.video, width: 2 * s.video.width } }), 1], ["light", "video", "亮度降到 25%", (s) => ({ ...s, look: s.look && { ...s.look, luma: s.look.luma / 4 } }), 1],
  ["frozen", "video", "画面停 0.8 秒", (s, r) => ({ ...s, look: s.look && { ...s.look, runs: [[r.duration / 2, r.duration / 2 + 0.8]] } }), 1], ["frozen", "video", "画面停 0.3 秒", (s, r) => ({ ...s, look: s.look && { ...s.look, runs: [[r.duration / 2, r.duration / 2 + 0.3]] } }), 0],
];
function judged(rec) { for (const s of rec.streams) s.found = R.sync(rec, s, s.motion, rules); return C.run(rec, rules); }
function faults(rec) {
  const row = (res, id, key) => res.streams[id].rows.find((r) => r.key === key), clean = judged(rec), out = [];
  for (const [key, kind, what, change, expected] of FAULTS) {
    const s = rec.streams.find((x) => x.kind === kind);
    if (!s || !row(clean, s.id, key)) continue;
    const bad = { ...rec, streams: rec.streams.map((x) => (x === s ? change(s, rec) : { ...x })) };
    bad.reference = bad.streams[rec.streams.indexOf(rec.reference)];
    const got = row(judged(bad), s.id, key) || { status: "none", text: "没有核对，按标明的时钟算" };
    out.push({ key, id: s.id, what, expected: !!expected, before: row(clean, s.id, key).status, after: got.status, text: got.text });
  }
  return { clean, faults: out };
}

async function main([dir, flag, to]) {
  if (!dir) throw new Error("usage: node scripts/check_recording.js FOLDER [--json OUT.json]");
  dir = path.resolve(dir);
  const m = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")), clocks = [...new Set(m.files.filter((f) => f.kind === "ee_pose").map((f) => f.clock))], out = { recording_id: m.recording_id, origin: m.origin, rules: rules.version, devices: [] };
  const n = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : "-"), tell = (g) => (g.why ? g.why : `${g.offset_ms > 0 ? "+" : ""}${n(g.offset_ms)} ± ${n(g.pm_ms)} ms (corr ${n(g.corr, 2)})`);
  for (const clock of clocks) {
    const rec = await open(dir, clock), streams = offsets(rec), { clean, faults: list } = faults(rec);
    out.devices.push({ clock, duration_s: rec.duration, streams, faults: list });
    console.log(`\n== ${m.recording_id}, ${clock}, ${rec.duration.toFixed(1)} s, reference ${rec.reference.label}`);
    for (const s of streams) {
      console.log(`${s.label}: as recorded ${tell(s.whole)}, true ${n(s.truth_ms)} ms`);
      console.log(`   moved by ${SHIFTS.join(", ")} ms: ${JSON.stringify(map(sum(s.shifted), (v) => Math.round(v * 10) / 10))}`);
      for (const [len, p] of Object.entries(s.pieces)) console.log(`   pieces of ${len} s: ${JSON.stringify(map({ ...p, list: undefined }, (v) => (v === undefined ? v : Math.round(v * 10) / 10)))}`);
    }
    console.log("findings without any fault put in:");
    for (const s of rec.streams) for (const r of clean.streams[s.id].rows) if (r.status !== "pass") console.log(`   ${s.label} ${r.label_zh}: ${r.text} (${r.status}, needs ${r.limit})`);
    const bad = (x) => ["fail", "review"].includes(x), moot = list.filter((f) => f.expected && bad(f.before)), told = list.filter((f) => !moot.includes(f)), unsure = told.filter((f) => f.after === "unknown"), wrong = told.filter((f) => f.after !== "unknown" && bad(f.after) !== f.expected);
    console.log(`faults: ${list.length} tried, ${told.length - wrong.length - unsure.length} judged as expected, ${unsure.length} left to a person, ${wrong.length} wrong, ${moot.length} say nothing because the check reported before`);
    for (const f of wrong) console.log(`   ${f.key} ${f.id} ${f.what}: ${f.text} -> ${f.after}, ${f.expected ? "should be reported" : "should not be reported"}`);
  }
  if (flag === "--json" && to) fs.writeFileSync(to, JSON.stringify(out, null, 1));
}
if (require.main === module) main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { open, cut, found, offsets, faults, sum };
