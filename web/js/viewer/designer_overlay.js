/* Everything drawn on top of the work area: cameras with their view cones, walking path, floor coverage,
 * way points and the handles for moving and turning. Seen by the main view only. */
(function () {
  "use strict";
  const THREE = window.THREE, EDL = (window.EDL = window.EDL || {}), CLASS = [0xd23b30, 0xe0a92b, 0x2a9a3a];
  const line = (color, o) => new THREE.LineBasicMaterial({ color, transparent: true, ...o }), flat = (color, o) => new THREE.MeshBasicMaterial({ color, transparent: true, side: THREE.DoubleSide, depthWrite: false, ...o });
  const setPos = (g, a) => { g.setAttribute("position", new THREE.Float32BufferAttribute(a, 3)); g.computeBoundingSphere(); return g; };
  const free = (o) => o.traverse((m) => { if (m.geometry) m.geometry.dispose(); if (m.material && m.material.dispose) m.material.dispose(); });

  EDL.createDesignerOverlay = function (stage) {
    const { camera } = EDL, root = stage.overlay, OVER = stage.OVER, caster = new THREE.Raycaster();
    caster.layers.set(0); caster.layers.enable(OVER);
    const groups = {}; for (const k of ["heat", "path", "cams", "marks", "gizmo"]) root.add((groups[k] = new THREE.Group()));
    const put = (g, m, order) => { m.layers.set(OVER); if (order) m.renderOrder = order; g.add(m); return m; };
    const empty = (g) => { for (const c of [...g.children]) { g.remove(c); free(c); } };

    /* ---------------- cameras ---------------- */
    let cams = [];                                           // { c, g, cone, foot }
    const reach = (c, sel) => (c.mount === "world" ? (sel ? 2.4 : 1.1) : sel ? 0.8 : 0.45);
    function setCameras(list, selected, size) {
      empty(groups.cams);
      cams = list.map((c) => {
        const sel = c.id === selected, g = new THREE.Group(), d = reach(c, sel), h = d * Math.tan((c.hfov * Math.PI) / 360), v = (h * c.resolution[1]) / c.resolution[0], col = new THREE.Color(c.on ? c.color : 0x8a9199), k = c.mount === "world" ? 1 : 0.42;
        const P = [[d, h, v], [d, -h, v], [d, -h, -v], [d, h, -v]], L = []; for (let i = 0; i < 4; i++) L.push(0, 0, 0, ...P[i], ...P[i], ...P[(i + 1) % 4]);
        const cone = new THREE.Group(), T = []; for (let i = 0; i < 4; i++) T.push(0, 0, 0, ...P[i], ...P[(i + 1) % 4]);
        put(cone, new THREE.LineSegments(setPos(new THREE.BufferGeometry(), L), line(col, { opacity: c.on ? (sel ? 1 : 0.75) : 0.35 })), 3);
        put(cone, new THREE.Mesh(setPos(new THREE.BufferGeometry(), T), flat(col, { opacity: sel ? 0.13 : 0.06 })), 2);
        // Up marker, so roll is visible.
        put(cone, new THREE.Mesh(setPos(new THREE.BufferGeometry(), [d, h * 0.22, v * 1.04, d, -h * 0.22, v * 1.04, d, 0, v * 1.28]), flat(col, { opacity: 0.8 })), 3);
        const body = put(g, new THREE.Mesh(new THREE.BoxGeometry(0.17 * k, 0.12 * k, 0.12 * k), new THREE.MeshBasicMaterial({ color: sel ? 0xffffff : col })), 4), lens = put(g, new THREE.Mesh(new THREE.CylinderGeometry(0.042 * k, 0.05 * k, 0.07 * k, 16), new THREE.MeshBasicMaterial({ color: sel ? col : 0x15181c })), 4);
        body.position.x = -0.07 * k; lens.rotation.z = Math.PI / 2; lens.position.x = 0.045 * k;
        const hit = put(g, new THREE.Mesh(new THREE.SphereGeometry(0.19 * k, 8, 6), new THREE.MeshBasicMaterial({ visible: false }))); hit.userData = { kind: "camera", id: c.id };
        g.add(cone); g.matrixAutoUpdate = false; groups.cams.add(g);
        const foot = new THREE.Group(); groups.cams.add(foot);
        return { c, g, cone, foot, sel, col, size, last: "" };
      });
    }
    /** Place the cameras; pose(c) gives { o, f, l, u }. */
    function poseCameras(pose, show) {
      for (const e of cams) {
        const P = pose(e.c); e.g.visible = !!P; e.foot.visible = !!P && show.foot && e.c.on; if (!P) continue;
        e.pose = P; e.g.matrix.set(P.f[0], P.l[0], P.u[0], P.o[0], P.f[1], P.l[1], P.u[1], P.o[1], P.f[2], P.l[2], P.u[2], P.o[2], 0, 0, 0, 1); e.g.matrixWorldNeedsUpdate = true; e.cone.visible = show.cones;
        if (!show.foot || e.c.mount !== "world") { e.foot.visible = false; continue; }
        const key = [...e.c.p, ...e.c.r, e.c.hfov, e.c.resolution].join(); if (key === e.last) continue;
        e.last = key; empty(e.foot);
        const poly = camera.footprint(e.c, P, e.size); if (poly.length < 3) continue;
        const T = []; for (let i = 1; i + 1 < poly.length; i++) T.push(...poly[0], 0.016, ...poly[i], 0.016, ...poly[i + 1], 0.016);
        put(e.foot, new THREE.Mesh(setPos(new THREE.BufferGeometry(), T), flat(e.col, { opacity: e.sel ? 0.15 : 0.07 })), 1); put(e.foot, new THREE.LineLoop(setPos(new THREE.BufferGeometry(), poly.flatMap((p) => [p[0], p[1], 0.018])), line(e.col, { opacity: e.sel ? 0.95 : 0.5 })), 2);
      }
    }

    /* ---------------- floor ---------------- */
    function setHeat(map) {
      empty(groups.heat); if (!map) return;
      const { nx, ny, cls, cell, x0, y0 } = map, px = new Uint8Array(nx * ny * 4);
      for (let i = 0; i < nx * ny; i++) if (cls[i] < 3) { const c = CLASS[cls[i]]; px.set([c >> 16, (c >> 8) & 255, c & 255, 150], 4 * i); }
      const tex = new THREE.DataTexture(px, nx, ny, THREE.RGBAFormat); tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.needsUpdate = true;
      const m = put(groups.heat, new THREE.Mesh(new THREE.PlaneGeometry(nx * cell, ny * cell), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })), 0); m.position.set(x0 + (nx * cell) / 2, y0 + (ny * cell) / 2, 0.008);
    }
    /** Walking path as a ribbon. pts: [x, y, yaw], cls: class per point or null. */
    function setPath(pts, cls) {
      empty(groups.path);
      const P = [], C = [], N = [], col = new THREE.Color(), w = 0.055; let from = pts[0], along = 0;
      for (let i = 1; i < pts.length; i++) {
        const b = pts[i], d = Math.hypot(b[0] - from[0], b[1] - from[1]); if (d < 0.04) continue;
        const nx = (-(b[1] - from[1]) / d) * w, ny = ((b[0] - from[0]) / d) * w, z = 0.022; col.set(cls ? CLASS[cls[i]] : 0x3c78d8);
        for (const [q, s] of [[from, 1], [from, -1], [b, 1], [b, 1], [from, -1], [b, -1]]) { P.push(q[0] + s * nx, q[1] + s * ny, z); C.push(col.r, col.g, col.b); }
        along += d; if (along > 1) { along = 0; const ux = (b[0] - from[0]) / d, uy = (b[1] - from[1]) / d; N.push(b[0] + ux * 0.14, b[1] + uy * 0.14, z + 0.004, b[0] - uy * 0.09, b[1] + ux * 0.09, z + 0.004, b[0] + uy * 0.09, b[1] - ux * 0.09, z + 0.004); }
        from = b;
      }
      if (!P.length) return;
      const g = setPos(new THREE.BufferGeometry(), P); g.setAttribute("color", new THREE.Float32BufferAttribute(C, 3)); put(groups.path, new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })), 1);
      if (N.length) put(groups.path, new THREE.Mesh(setPos(new THREE.BufferGeometry(), N), new THREE.MeshBasicMaterial({ color: 0x14202e, side: THREE.DoubleSide })), 2);
    }
    /** Way points of the step being edited, and a box around the selected thing. */
    let ring = null;
    function setMarks(points, box) {
      empty(groups.marks); ring = null;
      (points || []).forEach((p, i) => { const m = put(groups.marks, new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.10, 0.05, 20), new THREE.MeshBasicMaterial({ color: 0x1f5fbf })), 5); m.rotation.x = Math.PI / 2; m.position.set(p[0], p[1], 0.03); m.userData = { kind: "point", index: i }; });
      if (points && points.length > 1) put(groups.marks, new THREE.Line(setPos(new THREE.BufferGeometry(), points.flatMap((p) => [p[0], p[1], 0.03])), line(0x1f5fbf)), 5);
      if (box) { const [x, y, z] = box.size, e = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(x + 0.04, y + 0.04, z + 0.04)), line(0x1f5fbf, { depthTest: false })); ring = put(groups.marks, e, 6); }
    }
    function poseBox(p, yaw, z) { if (ring) { ring.position.set(p[0], p[1], z); ring.rotation.z = yaw; } }

    /* ---------------- handles ---------------- */
    const AX = [0xd9453b, 0x3a9b4f, 0x3171d6], gz = groups.gizmo, top = { depthTest: false, transparent: true, side: THREE.DoubleSide };
    let mode = "", parts = {};
    function buildGizmo(next) {
      if (next === mode) return; mode = next; empty(gz); parts = {};
      const add = (name, g, col, o) => { const m = put(gz, new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: col, ...top, ...o })), 20); m.userData = { kind: "gizmo", part: name }; (parts[name] = parts[name] || []).push(m); return m; };
      const arrow = (i) => { const n = "xyz"[i], q = i === 0 ? [0, 0, -Math.PI / 2] : i === 1 ? [0, 0, 0] : [Math.PI / 2, 0, 0], at = (d) => [0, 1, 2].map((k) => (k === i ? d : 0)); for (const [g, d, o] of [[new THREE.CylinderGeometry(0.018, 0.018, 0.82, 8), 0.45, {}], [new THREE.ConeGeometry(0.06, 0.2, 14), 0.95, {}], [new THREE.CylinderGeometry(0.10, 0.10, 1.0, 6), 0.58, { visible: false }]]) { const m = add(n, g, AX[i], o); m.rotation.set(...q); m.position.set(...at(d)); } };
      if (next.includes("x")) arrow(0); if (next.includes("y")) arrow(1); if (next.includes("z")) arrow(2);
      if (next.includes("x") && next.includes("y")) { const m = add("xy", new THREE.PlaneGeometry(0.26, 0.26), 0xe6b422, { opacity: 0.75 }); m.position.set(0.24, 0.24, 0); }
      if (next.includes("Y")) for (const o of [{}, { visible: false }]) add("yaw", new THREE.TorusGeometry(0.82, o.visible === false ? 0.09 : 0.016, 8, 48), AX[2], o);
      if (next.includes("P")) for (const o of [{}, { visible: false }]) add("pitch", new THREE.TorusGeometry(0.82, o.visible === false ? 0.09 : 0.016, 8, 48), AX[1], o).rotation.x = Math.PI / 2;
      if (next.includes("R")) for (const o of [{}, { visible: false }]) add("roll", new THREE.TorusGeometry(0.55, o.visible === false ? 0.08 : 0.014, 8, 40), AX[0], o).rotation.y = Math.PI / 2;
    }
    /** Show the handles at p. frame: 9 numbers (row-major axes) or null for the room axes. yaw turns the pitch and roll rings along. */
    function gizmo(next, p, frame, r, scale, hot) {
      buildGizmo(next || ""); gz.visible = !!next; if (!next) return;
      const F = frame || [1, 0, 0, 0, 1, 0, 0, 0, 1]; gz.matrixAutoUpdate = false; gz.matrix.set(F[0] * scale, F[1] * scale, F[2] * scale, p[0], F[3] * scale, F[4] * scale, F[5] * scale, p[1], F[6] * scale, F[7] * scale, F[8] * scale, p[2], 0, 0, 0, 1); gz.matrixWorldNeedsUpdate = true;
      const yaw = (r[2] * Math.PI) / 180, pitch = (r[1] * Math.PI) / 180;
      for (const m of parts.pitch || []) { m.rotation.set(Math.PI / 2, 0, 0); m.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), yaw)); }
      for (const m of parts.roll || []) { m.quaternion.setFromEuler(new THREE.Euler(0, Math.PI / 2, 0)); m.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), pitch)); m.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), yaw)); }
      for (const k in parts) for (const m of parts[k]) if (m.material.visible) m.material.color.set(k === hot ? 0xffffff : k === "xy" ? 0xe6b422 : k === "x" || k === "roll" ? AX[0] : k === "y" || k === "pitch" ? AX[1] : AX[2]);
    }

    /** What a ray hits first: handles win over way points, those over cameras, those over the room. */
    function pick(view, x, y, only) {
      caster.ray.copy(view.ray.ray); view.rayAt(x, y); caster.ray.copy(view.ray.ray); caster.camera = view.cam;
      const first = (o, test) => { for (const h of caster.intersectObject(o, true)) { let m = h.object; while (m && !(m.userData && (m.userData.kind || m.userData.floor))) m = m.parent; if (m && (!test || test(m))) return { ...m.userData, point: [h.point.x, -h.point.z, h.point.y], distance: h.distance }; } return null; };
      const g = gz.visible && mode ? first(gz) : null; if (g || only === "gizmo") return g;
      return first(groups.marks) || first(groups.cams) || first(stage.moving) || first(stage.fixed);
    }
    return { setCameras, poseCameras, setHeat, setPath, setMarks, poseBox, gizmo, pick, groups, get cams() { return cams; }, CLASS };
  };
})();
