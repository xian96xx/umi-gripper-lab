/* Runs a whole demo once in the Kinematic Preview and keeps every step.
 * Scrubbing the timeline then shows exactly what happened at that moment. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports, E = node ? null : root.EDL;
  const api = factory(node ? require("./kinematics.js") : E.kinematics, node ? require("./demo_programs.js") : E.demos,
    node ? require("./task_fsm.js") : E.TaskFSM, node ? require("../quality/motion.js") : E.motion);
  if (node) module.exports = api;
  else E.previewTrack = api;
})(typeof self !== "undefined" ? self : this, function (K, D, TaskFSM, motion) {
  "use strict";
  const HZ = 60;

  /** The object the scripted right hand goes for; variants change what happens to it. */
  function rightProp(demo) {
    const w = demo.right_wps.find((x) => x.grab);
    return w ? w.grab : null;
  }
  function build({ specs, props, tasks, demo, variant }) {
    const world = new K.KinematicWorld(specs);
    world.load(props, tasks);
    const right = world.get(rightProp(demo)), prog = D.build(demo, variant || "standard", right ? right.width : 40);
    const n = Math.round(prog.duration * HZ) + 1, F = (k) => new Float32Array(k * n);
    const hand = () => ({ tcp: F(3), cmd: F(1), jaw: F(1), jerk: null });
    const tr = { hz: HZ, n, duration: (n - 1) / HZ, L: hand(), R: hand(),
      objects: world.objects.map((o) => ({ id: o.id, pos: F(3), held: new Uint8Array(n) })),
      tasks: world.tasks.map((t) => ({ def: t.def, fixed: !!(world.get(t.def.propId) || {}).static, phase: new Uint8Array(n), done: new Uint8Array(n), dist: F(1) })) };
    for (let k = 0; k < n; k++) {
      const t = k / HZ, l = D.at(prog.left, t), r = D.at(prog.right, t);
      const jaw = world.step(k ? 1 / HZ : 0, { L: { tcp: l.pos, openDeg: l.open }, R: { tcp: r.pos, openDeg: r.open } });
      for (const [h, s] of [[tr.L, l], [tr.R, r]]) { h.tcp.set(s.pos, 3 * k); h.cmd[k] = s.open; }
      tr.L.jaw[k] = jaw.L; tr.R.jaw[k] = jaw.R;
      world.objects.forEach((o, i) => { tr.objects[i].pos.set(o.pos, 3 * k); tr.objects[i].held[k] = o.heldBy ? 1 : 0; });
      world.tasks.forEach((w, i) => {
        const out = tr.tasks[i];
        out.phase[k] = TaskFSM.PHASES.indexOf(w.fsm.phase);
        out.done[k] = out.fixed ? +w.inTarget : +w.fsm.done;
        out.dist[k] = w.distMm == null ? -1 : w.distMm;
      });
    }
    world.tasks.forEach((w, i) => { tr.tasks[i].events = w.fsm.events; tr.tasks[i].summary = w.fsm.summary(); });
    tr.L.jerk = motion.jerkSeries(tr.L.tcp, HZ);
    tr.R.jerk = motion.jerkSeries(tr.R.tcp, HZ);
    return tr;
  }
  return { build, rightProp, HZ };
});
