/* Asset inspector: one model at a time, with wireframe, bounding box, exploded view and jaw opening. */
(function () {
  "use strict";
  const THREE = window.THREE, EDL = window.EDL;
  EDL.createAssetScene = function ({ gl, a3d, factory, canvas }) {
    const scene = new THREE.Scene(), root = new THREE.Group(), ctx = canvas.getContext("2d");
    root.rotation.x = -Math.PI / 2;
    scene.add(root);
    gl.lights(scene);
    const grid = new THREE.GridHelper(0.6, 24, 0x6b747e, 0x4a525b);
    scene.add(grid);
    const rig = EDL.buildGripperRig(a3d, gl.partGeos, null, false);
    root.add(rig.rig);
    const orbit = new EDL.Orbit(canvas, { theta: -2.35, phi: 1.15, radius: 0.36, target: [0, 0, 0], min: 0.08, max: 0.9, fov: 38 });
    let obj = null, helper = null, wire = false, bbox = false;
    const shown = () => obj || rig.rig;
    function overlay() {
      if (helper) { scene.remove(helper); helper = null; }
      shown().traverse((m) => { if (m.isMesh && m.material.isMeshStandardMaterial) m.material.wireframe = wire; });
      if (bbox) { helper = new THREE.Box3Helper(new THREE.Box3().setFromObject(shown()), 0x22b8cf); scene.add(helper); }
    }
    return {
      select(id) {
        if (obj) { root.remove(obj); obj = null; }
        const part = !!a3d.parts[id], full = id === "umi_f3_full";
        rig.rig.visible = part || full;
        if (part || full) {
          for (const [k, m] of Object.entries(rig.meshes)) m.visible = full || k === id;
          rig.setOpenDeg(full ? 28 : 0); rig.setExplode(0);
        } else { obj = factory.make(id); root.add(obj); }
        scene.updateMatrixWorld(true);
        const b = new THREE.Box3();
        if (part) b.setFromObject(rig.meshes[id]); else b.setFromObject(shown());
        const c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3()).length();
        grid.position.y = b.min.y - 0.0005;
        orbit.go({ theta: -2.35, phi: 1.15, radius: Math.max(0.12, s * 1.75), target: [c.x, c.y, c.z] });
        overlay();
      },
      setOpen(v) { rig.setOpenDeg(v); overlay(); },
      setExplode(v) { rig.setExplode(v); overlay(); },
      setRobot(v) { rig.setRobotMode(v); overlay(); },
      setWire(v) { wire = v; overlay(); },
      setBox(v) { bbox = v; overlay(); },
      tick() { gl.shadows(); gl.fit(canvas, 1.5); gl.draw(ctx, scene, orbit.update(), 0, 0, canvas.width, canvas.height); },
    };
  };
})();
