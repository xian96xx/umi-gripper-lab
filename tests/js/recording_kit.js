/* Loads the sample recording from disk the way the page gets it from the user: as files. */
"use strict";
const fs = require("node:fs"), path = require("node:path");
const ROOT = path.join(__dirname, "..", ".."), DIR = path.join(ROOT, "outputs", "samples", "REC-DEMO-01");
const js = (f) => require(path.join(ROOT, "web", "js", f)), json = (...p) => JSON.parse(fs.readFileSync(path.join(ROOT, ...p), "utf8"));

/** A Blob with a name, good enough for importer.read(). */
function file(name, body, lastModified = 1766600000000) {
  const b = new Blob([body]);
  return { name, size: b.size, lastModified, slice: (a, z) => b.slice(a, z), text: () => b.text(), arrayBuffer: () => b.arrayBuffer() };
}
const disk = (name, as) => file(as || name, fs.readFileSync(path.join(DIR, name)));
const NAMES = fs.readdirSync(DIR);
const rules = json("configs", "recording_checks.json"), truth = json("outputs", "samples", "REC-DEMO-01.truth.json"), motion = json("tests", "fixtures", "sample_motion.json");

/** Everything the page does after loading, with the picture signals measured earlier in a browser. */
async function sample(names = NAMES) {
  const R = js("recording/recording.js"), rec = R.create(await js("recording/importer.js").read(names.map((n) => disk(n)), {}));
  for (const s of rec.streams) {
    const m = s.kind === "video" ? motion[s.role] : null;
    s.motion = m ? { t: Float64Array.from(m.t), v: Float64Array.from(m.v, (x) => (x == null ? NaN : x)) } : null;
    if (m) s.look = { luma: m.luma, runs: m.runs, broken: [] };
    s.found = R.sync(rec, s, s.motion, rules);
  }
  return rec;
}
const stream = (rec, id) => rec.streams.find((s) => s.id === id);
module.exports = { js, json, file, disk, NAMES, DIR, rules, truth, motion, sample, stream };
