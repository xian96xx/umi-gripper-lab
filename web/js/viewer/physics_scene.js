/* Physics Validation scene: plays back MuJoCo trajectories. Nothing is computed here. */
(function () {
  "use strict";
  const THREE = window.THREE, EDL = window.EDL;
  const VIEWS = {
    front: { theta: 0.55, phi: 1.12, radius: 0.72, target: [0, 0.07, 0] },
    side: { theta: 1.5, phi: 1.2, radius: 0.7, target: [0, 0.08, 0] },
    top: { theta: 0, phi: 0.1, radius: 0.72, target: [0, 0.02, 0] },
    target: { theta: 0.7, phi: 0.95, radius: 0.34, target: [0.09, 0.04, 0] },
  };
  EDL.createPhysicsScene = function ({ gl, a3d, factory, canvas }) {
    const scene = new THREE.Scene(), mj = new THREE.Group(), ctx = canvas.getContext("2d");
    mj.rotation.x = -Math.PI / 2;
    scene.add(mj);
    gl.lights(scene);
    const floor = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.42, 0.02), new THREE.MeshStandardMaterial({ color: 0xaeb6bf, roughness: 0.9 }));
    floor.position.z = -0.0102; floor.receiveShadow = true;
    const lines = new THREE.GridHelper(0.6, 12, 0x6b747e, 0x8b949e);
    lines.rotation.x = Math.PI / 2; lines.position.z = 0.0003; lines.scale.z = 0.68;
    mj.add(floor, lines);
    const side = (hex) => { const rig = EDL.buildGripperRig(a3d, gl.partGeos, hex, false); mj.add(rig.rig); return { rig, obj: null, data: null, path: new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: hex })) }; };
    const S = { collect: side(0x2f7be0), replay: side(0xd9730d) };
    S.replay.rig.setRobotMode(true);
    mj.add(S.collect.path, S.replay.path);
    let container = null, mode = "collect";
    const orbit = new EDL.Orbit(canvas, { ...VIEWS.front, min: 0.16, max: 1.6, fov: 38 });
    function apply() {
      const both = mode === "both";
      for (const k of ["collect", "replay"]) {
        const on = both || mode === k, s = S[k];
        s.rig.rig.visible = s.path.visible = on;
        s.rig.setOpacity(both && k === "replay" ? 0.4 : 1);
        if (s.obj) { s.obj.visible = on; s.obj.traverse((m) => { if (m.isMesh) { m.material.transparent = both && k === "replay"; m.material.opacity = both && k === "replay" ? 0.5 : 1; } }); }
      }
    }
    return {
      load(take, sceneDef) {
        if (container) mj.remove(container);
        container = factory.container(sceneDef.container);
        container.position.set(sceneDef.target[0], sceneDef.target[1], 0);
        mj.add(container);
        for (const k of ["collect", "replay"]) {
          const s = S[k];
          if (s.obj) mj.remove(s.obj);
          s.data = take[k];
          s.obj = factory.make(sceneDef.object);
          mj.add(s.obj);
          s.path.geometry.dispose();
          s.path.geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(s.data.tcp, 3));
        }
        apply();
      },
      setMode(m) { mode = m; apply(); },
      setView(v) { orbit.go(VIEWS[v]); },
      tick(t) {
        for (const k of ["collect", "replay"]) {
          const s = S[k];
          if (!s.data) return;
          const p = EDL.physics.at(s.data, t);
          s.rig.setPose(p.tcp, p.gq); s.rig.setOpenDeg(p.jaw);
          s.obj.position.set(p.obj[0], p.obj[1], p.obj[2]);
          s.obj.quaternion.set(p.oq[1], p.oq[2], p.oq[3], p.oq[0]);
        }
        scene.updateMatrixWorld(true);
        gl.shadows();
        gl.fit(canvas, 1.5);
        gl.draw(ctx, scene, orbit.update(), 0, 0, canvas.width, canvas.height);
      },
    };
  };
})();
