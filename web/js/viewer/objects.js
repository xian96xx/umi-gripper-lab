/* Scene objects: CAD meshes from assets_3d.js plus a few built from primitives. Metres, Z up. */
(function () {
  "use strict";
  const THREE = window.THREE, EDL = (window.EDL = window.EDL || {});
  const std = (color, roughness, extra) => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.05, ...(extra || {}) });

  function makeGeo(verts, faces) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    g.setIndex(faces);
    g.computeVertexNormals();
    return g;
  }
  function cylinder(r0, r1, h, z, mat, open) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, h, 32, 1, !!open), mat);
    m.rotation.x = Math.PI / 2; m.position.z = z;
    return m;
  }
  function cup() {
    const g = new THREE.Group(), rim = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.0022, 10, 32), std(0xf7efe0, 0.35));
    rim.position.z = 0.080;
    g.add(cylinder(0.032, 0.030, 0.080, 0.040, std(0xe05747, 0.42, { side: THREE.DoubleSide }), true), cylinder(0.030, 0.030, 0.005, 0.0025, std(0xd14b3c, 0.5)), rim);
    return g;
  }
  function peg() {
    const g = new THREE.Group();
    g.add(cylinder(0.010, 0.010, 0.078, 0.039, std(0xf59e0b, 0.32)), cylinder(0.0103, 0.0103, 0.005, 0.076, std(0xfde68a, 0.3)));
    return g;
  }
  /** Block with a real hole, so a peg that is only half way in looks half way in. */
  function socket(innerR) {
    const s = new THREE.Shape(), hole = new THREE.Path(), g = new THREE.Group();
    s.absarc(0, 0, 0.042, 0, Math.PI * 2, false);
    hole.absarc(0, 0, innerR, 0, Math.PI * 2, true);
    s.holes.push(hole);
    const body = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 0.040, bevelEnabled: false, curveSegments: 36 }), std(0x475569, 0.55));
    body.position.z = 0.004;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(innerR + 0.0022, 0.0016, 8, 40), new THREE.MeshBasicMaterial({ color: 0x22b8cf }));
    ring.position.z = 0.0445;
    g.add(cylinder(0.042, 0.042, 0.004, 0.002, std(0x1f2937, 0.8)), body, ring);
    return g;
  }
  function boxes(list, color) {
    const g = new THREE.Group(), mat = std(color, 0.6);
    for (const [x, y, z, hx, hy, hz] of list) { const m = new THREE.Mesh(new THREE.BoxGeometry(2 * hx, 2 * hy, 2 * hz), mat); m.position.set(x, y, z); g.add(m); }
    return g;
  }

  EDL.makeGeo = makeGeo;
  EDL.objectFactory = function (a3d) {
    const geos = {};
    for (const [k, s] of Object.entries(a3d.scene_objects)) geos[k] = makeGeo(s.vertices, s.faces);
    const shadow = (o) => { o.traverse((m) => { if (m.isMesh) m.castShadow = m.receiveShadow = true; }); return o; };
    return {
      make(id) {
        if (geos[id]) { const [r, g, b] = a3d.scene_objects[id].rgb; return shadow(new THREE.Mesh(geos[id], std(new THREE.Color(r, g, b), 0.44))); }
        if (id === "cup_obj") return shadow(cup());
        if (id === "peg_obj") return shadow(peg());
        if (id === "socket_block") return shadow(socket(0.013));
        return null;
      },
      /** Container of a physics task, as described in physics_data.js. */
      container(c) {
        const o = c.kind === "socket" ? socket(c.inner_r) : c.kind === "boxes" ? boxes(c.boxes, c.color) : this.make(c.asset);
        return shadow(o);
      },
    };
  };
})();
