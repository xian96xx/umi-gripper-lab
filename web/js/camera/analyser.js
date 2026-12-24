/* Keeps one work area, its task and all per-camera results, and computes missing results in small slices so that
 * the page never freezes. A result depends only on the camera and the task, so moving one camera recomputes one. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports;
  const api = node ? factory(require("../task/body.js"), require("../task/motion.js"), require("../task/scene_library.js"), require("./visibility.js")) : factory(root.EDL.body, root.EDL.taskMotion, root.EDL.scenes, root.EDL.visibility);
  if (node) module.exports = api;
  else (root.EDL = root.EDL || {}).analyser = api;
})(typeof self !== "undefined" ? self : this, function (bodies, motions, scenes, vis) {
  "use strict";
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  function create(human, gates) {
    let world = null, motion = null, S = null, frames = new Map(), results = new Map(), version = 0, tools = "";
    const jobs = [];
    const key = (c, hz) => [hz, c.mount, ...c.p, ...c.r, c.hfov, c.resolution, c.near, c.far, c.offset_ms].join("|");
    /** Use a layout. Everything that depended on the old one is dropped. */
    function load(layout, held) {
      world = scenes.build(layout); tools = held || "";
      const body = bodies.createBody(human, layout.person.stature);
      motion = motions.compile({ body, scene: world, task: { ...layout.task, start: layout.person.start }, tools: { l: tools.includes("l"), r: tools.includes("r") } });
      S = vis.occluders(world); frames = new Map(); results = new Map(); jobs.length = 0; version++;
      return api;
    }
    function bake(hz, offset) { const k = `${hz}|${offset || 0}`; if (!frames.has(k)) frames.set(k, vis.bake(motion, world, hz, offset || 0)); return frames.get(k); }
    const get = (c, hz) => results.get(key(c, hz)) || null;
    function keep(k, r) { if (results.size > 160) results.delete(results.keys().next().value); results.set(k, r); }
    /** Result right away. */
    function now1(c, hz) { const k = key(c, hz); if (!results.has(k)) keep(k, vis.finish(vis.analyse(c, bake(hz, c.offset_ms), S))); return results.get(k); }
    const floorKey = (c) => ["floor", ...c.p, ...c.r, c.hfov, c.resolution, c.near, c.far].join("|"), floors = (cams) => cams.filter((c) => c.mount === "world");
    /** Floor coverage of these cameras, or null while a part is still being computed. */
    function ground(cams) { const s = floors(cams).map((c) => results.get(floorKey(c))); return s.every(Boolean) ? vis.groundMap(s, world, gates) : null; }
    /** Put the missing ones of these cameras in the queue; the old queue is dropped. done(ms) runs when all are there. */
    function request(cams, hz, done, withFloor) {
      jobs.length = 0;
      const missing = cams.filter((c) => !get(c, hz)), seen = new Set(), t0 = now(), v = version;
      for (const c of missing) { const k = key(c, hz); if (seen.has(k)) continue; seen.add(k); jobs.push({ k, make: () => vis.analyse(c, bake(hz, c.offset_ms), S, 8) }); }
      if (withFloor) for (const c of floors(cams)) { const k = floorKey(c); if (!results.has(k)) jobs.push({ k, make: () => vis.groundShare(c, world, S, gates) }); }
      jobs.total = jobs.length; jobs.done = () => { if (v === version) done(now() - t0); };
      if (!jobs.length) { const d = jobs.done; jobs.done = null; d(); }
    }
    /** Work for about ms milliseconds. Returns progress 0..1, or null when idle. */
    function pump(ms) {
      if (!jobs.length) return null;
      const end = now() + ms; let part = 0;
      while (jobs.length) {
        const j = jobs[0]; j.gen = j.gen || j.make();
        const r = j.gen.next();
        if (r.done) { keep(j.k, r.value); jobs.shift(); if (!jobs.length) { const d = jobs.done; jobs.done = null; if (d) d(); return jobs.length ? 0 : 1; } } else part = r.value;
        if (now() > end) break;
      }
      return jobs.length ? (jobs.total - jobs.length + part) / jobs.total : 1;
    }
    const api = { load, bake, get, now: now1, request, pump, ground, stop() { jobs.length = 0; jobs.done = null; }, forget() { jobs.length = 0; jobs.done = null; results.clear(); frames.clear(); }, get world() { return world; }, get motion() { return motion; }, get occluders() { return S; }, get busy() { return jobs.length > 0; }, get version() { return version; }, get tools() { return tools; }, gates };
    return api;
  }
  return { create };
});
