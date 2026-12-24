/* The work area as a three.js scene. Layer 0 is seen by everyone, layer 1 only by the main view (overlays, cut walls),
 * layer 2 only by the simulated cameras (full-height walls and ceiling). */
(function () {
  "use strict";
  const THREE = window.THREE, EDL = (window.EDL = window.EDL || {}), OVER = 1, CAMS = 2;
  const layer = (o, n) => { o.traverse((m) => m.layers.set(n)); return o; };

  EDL.createDesignerScene = function (human, a3d, partGeos) {
    const scene = new THREE.Scene(), world = new THREE.Group(), fixed = new THREE.Group(), moving = new THREE.Group(), overlay = new THREE.Group();
    world.rotation.x = -Math.PI / 2; scene.add(world); world.add(fixed, moving, overlay);
    scene.add(new THREE.HemisphereLight(0xf6f8fa, 0x9c9891, 0.70));
    const sun = new THREE.DirectionalLight(0xffffff, 0.40), fill = new THREE.DirectionalLight(0xdfe9ff, 0.16);
    sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0007; sun.shadow.normalBias = 0.012; scene.add(sun, sun.target, fill);
    const mat = EDL.partsMaterial(), person = EDL.createHumanMesh(human); moving.add(person.mesh);
    person.mesh.raycast = () => {};                          // picked through a simple column instead
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 1, 10), new THREE.MeshBasicMaterial({ visible: false })); column.rotation.x = Math.PI / 2; column.userData = { kind: "person", id: "person" };
    const rigs = {};                                         // handheld grippers, made when a plan has a gripper camera
    const meshes = { groups: {}, objects: {}, carts: {} };
    let W = null;

    function clear(g) { for (const c of [...g.children]) { g.remove(c); c.traverse((m) => { if (m.geometry) m.geometry.dispose(); }); } }
    const holder = (o, parent, tag) => { const g = new THREE.Group(); g.userData = tag; g.add(o); parent.add(g); return g; };

    function setWorld(next) {
      W = next; clear(fixed); for (const c of [...moving.children]) if (c !== person.mesh && c !== column && !Object.values(rigs).some((r) => r.box === c)) { moving.remove(c); c.traverse((m) => { if (m.geometry) m.geometry.dispose(); }); } moving.add(column); meshes.groups = {}; meshes.objects = {}; meshes.carts = {};
      const [x0, y0, x1, y1] = W.size, w = x1 - x0, d = y1 - y0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, H = W.height;
      const { map, metres } = EDL.floorTexture(W.layout.floor); map.repeat.set(w / metres, d / metres);
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ map, roughness: 0.8 })); floor.position.set(cx, cy, 0); floor.receiveShadow = true; floor.userData.floor = true; fixed.add(floor);
      const wallMat = new THREE.MeshStandardMaterial({ color: W.layout.floor === "wood" ? 0xdcd9d2 : 0xd0d5d9, emissive: 0x33363a, roughness: 0.95 }), base = new THREE.MeshStandardMaterial({ color: 0x8b939a, roughness: 0.9 });
      const wall = (px, py, len, rot) => { for (const [h, z, m, off] of [[H, H / 2, wallMat, 0], [0.12, 0.06, base, 0.004]]) { const g = new THREE.Mesh(new THREE.PlaneGeometry(len, h), m), q = new THREE.Group(); g.rotation.x = Math.PI / 2; g.position.set(0, -off, z); q.add(g); q.position.set(px, py, 0); q.rotation.z = rot; g.receiveShadow = true; fixed.add(q); } };
      wall(cx, y1, w, 0); wall(cx, y0, w, Math.PI); wall(x1, cy, d, -Math.PI / 2); wall(x0, cy, d, Math.PI / 2);
      const roof = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ color: 0xc9ced2 })); roof.rotation.x = Math.PI; roof.position.set(cx, cy, H); fixed.add(layer(roof, CAMS));
      for (let i = 0; i < 3; i++) { const l = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.7, 0.16), new THREE.MeshBasicMaterial({ color: 0xffffff })); l.rotation.x = Math.PI; l.position.set(cx, y0 + (d * (i + 0.5)) / 3, H - 0.01); fixed.add(layer(l, CAMS)); }
      if (W.layout.floor === "concrete") for (const z of W.layout.zones) { const [a, b, c, e] = z.rect, m = new THREE.MeshStandardMaterial({ color: z.c, roughness: 0.7 }); for (const [px, py, sx, sy] of [[(a + c) / 2, b, c - a, 0.06], [(a + c) / 2, e, c - a, 0.06], [a, (b + e) / 2, 0.06, e - b], [c, (b + e) / 2, 0.06, e - b]]) { const l = new THREE.Mesh(new THREE.PlaneGeometry(sx, sy), m); l.position.set(px, py, 0.003); l.receiveShadow = true; fixed.add(l); } }
      for (const g of W.groups) {
        if (g.shell) continue;
        const h = holder(g.wall ? layer(EDL.partsMesh(g.parts, mat), CAMS) : EDL.partsMesh(g.parts, mat), fixed, { kind: "group", id: g.id });
        if (g.wall) { const c = EDL.partsMesh(g.parts, mat, 1.1); if (c.geometry.index.count) h.add(layer(c, OVER)); }
        h.position.set(g.p[0], g.p[1], 0); h.rotation.z = g.yaw; meshes.groups[g.id] = h;
      }
      for (const c of W.carts) meshes.carts[c.id] = holder(EDL.partsMesh(c.parts, mat), moving, { kind: "cart", id: c.id });
      for (const o of W.objects) meshes.objects[o.id] = holder(EDL.partsMesh(o.parts, mat), moving, { kind: "object", id: o.id });
      person.dress(W.layout.outfit);
      const R = Math.hypot(w, d) / 2 + 0.3, s = sun.shadow.camera; Object.assign(s, { left: -R, right: R, top: R, bottom: -R, near: 0.5, far: 24 }); s.updateProjectionMatrix();
      sun.position.set(cx - 3.2, 10, -cy + 4.2); sun.target.position.set(cx, 0, -cy); fill.position.set(cx + 5, 6, -cy - 4);
    }
    /** Move person, carts and objects to time t. The body has to be solved already. */
    function pose(motion, t, a) {
      person.pose(motion.body.M);
      if (a) { const h = W.layout.person.stature; column.position.set(a.root.x, a.root.y, h / 2); column.scale.set(1, h, 1); }
      for (const s in rigs) rigs[s].box.visible = false;
      if (a) for (const s of motion.tools || "") {
        const r = rigs[s] || (rigs[s] = gripper(s)), f = EDL.visibility.mountFrame(motion.body, `umi_${s}`, a.reach), at = (x, z) => [0, 1, 2].map((i) => f[9 + i] + f[3 * i] * x + f[3 * i + 2] * z), o = at(0.022, 0.012);
        // Gripper axes: right, up, backwards.
        r.box.matrix.set(-f[1], f[2], -f[0], o[0], -f[4], f[5], -f[3], o[1], -f[7], f[8], -f[6], o[2], 0, 0, 0, 1); r.box.matrixWorldNeedsUpdate = true; r.box.visible = true;
        const held = motion.touching(t).some((c) => c.side === s); r.open += ((held ? 14 : 34) - r.open) * 0.25; r.rig.setOpenDeg(r.open);
      }
      for (const id of motion.objectIds) { const p = motion.objectAt(id, t), m = meshes.objects[id]; if (m) { m.position.set(...p.p); m.rotation.z = p.yaw; } }
      for (const id of motion.cartIds) { const p = motion.cartAt(id, t), m = meshes.carts[id]; if (m) { m.position.set(...p.p); m.rotation.z = p.yaw; } }
    }
    function gripper(side) { const rig = EDL.buildGripperRig(a3d, partGeos, side === "l" ? 0x2f7be0 : 0xd9730d, false), box = new THREE.Group(); box.matrixAutoUpdate = false; box.add(rig.rig); box.traverse((m) => { m.castShadow = true; }); moving.add(box); return { rig, box, open: 30 }; }
    function placeGroup(id, p, yaw) { const m = meshes.groups[id]; if (m) { m.position.set(p[0], p[1], 0); m.rotation.z = yaw; } }
    /** Scene coordinates (x, y, z up) to three.js. */
    const v3 = (p) => new THREE.Vector3(p[0], p[2], -p[1]);
    const show = (cam, main) => { cam.layers.set(0); cam.layers.enable(main ? OVER : CAMS); };
    return { scene, world, overlay, fixed, moving, meshes, person, setWorld, pose, placeGroup, v3, show, layer, OVER, get W() { return W; } };
  };
})();
