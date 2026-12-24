/* 3D view of a recording: both grippers, their paths, every camera, failure and recovery points. Only what the files contain is drawn. */
(function () {
  "use strict";
  const THREE = window.THREE, EDL = (window.EDL = window.EDL || {}), HEX = { left: 0x4a90e8, right: 0xe08a35, hand: 0x4a90e8 }, CAM = { ego: 0x7bd88f, exo: 0xd1b3ff, left_wrist: 0x4a90e8, right_wrist: 0xe08a35, other: 0xcccccc };

  EDL.createRecordingScene = function ({ gl, a3d, canvas }) {
    const scene = new THREE.Scene(), z = new THREE.Group(), ctx = canvas.getContext("2d");
    z.rotation.x = -Math.PI / 2;                                    // the data has z up
    scene.add(z); gl.lights(scene);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ color: 0xaeb6bf, roughness: 0.95 })), grid = new THREE.GridHelper(1, 10, 0x6b747e, 0x8b949e);
    floor.receiveShadow = true; grid.rotation.x = Math.PI / 2; z.add(floor, grid);
    const orbit = new EDL.Orbit(canvas, { theta: 0.5, phi: 1.05, radius: 1.1, target: [0, 0.08, 0], min: 0.1, max: 8, fov: 42 });
    let rec = null, hands = [], cams = [], marks = [], home = null;
    const line = (color, opacity, n) => { const l = new THREE.Line(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(3 * n), 3)), new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity })); l.frustumCulled = false; return l; };
    const drop = (o) => { z.remove(o); o.traverse((m) => { if (m.geometry && !Object.values(gl.partGeos).includes(m.geometry)) m.geometry.dispose(); }); };

    function load(r) {
      hands.forEach((h) => { drop(h.rig.rig); drop(h.path); drop(h.now); }); cams.forEach((c) => drop(c.obj)); marks.forEach(drop);
      rec = r; hands = []; cams = []; marks = [];
      const box = new THREE.Box3();
      for (const s of r.streams) {
        if (s.kind !== "ee_pose" || !s.t.length) continue;
        const every = Math.max(1, Math.floor(s.t.length / 4000)), n = Math.floor(s.t.length / every), path = line(HEX[s.role], 0.45, n), p = path.geometry.attributes.position;
        for (let i = 0; i < n; i++) { p.setXYZ(i, s.c.x[i * every], s.c.y[i * every], s.c.z[i * every]); box.expandByPoint(new THREE.Vector3(s.c.x[i * every], s.c.y[i * every], s.c.z[i * every])); }
        const rig = EDL.buildGripperRig(a3d, gl.partGeos, HEX[s.role], false), now = line(HEX[s.role], 1, 41);
        z.add(rig.rig, path, now);
        hands.push({ s, rig, path, now, grip: r.streams.find((x) => x.kind === "gripper" && x.role === s.role) });
      }
      const roles = new Set([...r.streams.filter((s) => s.kind === "camera_pose").map((s) => s.role), ...Object.keys((r.calibration && r.calibration.cameras) || {})]);
      for (const role of roles) {
        const cal = ((r.calibration || {}).cameras || {})[role] || { width: 4, height: 3, fx: 3, fy: 3, cx: 2, cy: 1.5 }, d = role.endsWith("wrist") ? 0.045 : 0.11, c = (u, v) => new THREE.Vector3(((u - cal.cx) / cal.fx) * d, ((v - cal.cy) / cal.fy) * d, d), q = [c(0, 0), c(cal.width, 0), c(cal.width, cal.height), c(0, cal.height)], o = new THREE.Vector3(), pts = [];
        q.forEach((v, i) => pts.push(o, v, v, q[(i + 1) % 4]));
        pts.push(q[0].clone().lerp(q[1], 0.35), q[0].clone().lerp(q[1], 0.5).add(new THREE.Vector3(0, -d * 0.18, 0)), q[0].clone().lerp(q[1], 0.5).add(new THREE.Vector3(0, -d * 0.18, 0)), q[0].clone().lerp(q[1], 0.65));
        const obj = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: CAM[role] || CAM.other }));
        obj.frustumCulled = false; z.add(obj); cams.push({ role, obj });
      }
      if (box.isEmpty()) box.set(new THREE.Vector3(-0.3, -0.3, 0), new THREE.Vector3(0.3, 0.3, 0.3));
      const m = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()), span = Math.max(0.4, size.x, size.y) * 1.7, low = box.min.z < 0.15 && box.min.z > -0.05 ? 0 : box.min.z - 0.03;
      floor.scale.set(span, span, 1); grid.scale.setScalar(span); floor.position.set(m.x, m.y, low - 0.001); grid.position.set(m.x, m.y, low);
      // Far enough for the whole path plus one gripper length above it, also in a narrow window.
      const aspect = Math.min(1, canvas.clientWidth / Math.max(1, canvas.clientHeight)) || 1, ball = 0.5 * Math.hypot(size.x + 0.12, size.y + 0.12, size.z + 0.2);
      home = { theta: 0.55, phi: 1.08, radius: ball / Math.sin(Math.atan(Math.tan((21 * Math.PI) / 180) * aspect)), target: [m.x, m.z + 0.05, -m.y] };
      orbit.go(home);
    }
    /** Failure and recovery events as points on the path of the hand they belong to. */
    function events(list) {
      marks.forEach(drop); marks = [];
      for (const e of list) for (const h of hands) {
        if (e.hand !== "both" && e.hand !== h.s.role && h.s.role !== "hand") continue;
        const p = EDL.recording.pose(h.s, e.t_s);
        if (!p) continue;
        const ball = new THREE.Mesh(new THREE.SphereGeometry(0.008, 14, 10), new THREE.MeshBasicMaterial({ color: { failure: 0xe5484d, recovery: 0x30a46c, anomaly: 0xe0a92b }[e.class] }));
        ball.position.set(...p.p); z.add(ball); marks.push(ball);
      }
    }
    const inverse = new THREE.Matrix4();
    function tick(T) {
      if (!rec) return;
      const R = EDL.recording;
      for (const h of hands) {
        const p = R.pose(h.s, T), g = h.grip && R.at(h.grip, T);
        h.rig.rig.visible = !!p;
        if (p) h.rig.setPose(p.p, [p.q[3], p.q[0], p.q[1], p.q[2]]);
        if (g) h.rig.setOpenDeg(h.grip.c.deg ? R.value(h.grip, "deg", g) : EDL.recChecks.jawDeg(R.value(h.grip, "mm", g)));
        const a = h.now.geometry.attributes.position;
        let last = p ? p.p : [0, 0, 0];
        for (let i = 40; i >= 0; i--) { const q = R.pose(h.s, T - (40 - i) * 0.03); if (q) last = q.p; a.setXYZ(i, ...last); }
        a.needsUpdate = true; h.now.visible = !!p;
      }
      for (const c of cams) { const p = R.cameraPose(rec, c.role, T); c.obj.visible = !!p; if (p) { c.obj.position.set(...p.p); c.obj.quaternion.set(...p.q); } }
      scene.updateMatrixWorld(true); inverse.copy(z.matrixWorld).invert();
      gl.shadows(); gl.fit(canvas, 1.5);
      gl.draw(ctx, scene, orbit.update(), 0, 0, canvas.width, canvas.height);
    }
    return { load, events, tick, home: () => orbit.go(home), view: (v) => orbit.go({ ...home, ...{ front: { theta: 0.55, phi: 1.08 }, side: { theta: 1.57, phi: 1.3 }, top: { theta: 0, phi: 0.09 } }[v] }) };
  };
})();
