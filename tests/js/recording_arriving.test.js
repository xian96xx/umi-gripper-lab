"use strict";
// The sample recording comes in pieces: its table of frames can be read at once, and whoever reads further waits for the rest.
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const root = path.resolve(__dirname, "../.."), web = (f) => path.join(root, "web", f), ArrivingFile = require(web("js/recording/arriving.js")), mp4 = require(web("js/recording/mp4.js"));
const raw = fs.readFileSync(web("sample_recording.js"), "utf8"), page = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)), videos = page.files.filter((f) => f.rest);
const whole = (f) => fs.readFileSync(path.join(root, "outputs/samples", page.recording_id, f.name)), head = (f) => new Uint8Array(Buffer.from(f.base64, "base64"));
const later = () => { let arrive, fail; const rest = new Promise((ok, no) => { arrive = ok; fail = no; }); return { rest, arrive, fail }; };

test("the frames of every video are known before its pictures arrive", async () => {
  assert.strictEqual(videos.length, 4);
  for (const f of videos) {
    const file = new ArrivingFile({ ...f, head: head(f), rest: new Promise(() => {}) }), early = await mp4.probe(file);
    assert.ok(early.pts.length > 300 && !early.lost, f.name); assert.deepStrictEqual(early, await mp4.probe(new Blob([whole(f)])), f.name);
    assert.ok(!file.here && file.head.length < 4000, f.name);
  }
});

test("reading further waits, and then gives the bytes of the file", async () => {
  const f = videos[0], all = whole(f), { rest, arrive } = later(), file = new ArrivingFile({ ...f, head: head(f), rest });
  let got = null;
  const read = file.slice(1000, 9000).arrayBuffer().then((b) => { got = Buffer.from(b); });
  await new Promise((r) => setTimeout(r, 5));
  assert.strictEqual(got, null);
  arrive(new Uint8Array(all.subarray(file.head.length))); await read;
  assert.ok(file.here && got.equals(all.subarray(1000, 9000)));
  const blob = await file.whole();
  assert.strictEqual(blob.type, "video/mp4"); assert.ok(Buffer.from(await blob.arrayBuffer()).equals(all));
});

test("what does not arrive, or only in part, is an error for whoever waits for it", async () => {
  const f = videos[1], a = later(), b = later(), lost = new ArrivingFile({ ...f, head: head(f), rest: a.rest }), short = new ArrivingFile({ ...f, head: head(f), rest: b.rest });
  a.fail(new Error("no line")); b.arrive(new Uint8Array(10));
  await assert.rejects(lost.whole(), /no line/); await assert.rejects(lost.slice(0, 1e5).arrayBuffer(), /no line/); await assert.rejects(short.whole(), /不完整/);
  assert.ok(!lost.here && !short.here); assert.strictEqual((await lost.slice(0, 8).arrayBuffer()).byteLength, 8, "the first bytes are there all the same");
});
