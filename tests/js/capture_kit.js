// Shared by the Capture Designer tests: the page's own modules, the human model and a small one-person world.
const fs = require("node:fs"), path = require("node:path");
const ROOT = path.resolve(__dirname, "../.."), js = (p) => require(path.join(ROOT, "web/js", p));
global.window = global.window || {};
require(path.join(ROOT, "web/human_data.js"));
const human = global.window.UMI_HUMAN, gates = JSON.parse(fs.readFileSync(path.join(ROOT, "configs/capture_designer.json"), "utf8"));
const camera = js("camera/camera_model.js"), vis = js("camera/visibility.js"), scenes = js("task/scene_library.js"), motion = js("task/motion.js"), bodies = js("task/body.js"), analyser = js("camera/analyser.js");

/** An empty 8 x 6 m room in which one person walks 4 m along y = 3 and back. groups are extra furniture. */
function room(groups, steps) {
  return {
    id: "room", name: "空房间", outfit: "retail", size: [0, 0, 8, 6], height: 3, floor: "tile", zones: [], groups: groups || [], carts: [], objects: [], points: [],
    person: { label: "采集员", stature: 1.7, start: { x: 2, y: 3, yaw: 0 } }, task: { name: "来回走", steps: steps || [{ type: "walk", path: [[6, 3]] }, { type: "walk", path: [[2, 3]] }] },
  };
}
const open = (layout) => analyser.create(human, gates).load(layout);
const exo = (p, target, opt) => camera.create(gates.camera_types, "exo", { id: "Exo", p, r: camera.aim(p, target), ...opt });
/** Metrics of these cameras on a loaded analyser, 2 Hz. */
const metrics = (a, cams, hz = 2) => vis.combine(cams.map((c) => a.now(c, hz)), a.bake(hz, 0), gates, a.occluders);
module.exports = { ROOT, js, human, gates, camera, vis, scenes, motion, bodies, analyser, room, open, exo, metrics };
