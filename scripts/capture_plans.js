// Evaluates the built-in camera plans of every Capture Designer scene and writes outputs/capture_plans.json.
// It runs the very modules the page uses, so documents and page cannot disagree.
// Usage: node scripts/capture_plans.js
const fs = require("node:fs"), path = require("node:path");
const ROOT = path.resolve(__dirname, ".."), js = (p) => require(path.join(ROOT, "web/js", p));
const analyser = js("camera/analyser.js"), plans = js("camera/plans.js"), scenes = js("task/scene_library.js"), suggest = js("camera/suggest.js"), vis = js("camera/visibility.js");

const r4 = (v) => (v == null ? null : Math.round(v * 1e4) / 1e4), r1 = (v) => Math.round(v * 10) / 10;
const row = (m, gates) => {
  const a = vis.accept(m, gates);
  return { body: r4(m.body.vis), hands: r4(m.hands), interaction: r4(m.contact.vis), object: r4(m.object.vis), multi_view: r4(m.multi_view), occluded_s: r1(m.occluded_s), out_of_frame_s: r1(m.out_s), touch_ok_s: r1(m.touch_ok_s), touch_s: r1(m.touch_s), hand_px: Math.round(m.px.hand), ok: a.ok, failed: a.items.filter((x) => !x.ok).map((x) => x.id) };
};
function evaluateScene(human, gates, id, name) {
  const layout = scenes.create(id), A = analyser.create(human, gates).load(layout), hz = gates.sampling_hz, F = A.bake(hz, 0), list = plans.presets(layout, gates.camera_types);
  const at = (cams, rate) => vis.combine(plans.active(cams).map((c) => A.now(c, rate)), A.bake(rate, 0), gates, A.occluders);
  const every = [...new Map(list.flatMap((p) => p.cams).map((c) => [c.id, c])).values()], best = plans.cheapestSubset(every, (c) => A.now(c, hz), F, gates, A.occluders, suggest.score);
  // How much the numbers move when the task is sampled twice as densely.
  let drift = 0; for (const p of list) { const a = row(at(p.cams, hz), gates), b = row(at(p.cams, 2 * hz), gates); for (const k of ["body", "hands", "interaction", "object", "multi_view"]) drift = Math.max(drift, Math.abs(a[k] - b[k])); }
  return {
    id, name, task: layout.task.name, steps: layout.task.steps.length, duration_s: r1(A.motion.duration), frames: F.n,
    plans: list.map((p) => ({ id: p.id, name: p.name, cameras: p.cams.length, cost_cny: plans.cost(p.cams), ...row(at(p.cams, hz), gates) })),
    cheapest: { tried: best.tried, cameras: best.cams.map((c) => c.id), cost_cny: best.cost, ...row(best.metrics, gates) }, max_change_at_double_rate: r4(drift),
  };
}
function evaluate() {
  global.window = global.window || {}; require(path.join(ROOT, "web/human_data.js"));
  const gates = JSON.parse(fs.readFileSync(path.join(ROOT, "configs/capture_designer.json"), "utf8"));
  return { schema: "capture_plans/1", origin: "Synthetic", cost_origin: "Estimated", sampling_hz: gates.sampling_hz, acceptance: gates.acceptance, scenes: scenes.NAMES.map(([id, name]) => evaluateScene(global.window.UMI_HUMAN, gates, id, name)) };
}
module.exports = { evaluate };
if (require.main === module) {
  const out = evaluate(); fs.writeFileSync(path.join(ROOT, "outputs/capture_plans.json"), JSON.stringify(out, null, 1) + "\n");
  for (const s of out.scenes) console.log(`${s.name}: ${s.plans.filter((p) => p.ok).map((p) => p.id).join(", ") || "none"} of ${s.plans.length} plans pass; cheapest set ${s.cheapest.cameras.join(" + ")} (${s.cheapest.ok ? "passes" : "fails"}), drift ${(100 * s.max_change_at_double_rate).toFixed(1)} points`);
}
