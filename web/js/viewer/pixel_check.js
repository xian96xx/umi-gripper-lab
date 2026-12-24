/* A second opinion on the ray results: draw the person in white and everything else in black through the simulated
 * camera, count white pixels with and without the scene, and compare the share with the rays. */
(function () {
  "use strict";
  const THREE = window.THREE, EDL = (window.EDL = window.EDL || {}), W = 384;

  /** cam: camera, F: baked frames, r: its ray result, S: occluders, count: number of frames to look at. */
  EDL.pixelCheck = function (gl, stage, motion, cam, F, r, count) {
    const { camera, visibility: vis } = EDL, R = gl.renderer, H = Math.round((W * cam.resolution[1]) / cam.resolution[0]), target = new THREE.WebGLRenderTarget(W, H), buf = new Uint8Array(W * H * 4), eye = new THREE.PerspectiveCamera(), person = stage.person.mesh;
    const white = new THREE.MeshBasicMaterial({ color: 0xffffff }), black = new THREE.MeshBasicMaterial({ color: 0x000000 }), kept = [], hidden = [];
    // Alone in an empty room: what of the body would be seen if nothing but the body itself were in the way.
    const bare = vis.finish(vis.analyse(cam, vis.bareFrames(F), vis.NOTHING));
    stage.scene.traverse((m) => { if (m.isMesh && m.material && m.material.visible !== false) { kept.push([m, m.material]); m.material = m === person ? white : black; } });
    const bg = stage.scene.background; stage.scene.background = new THREE.Color(0); stage.show(eye, false);
    const white255 = () => { R.setRenderTarget(target); R.setViewport(0, 0, W, H); R.setScissor(0, 0, W, H); R.render(stage.scene, eye); R.readRenderTargetPixels(target, 0, 0, W, H, buf); let n = 0; for (let i = 0; i < buf.length; i += 4) if (buf[i] > 127) n++; return n; };
    const out = []; let skipped = 0;
    for (let k = 0; k < count; k++) {
      const f = Math.round(((k + 0.5) / count) * (F.n - 1)); if (r.clash[f] >= 0) { skipped++; continue; }           // the lens is inside something
      const t = Math.min(motion.duration, Math.max(0, F.t[f] + F.offset)), a = motion.solve(t); stage.pose(motion, t, a);
      EDL.applyCamera(eye, cam, vis.framePose(cam, F, f), camera.vfov(cam));
      const all = white255(); for (const g of [stage.fixed, ...stage.moving.children]) if (g !== person && g.visible) { g.visible = false; hidden.push(g); }
      const alone = white255(); for (const g of hidden) g.visible = true; hidden.length = 0;
      const see = r.raw[4 * f], could = bare.raw[4 * f];
      if (alone > 60 && could > 0) out.push({ t: F.t[f], rays: Math.min(1, see / could), pixels: Math.min(1, all / alone) });
    }
    for (const [m, mat] of kept) m.material = mat;
    stage.scene.background = bg; R.setRenderTarget(null); target.dispose(); white.dispose(); black.dispose();
    const n = out.length, mean = (g) => out.reduce((s, q) => s + g(q), 0) / Math.max(1, n);
    return { frames: out, n, skipped, rays: mean((q) => q.rays), pixels: mean((q) => q.pixels), gap: mean((q) => Math.abs(q.rays - q.pixels)), worst: out.reduce((s, q) => Math.max(s, Math.abs(q.rays - q.pixels)), 0) };
  };
})();
