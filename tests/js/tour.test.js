"use strict";
// The three-minute demo: short enough, every button it presses exists, its figures agree with their sources, and it never touches saved work.
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const root = path.resolve(__dirname, "../.."), read = (f) => fs.readFileSync(path.join(root, f), "utf8"), T = require(path.join(root, "web/js/views/tour.js"));
const html = read("web/index.html"), code = read("web/js/views/tour.js");

/** A stand-in for the page, with what the sample gives in the browser. */
const fake = () => ({
  seen: { hours: 2.83 }, hours: () => 2.04, problems: () => 8, found: (id) => ({ "video:right_wrist": { offset_ms: 116.1, pm_ms: 9.7 }, "video:ego": { offset_ms: 3.7, pm_ms: 44.6 } })[id],
  rec: () => ({ rules: JSON.parse(read("configs/recording_checks.json")) }),
});

test("seven steps can be read aloud in three minutes", () => {
  const words = T.STEPS.map((s) => s.title + s.text(fake())), end = T.ending(() => "").replace(/<[^>]+>/g, "").replace(/\s+/g, "");
  assert.strictEqual(T.STEPS.length, 7);
  for (const w of words) assert.ok(w.length <= 125 && !/undefined|NaN|—/.test(w), w);
  const seconds = (words.join("").length + end.length) / 4.5 + 3 * T.STEPS.length;                                    // 270 characters a minute, and three seconds for every press
  assert.ok(seconds <= 180, `${seconds.toFixed(0)} s`);
});

test("every box and tab that the demo uses is on the page", () => {
  for (const [, id] of code.matchAll(/(?<!html)#([a-z][A-Za-z]+)/g)) assert.ok(html.includes(`id="${id}"`), id);
  for (const [, box, name] of code.matchAll(/d\.tab\("(\w+)", "(\w+)"\)/g)) assert.match(html, new RegExp(`id="${box}"[^\\n]*data-tab="${name}"`), `${box} ${name}`);
  const panels = read("web/js/views/viewer_panels.js") + read("web/js/views/dataset_panels.js");
  for (const [, what] of code.matchAll(/data-do="([\w-]+)"/g)) assert.ok(panels.includes(`data-do="${what}"`) || panels.includes(`act("${what}"`), what);
});

test("the figures of the real recordings are those of the documents", () => {
  const doc = read("docs/modules/data-viewer.md"), part = doc.slice(doc.indexOf("### 时差：估算值和真实值")), rows = [...part.matchAll(/^\| (.*?(?:视频|IMU)) \|.*?\| ([\d.]+) ms \|$/gm)].map((m) => [m[1], Number(m[2])]);
  const [first, second] = [rows.slice(0, 2), rows.slice(2, 8)];
  assert.deepStrictEqual(first.map((r) => r[1]), [T.REAL[0].video_ms, T.REAL[0].imu_ms]);
  assert.ok(second.length === 6 && second.every((r) => r[0].endsWith("视频")));
  assert.strictEqual(Math.max(...second.map((r) => r[1])), T.REAL[1].video_ms);
  for (const r of T.REAL) assert.ok(doc.includes(`${r.seconds} 秒`), r.name);
  assert.ok(read("docs/INTERVIEW_PITCH.md").includes(`找出并修好了 ${T.FIXED} 个`));
});

test("the offset that was put into the sample is the one of the simulation", () => {
  assert.match(read("src/umi_gripper_lab/simulation/recording.py"), new RegExp(`"right_wrist": ${T.MADE_MS}\\.0`));
});

test("the demo keeps everything in memory, and only the demo does", () => {
  const load = (search) => {
    const own = new Map([["umi_lab_library_v1", "mine"]]), window = { location: { search }, localStorage: { getItem: (k) => own.get(k) ?? null, setItem: (k, v) => own.set(k, v), removeItem: (k) => own.delete(k) } };
    vm.runInNewContext(read("web/js/core/storage.js"), { window, Map, String, Error });
    return { own, ...window.EDL };
  };
  const demo = load("?demo"), usual = load("");
  assert.ok(demo.demo && !usual.demo && !load("?demonstration").demo);
  assert.strictEqual(demo.storage.getItem("umi_lab_library_v1"), null);
  demo.storage.setItem("umi_lab_library_v1", "from the demo"); usual.storage.setItem("umi_lab_library_v1", "changed");
  assert.deepStrictEqual([demo.storage.getItem("umi_lab_library_v1"), demo.own.get("umi_lab_library_v1"), usual.own.get("umi_lab_library_v1")], ["from the demo", "mine", "changed"]);
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  for (const f of files(path.join(root, "web/js"))) if (path.basename(f) !== "storage.js") assert.ok(!/localStorage\s*(\.\w|[[)])|sessionStorage/.test(fs.readFileSync(f, "utf8")), `${path.basename(f)} goes round core/storage.js`);
});
