/* The handheld gripper: nine CAD parts, two hinged fingers, camera pod with three cameras,
 * optional robot flange, and the overlay that shows how far a knocked pod moves the recorded fingertip. */
(function () {
  "use strict";
  const THREE = window.THREE, EDL = (window.EDL = window.EDL || {});
  const MAT_DEF = {
    part_sensor_pod:    { color: 0xecf1f8, metalness: 0.08, roughness: 0.30 },
    part_camera_optics: { color: 0x2d3848, metalness: 0.48, roughness: 0.34 },
    part_hinge_hub:     { color: 0x334155, metalness: 0.50, roughness: 0.32 },
    part_jaw_left:      { color: 0xecf1f8, metalness: 0.08, roughness: 0.30 },
    part_jaw_right:     { color: 0xecf1f8, metalness: 0.08, roughness: 0.30 },
    part_pad_left:      { color: 0x2563eb, metalness: 0.05, roughness: 0.58 },
    part_pad_right:     { color: 0x2563eb, metalness: 0.05, roughness: 0.58 },
    part_strap_left:    { color: 0x172b54, metalness: 0.05, roughness: 0.85 },
    part_strap_right:   { color: 0x172b54, metalness: 0.05, roughness: 0.85 },
  };
  const EXPLODE_DIR = {
    part_sensor_pod: [0, 0.052, 0.014], part_camera_optics: [0, 0.052, -0.026], part_hinge_hub: [0, -0.026, 0.024],
    part_jaw_left: [-0.032, 0.006, -0.016], part_jaw_right: [0.032, 0.006, -0.016],
    part_pad_left: [0.012, 0.024, -0.030], part_pad_right: [-0.012, 0.024, -0.030],
    part_strap_left: [-0.024, -0.042, -0.010], part_strap_right: [0.024, -0.042, -0.010],
  };

  function buildGripperRig(a3d, sharedGeos, tagHex, withOnboardCams) {
    const [hx, hy, hz] = a3d.geom.hinge_local;
    const [tx, ty, tz] = a3d.geom.tcp_local;
    const [sx, sy, sz] = a3d.geom.slam_imu_local;

    const rig = new THREE.Group();
    const podGroup = new THREE.Group();
    const opticsGroup = new THREE.Group();
    const podDecorGroup = new THREE.Group();
    podGroup.add(opticsGroup, podDecorGroup);
    rig.add(podGroup);

    const lArm = new THREE.Group(); lArm.position.set(hx, hy, hz); rig.add(lArm);
    const rArm = new THREE.Group(); rArm.position.set(hx, hy, hz); rig.add(rArm);
    const padLGroup = new THREE.Group(); lArm.add(padLGroup);
    const padRGroup = new THREE.Group(); rArm.add(padRGroup);

    const meshes = {};
    Object.entries(a3d.parts).forEach(([name, p]) => {
      const mc = MAT_DEF[name] || { color: 0xe2e8f0, metalness: 0.1, roughness: 0.4 };
      const mat = new THREE.MeshStandardMaterial({ color: mc.color, metalness: mc.metalness, roughness: mc.roughness });
      const mesh = new THREE.Mesh(sharedGeos[name], mat);
      if (p.frame === "left_hinge") lArm.add(mesh);
      else if (p.frame === "right_hinge") rArm.add(mesh);
      else if (name === "part_hinge_hub") rig.add(mesh);
      else podGroup.add(mesh);
      meshes[name] = mesh;
    });

    const glassMat = new THREE.MeshStandardMaterial({ color: 0x091426, metalness: 0.85, roughness: 0.08 });
    const pupilMat = new THREE.MeshStandardMaterial({ color: 0x1e40af, metalness: 0.7, roughness: 0.12 });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, metalness: 0.15, roughness: 0.35 });
    const glintMat = new THREE.MeshBasicMaterial({ color: 0xbfe6ff });
    function addLens(x, y, z, r, rx, ry) {
      const d = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.0035, 20), glassMat);
      d.position.set(x, y, z); d.rotation.set(Math.PI / 2 + rx, 0, ry);
      opticsGroup.add(d);
      const pup = new THREE.Mesh(new THREE.SphereGeometry(r * 0.62, 12, 10), pupilMat);
      pup.position.set(x, y, z - 0.0012); opticsGroup.add(pup);
    }
    addLens(0, 0.056, -0.0195, 0.0076, 0, 0);
    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.0015, 8, 8), glintMat);
    glint.position.set(0.0018, 0.058, -0.0242); opticsGroup.add(glint);
    addLens(-0.0285, 0.0225, -0.0185, 0.0053, 0.10, 0.17);
    addLens(0.0285, 0.0225, -0.0185, 0.0053, 0.10, -0.17);
    const pill = new THREE.Mesh(new THREE.BoxGeometry(0.0085, 0.0035, 0.003), accentMat);
    pill.position.set(0, 0.0235, -0.018);
    const stripPod = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.0024, 0.0024), accentMat);
    stripPod.position.set(0, 0.0068, -0.017);
    podDecorGroup.add(pill, stripPod);

    const stripL = new THREE.Mesh(new THREE.BoxGeometry(0.0026, 0.0026, 0.060), accentMat);
    stripL.position.set(-0.0298, 0.0005, -0.058); lArm.add(stripL);
    const stripR = new THREE.Mesh(new THREE.BoxGeometry(0.0026, 0.0026, 0.060), accentMat);
    stripR.position.set(0.0298, 0.0005, -0.058); rArm.add(stripR);

    const dimpleGeo = new THREE.SphereGeometry(0.00135, 5, 5);
    const dimpleMat = new THREE.MeshStandardMaterial({ color: 0x0f2d6e, roughness: 0.8 });
    (a3d.dimples_left || []).forEach(([dx, dy, dz]) => {
      const m = new THREE.Mesh(dimpleGeo, dimpleMat); m.position.set(dx, dy, dz); padLGroup.add(m);
    });
    (a3d.dimples_right || []).forEach(([dx, dy, dz]) => {
      const m = new THREE.Mesh(dimpleGeo, dimpleMat); m.position.set(dx, dy, dz); padRGroup.add(m);
    });

    // Optional Robot Flange
    const flangeGroup = new THREE.Group();
    const slateMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.55, roughness: 0.35 });
    const tiMat = new THREE.MeshStandardMaterial({ color: 0xb0bccb, metalness: 0.72, roughness: 0.25 });
    const pearlMat = new THREE.MeshStandardMaterial({ color: 0xecf1f8, metalness: 0.12, roughness: 0.30 });
    [[0.022, 0.028, 0.046, slateMat], [0.016, 0.022, 0.064, tiMat], [0.116, 0.019, 0.128, pearlMat], [0.014, 0.0205, 0.088, accentMat]].forEach(([len, r, z, mat]) => {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 20), mat);
      c.rotation.x = Math.PI / 2; c.position.set(0, hy, z); flangeGroup.add(c);
    });
    flangeGroup.visible = false; rig.add(flangeGroup);

    const occluder = new THREE.Mesh(
      new THREE.BoxGeometry(0.072, 0.056, 0.008),
      new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92 })
    );
    occluder.position.set(0.008, 0.042, -0.052); occluder.rotation.set(0.28, -0.10, 0.18);
    occluder.visible = false; podGroup.add(occluder);

    if (tagHex != null) {
      const tag = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 10, 10), new THREE.MeshBasicMaterial({ color: tagHex }));
      tag.position.set(0, 0.078, 0.004); rig.add(tag);
    }

    const greenDot = new THREE.Mesh(new THREE.SphereGeometry(0.0052, 10, 10), new THREE.MeshBasicMaterial({ color: 0x22c55e }));
    greenDot.position.set(tx, ty, tz);
    const redDot = new THREE.Mesh(new THREE.SphereGeometry(0.0056, 10, 10), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
    redDot.position.set(tx, ty, tz);
    const leverGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(sx, sy, sz), new THREE.Vector3(tx, ty, tz)]);
    const leverLine = new THREE.Line(leverGeo, new THREE.LineBasicMaterial({ color: 0xfacc15 }));
    const errGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(tx, ty, tz), new THREE.Vector3(tx, ty, tz)]);
    const errLine = new THREE.Line(errGeo, new THREE.LineBasicMaterial({ color: 0xef4444 }));
    greenDot.visible = redDot.visible = leverLine.visible = errLine.visible = false;
    rig.add(greenDot, redDot, leverLine, errLine);

    const cameras = {};
    const frustumGroup = new THREE.Group();
    if (withOnboardCams) {
      const g = a3d.geom;
      function makeCam(pos, look, fovy, hex, fw, fh, depth) {
        const c = new THREE.PerspectiveCamera(fovy, 4 / 3, 0.015, 2.5);
        c.position.set(pos[0], pos[1], pos[2]); c.up.set(0, 1, 0); c.lookAt(look[0], look[1], look[2]);
        podGroup.add(c);
        const dir = new THREE.Vector3(look[0] - pos[0], look[1] - pos[1], look[2] - pos[2]).normalize();
        const tgt = new THREE.Vector3(pos[0], pos[1], pos[2]).addScaledVector(dir, depth);
        const pts = [
          new THREE.Vector3(pos[0], pos[1], pos[2]), new THREE.Vector3(tgt.x - fw, tgt.y - fh, tgt.z),
          new THREE.Vector3(pos[0], pos[1], pos[2]), new THREE.Vector3(tgt.x + fw, tgt.y - fh, tgt.z),
          new THREE.Vector3(pos[0], pos[1], pos[2]), new THREE.Vector3(tgt.x + fw, tgt.y + fh, tgt.z),
          new THREE.Vector3(pos[0], pos[1], pos[2]), new THREE.Vector3(tgt.x - fw, tgt.y + fh, tgt.z),
          new THREE.Vector3(tgt.x - fw, tgt.y - fh, tgt.z), new THREE.Vector3(tgt.x + fw, tgt.y - fh, tgt.z),
          new THREE.Vector3(tgt.x + fw, tgt.y - fh, tgt.z), new THREE.Vector3(tgt.x + fw, tgt.y + fh, tgt.z),
          new THREE.Vector3(tgt.x + fw, tgt.y + fh, tgt.z), new THREE.Vector3(tgt.x - fw, tgt.y + fh, tgt.z),
          new THREE.Vector3(tgt.x - fw, tgt.y + fh, tgt.z), new THREE.Vector3(tgt.x - fw, tgt.y - fh, tgt.z),
        ];
        frustumGroup.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: hex, transparent: true, opacity: 0.62 })));
        return c;
      }
      cameras.rgb = makeCam(g.cam_local, g.cam_lookat_local, g.cam_fovy_deg, tagHex || 0x3b82f6, 0.062, 0.042, 0.14);
      cameras.slamL = makeCam(g.slam_left_cam_local, g.slam_left_lookat_local, g.slam_fovy_deg, 0x22c55e, 0.044, 0.030, 0.11);
      cameras.slamR = makeCam(g.slam_right_cam_local, g.slam_right_lookat_local, g.slam_fovy_deg, 0xf59e0b, 0.044, 0.030, 0.11);
      rig.add(frustumGroup);
    }

    // Overlays live on layer 1, so onboard cameras never see them.
    for (const o of [greenDot, redDot, leverLine, errLine, frustumGroup]) o.traverse((m) => m.layers.set(1));
    rig.traverse((m) => { if (m.isMesh && m !== greenDot && m !== redDot) m.castShadow = m.receiveShadow = true; });

    return {
      rig, podGroup, meshes, cameras, frustumGroup, occluder, flangeGroup,
      setOpenDeg(deg) {
        const hr = (deg * Math.PI) / 360.0;
        lArm.rotation.y = hr; rArm.rotation.y = -hr;
      },
      setExplode(pct) {
        const e = pct / 100.0;
        Object.entries(meshes).forEach(([n, m]) => { const d = EXPLODE_DIR[n] || [0, 0, 0]; m.position.set(d[0] * e, d[1] * e, d[2] * e); });
        const pd = EXPLODE_DIR.part_sensor_pod; podDecorGroup.position.set(pd[0] * e, pd[1] * e, pd[2] * e);
        const od = EXPLODE_DIR.part_camera_optics; opticsGroup.position.set(od[0] * e, od[1] * e, od[2] * e);
        const pl = EXPLODE_DIR.part_pad_left; padLGroup.position.set(pl[0] * e, pl[1] * e, pl[2] * e);
        const pr = EXPLODE_DIR.part_pad_right; padRGroup.position.set(pr[0] * e, pr[1] * e, pr[2] * e);
        stripL.visible = stripR.visible = e < 0.08;
      },
      setPodError(txMm, tiltDeg, show) {
        const txM = txMm / 1000.0, tiltRad = (tiltDeg * Math.PI) / 180.0;
        podGroup.position.set(txM, 0, 0); podGroup.rotation.set(0, tiltRad, 0);
        const v = new THREE.Vector3(tx - sx, ty - sy, tz - sz).applyAxisAngle(new THREE.Vector3(0, 1, 0), tiltRad);
        const wrong = new THREE.Vector3(sx + txM + v.x, sy + v.y, sz + v.z);
        redDot.position.copy(wrong);
        leverGeo.setFromPoints([new THREE.Vector3(sx + txM, sy, sz), wrong]);
        errGeo.setFromPoints([new THREE.Vector3(tx, ty, tz), wrong]);
        const hasErr = Math.abs(txMm) > 0.05 || Math.abs(tiltDeg) > 0.05;
        greenDot.visible = leverLine.visible = !!show;
        redDot.visible = errLine.visible = !!show && hasErr;
        return Math.hypot(wrong.x - tx, wrong.y - ty, wrong.z - tz) * 1000.0;   // how far off the recorded fingertip is, mm
      },
      /** Place the gripper so its fingertip centre is at tcp (metres), with orientation q (w, x, y, z). */
      setPose(tcp, q) {
        if (q) rig.quaternion.set(q[1], q[2], q[3], q[0]); else rig.quaternion.identity();
        rig.position.set(tcp[0], tcp[1], tcp[2]).sub(new THREE.Vector3(tx, ty, tz).applyQuaternion(rig.quaternion));
      },
      setOpacity(a) {
        rig.traverse((m) => { if (m.isMesh && m.material.isMeshStandardMaterial) { m.material.transparent = a < 1; m.material.opacity = a; m.material.depthWrite = a >= 1; m.castShadow = a >= 1; } });
      },
      setRobotMode(flag) {
        meshes.part_strap_left.visible = meshes.part_strap_right.visible = !flag;
        flangeGroup.visible = !!flag;
      },
    };
  }

  EDL.buildGripperRig = buildGripperRig;
})();
