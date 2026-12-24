/* Unified Single-WebGL-Context 3D Engine:
 * - Articulated 3D Collector Avatar (2-bone analytic IK arms + head-mounted Ego cam)
 * - External Tripod Exo Camera + 6 Live Onboard Gripper Cameras = 8 LIVE REAL-TIME VIEWS
 * - 3 Themed Scenes (Kitchen / Industrial / Retail) with Direct Click-and-Drag Prop Editing
 * - Live Manual Grab/Place + Real-time Fault Injection + 3D Asset Library Inspector
 */
(function () {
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

  function makeGeo(THREE, verts, faces) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    g.setIndex(faces);
    g.computeVertexNormals();
    return g;
  }

  function buildProceduralObject(THREE, id) {
    const grp = new THREE.Group();
    if (id === "cup_obj") {
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.030, 0.080, 26, 1, true), new THREE.MeshStandardMaterial({ color: 0xe05747, roughness: 0.42, side: THREE.DoubleSide }));
      body.position.z = 0.040; body.rotation.x = Math.PI / 2;
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.030, 0.030, 0.005, 26), new THREE.MeshStandardMaterial({ color: 0xd14b3c, roughness: 0.5 }));
      base.position.z = 0.0025; base.rotation.x = Math.PI / 2;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.0022, 10, 26), new THREE.MeshStandardMaterial({ color: 0xf7efe0, roughness: 0.35 }));
      rim.position.z = 0.080;
      grp.add(body, base, rim);
      return grp;
    }
    if (id === "peg_obj") {
      const peg = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.078, 22), new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.32 }));
      peg.rotation.x = Math.PI / 2; peg.position.z = 0.039;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.0103, 0.0103, 0.005, 22), new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.3 }));
      cap.rotation.x = Math.PI / 2; cap.position.z = 0.076;
      grp.add(peg, cap);
      return grp;
    }
    if (id === "socket_block") {
      const blk = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.044, 28), new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55 }));
      blk.rotation.x = Math.PI / 2; blk.position.z = 0.022;
      const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.045, 22), new THREE.MeshBasicMaterial({ color: 0x0b1120 }));
      hole.rotation.x = Math.PI / 2; hole.position.z = 0.022;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0155, 0.0022, 10, 26), new THREE.MeshBasicMaterial({ color: 0x22d3ee }));
      ring.position.z = 0.045;
      grp.add(blk, hole, ring);
      return grp;
    }
    return null;
  }

  function buildGripperRig(THREE, a3d, sharedGeos, tagHex, withOnboardCams) {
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
        return Math.hypot(wrong.x - tx, wrong.y - ty, wrong.z - tz) * 1000.0;
      },
      setRobotMode(flag) {
        meshes.part_strap_left.visible = meshes.part_strap_right.visible = !flag;
        flangeGroup.visible = !!flag;
      },
    };
  }

  // ==================== Articulated 3D Collector Avatar (2-bone analytic IK + Ego Cam) ====================
  function buildCollectorAvatar(THREE) {
    const group = new THREE.Group();
    const shirtMat = new THREE.MeshStandardMaterial({ color: 0x26446b, roughness: 0.78 });
    const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x2f5380, roughness: 0.76 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xe6be9a, roughness: 0.65 });
    const gloveMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.45 });
    const lensMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });

    // Torso (stands at MuJoCo y = -0.37 facing +Y across the table)
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.155, 0.42, 22), shirtMat);
    torso.rotation.x = Math.PI / 2;
    torso.scale.set(1.12, 1.0, 0.62);
    torso.position.set(0, -0.37, 0.23);
    group.add(torso);

    // Smooth shoulder yoke connecting torso cleanly to left/right shoulder joints
    const yoke = new THREE.Mesh(new THREE.CylinderGeometry(0.050, 0.050, 0.37, 16), shirtMat);
    yoke.rotation.z = Math.PI / 2;
    yoke.position.set(0, -0.35, 0.42);
    group.add(yoke);

    // Neck + Head + Head-Mounted Ego Camera Rig
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.050, 0.09, 14), skinMat);
    neck.rotation.x = Math.PI / 2; neck.position.set(0, -0.355, 0.475);
    group.add(neck);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, -0.35, 0.56);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.090, 22, 18), skinMat);
    head.scale.set(0.92, 0.96, 1.05);
    headGroup.add(head);
    // Hair / cap
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.094, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.52), darkMat);
    cap.rotation.x = Math.PI / 2 - 0.18;
    cap.position.set(0, -0.004, 0.015);
    headGroup.add(cap);
    // Headband + Ego Action Camera on forehead facing +Y toward table
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.092, 0.0085, 8, 26), darkMat);
    band.position.set(0, 0, 0.025);
    headGroup.add(band);
    const egoBox = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.030, 0.032), darkMat);
    egoBox.position.set(0, 0.098, 0.024);
    headGroup.add(egoBox);
    const egoLens = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.010, 16), lensMat);
    egoLens.position.set(0, 0.115, 0.024);
    headGroup.add(egoLens);

    // Real Ego First-Person PerspectiveCamera positioned cleanly ahead of forehead/lens
    const egoCam = new THREE.PerspectiveCamera(62, 4 / 3, 0.03, 4.0);
    egoCam.position.set(0, 0.145, 0.024);
    headGroup.add(egoCam);
    group.add(headGroup);

    // Stored target in MuJoCo Z-up frame (aimed in world space after updateMatrixWorld)
    const egoTargetMj = new THREE.Vector3(0, 0.04, 0.10);

    // Two-segment IK arm builder
    function makeLimbSeg(rTop, rBot, mat) {
      const geo = new THREE.CylinderGeometry(rTop, rBot, 1.0, 12);
      return new THREE.Mesh(geo, mat);
    }
    function buildArm(side) {
      const shPos = new THREE.Vector3(side * 0.185, -0.35, 0.42);
      const shJoint = new THREE.Mesh(new THREE.SphereGeometry(0.048, 12, 12), shirtMat);
      shJoint.position.copy(shPos);
      const elJoint = new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 12), sleeveMat);
      const wrist = new THREE.Mesh(new THREE.SphereGeometry(0.034, 12, 12), gloveMat);
      const upper = makeLimbSeg(0.040, 0.034, sleeveMat);
      const fore = makeLimbSeg(0.033, 0.027, skinMat);
      group.add(shJoint, elJoint, wrist, upper, fore);
      return { shPos, side, elJoint, wrist, upper, fore };
    }
    const leftArm = buildArm(-1);
    const rightArm = buildArm(+1);

    const upAxis = new THREE.Vector3(0, 1, 0);
    function alignSeg(mesh, a, b) {
      const dir = new THREE.Vector3().subVectors(b, a);
      const len = Math.max(0.01, dir.length());
      mesh.scale.set(1, len, 1);
      mesh.position.copy(a).addScaledVector(dir, 0.5);
      mesh.quaternion.setFromUnitVectors(upAxis, dir.normalize());
    }

    // Analytic 2-bone IK solver in MuJoCo Z-up frame
    function solveArm(arm, target) {
      const L1 = 0.255, L2 = 0.255;
      const toT = new THREE.Vector3().subVectors(target, arm.shPos);
      const d = Math.max(0.08, Math.min(L1 + L2 - 0.01, toT.length()));
      const dir = toT.clone().normalize();
      // Law of cosines for shoulder angle
      const cosA = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
      const aProj = L1 * cosA;
      const h = Math.sqrt(Math.max(0, L1 * L1 - aProj * aProj));
      // Pole vector pulls elbows outward and slightly down for natural human stance
      const pole = new THREE.Vector3(arm.side * 0.72, -0.20, -0.66).normalize();
      const perp = pole.sub(dir.clone().multiplyScalar(pole.dot(dir))).normalize();
      const elbow = arm.shPos.clone().addScaledVector(dir, aProj).addScaledVector(perp, h);
      arm.elJoint.position.copy(elbow);
      arm.wrist.position.copy(target);
      alignSeg(arm.upper, arm.shPos, elbow);
      alignSeg(arm.fore, elbow, target);
    }

    function updatePose(lWristMj, rWristMj) {
      solveArm(leftArm, lWristMj);
      solveArm(rightArm, rWristMj);
      // Head subtly tracks midpoint of both hands; egoCam is aimed in world space in renderLiveAllViews
      const mid = lWristMj.clone().add(rWristMj).multiplyScalar(0.5);
      const yaw = Math.atan2(mid.x, Math.max(0.25, mid.y + 0.35)) * 0.45;
      headGroup.rotation.z = -yaw;
      egoTargetMj.set(mid.x * 0.85, Math.max(0.02, mid.y + 0.08), Math.max(0.02, mid.z - 0.14));
    }

    return { group, egoCam, egoTargetMj, updatePose };
  }

  // ==================== External Tripod Exo Camera Prop ====================
  function buildExoTripod(THREE) {
    const g = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.45, roughness: 0.45 });
    const slate = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.35, roughness: 0.55 });
    const cyan = new THREE.MeshBasicMaterial({ color: 0x22d3ee });

    // Place on back-left corner of the table, well in front of the back wall (y = 0.40)
    const camPos = new THREE.Vector3(-0.48, 0.25, 0.34);
    const targetMj = new THREE.Vector3(0.02, -0.06, 0.15);

    const headPivot = new THREE.Group();
    headPivot.position.copy(camPos);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.044, 0.068), dark);
    headPivot.add(body);
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.020, 16), cyan);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(0, 0, 0.040); // Group.lookAt aims +Z toward target
    headPivot.add(lens);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.0045, 8, 8), new THREE.MeshBasicMaterial({ color: 0x22c55e }));
    led.position.set(0.020, 0.016, 0.036);
    headPivot.add(led);
    g.add(headPivot);

    // Three-legged mini studio tripod seated cleanly on tabletop z = 0
    const hubPos = new THREE.Vector3(camPos.x, camPos.y, camPos.z - 0.03);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.011, 0.22, 10), slate);
    pole.rotation.x = Math.PI / 2;
    pole.position.set(camPos.x, camPos.y, 0.20);
    g.add(pole);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.020, 12), dark);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(camPos.x, camPos.y, 0.12);
    g.add(collar);
    const upAxis = new THREE.Vector3(0, 1, 0);
    [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3].forEach((ang) => {
      const a = new THREE.Vector3(camPos.x, camPos.y, 0.12);
      const b = new THREE.Vector3(camPos.x + Math.cos(ang) * 0.085, camPos.y + Math.sin(ang) * 0.085, 0.004);
      const dir = new THREE.Vector3().subVectors(b, a);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0065, dir.length(), 8), dark);
      leg.position.copy(a).addScaledVector(dir, 0.5);
      leg.quaternion.setFromUnitVectors(upAxis, dir.normalize());
      g.add(leg);
    });

    // Camera placed just clear of the tripod lens to avoid self-occlusion
    const exoCam = new THREE.PerspectiveCamera(48, 4 / 3, 0.04, 5.0);
    const fwd = new THREE.Vector3().subVectors(targetMj, camPos).normalize();
    exoCam.position.copy(camPos).addScaledVector(fwd, 0.06);

    return { group: g, headPivot, exoCam, targetMj };
  }

  // ==================== Unified Single-Renderer Studio ====================
  function createUnifiedStudio(callbacks) {
    const THREE = window.THREE;
    const a3d = window.UMI_ASSETS_3D;
    if (!THREE || !a3d) return null;

    const glRenderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    glRenderer.setSize(760, 460, false);
    glRenderer.setPixelRatio(1);
    glRenderer.autoClear = true;

    const sharedGeos = {};
    Object.entries(a3d.parts).forEach(([n, p]) => { sharedGeos[n] = makeGeo(THREE, p.vertices, p.faces); });
    const objGeos = {};
    Object.entries(a3d.scene_objects || {}).forEach(([n, s]) => { objGeos[n] = makeGeo(THREE, s.vertices, s.faces); });

    function makeSceneObject(assetId) {
      if (objGeos[assetId]) {
        const s = a3d.scene_objects[assetId];
        return new THREE.Mesh(objGeos[assetId], new THREE.MeshStandardMaterial({
          color: new THREE.Color(s.rgb[0], s.rgb[1], s.rgb[2]),
          roughness: 0.44, metalness: 0.06,
        }));
      }
      return buildProceduralObject(THREE, assetId);
    }

    function addLights(sc) {
      sc.add(new THREE.HemisphereLight(0xf8fafc, 0x334155, 0.92));
      const k = new THREE.DirectionalLight(0xffffff, 0.92); k.position.set(0.55, 1.05, 0.72); sc.add(k);
      const f = new THREE.DirectionalLight(0xc2dcff, 0.44); f.position.set(-0.65, 0.55, -0.55); sc.add(f);
    }

    let isDark = document.documentElement.getAttribute("data-theme") === "dark";
    function bgHex() { return isDark ? 0x0f172a : 0x2f3e52; }

    // -------- Scene 1: Live Bimanual Studio + Avatar + 3 Themed Environments --------
    const biScene = new THREE.Scene();
    biScene.background = new THREE.Color(bgHex());
    addLights(biScene);

    const mjWorld = new THREE.Group();
    mjWorld.rotation.x = -Math.PI / 2; // MuJoCo Z-up -> Three.js Y-up
    biScene.add(mjWorld);

    // Themed workbench environment (desk + mat + back wall + zone frame)
    const envGroup = new THREE.Group();
    const tableMesh = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.68, 0.04), new THREE.MeshStandardMaterial({ color: 0xd6be9c, roughness: 0.78 }));
    tableMesh.position.set(0, 0.05, -0.021);
    const matMesh = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.42, 0.004), new THREE.MeshStandardMaterial({ color: 0x3d5a58, roughness: 0.92 }));
    matMesh.position.set(0, 0.04, -0.001);
    const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(1.40, 0.03, 0.72), new THREE.MeshStandardMaterial({ color: 0xdde5ec, roughness: 0.88 }));
    wallMesh.position.set(0, 0.40, 0.32);
    const deskGrid = new THREE.GridHelper(0.74, 15, 0x94a3b8, 0x64748b);
    deskGrid.rotation.x = Math.PI / 2; deskGrid.position.set(0, 0.04, 0.002);
    deskGrid.material.transparent = true; deskGrid.material.opacity = 0.25;
    const zoneRing = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-0.12, -0.08, 0.003), new THREE.Vector3(0.12, -0.08, 0.003),
        new THREE.Vector3(0.12, 0.08, 0.003), new THREE.Vector3(-0.12, 0.08, 0.003),
      ]),
      new THREE.LineBasicMaterial({ color: 0x22c55e })
    );
    envGroup.add(tableMesh, matMesh, wallMesh, deskGrid, zoneRing);
    mjWorld.add(envGroup);

    // Collector Avatar & External Exo Tripod
    const avatar = buildCollectorAvatar(THREE);
    mjWorld.add(avatar.group);
    const exo = buildExoTripod(THREE);
    mjWorld.add(exo.group, exo.exoCam);

    // Both UMI-F3 Grippers
    const leftRig = buildGripperRig(THREE, a3d, sharedGeos, 0x3b82f6, true);
    const rightRig = buildGripperRig(THREE, a3d, sharedGeos, 0xf59e0b, true);
    mjWorld.add(leftRig.rig, rightRig.rig);

    // Editable Scene Props
    const propGroup = new THREE.Group();
    mjWorld.add(propGroup);
    let props = []; // { id, assetId, name_zh, mesh, pos:Vector3, rotDeg, scale, static, grabbedBy }
    let selectedPropId = null;
    let propCounter = 1;

    // Cyan selection ring on table
    const selRing = new THREE.Mesh(
      new THREE.RingGeometry(0.055, 0.068, 28),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee, side: THREE.DoubleSide })
    );
    selRing.position.z = 0.004; selRing.visible = false;
    mjWorld.add(selRing);

    const mainCanvas = document.getElementById("liveMainCanvas");
    const mainCtx = mainCanvas ? mainCanvas.getContext("2d") : null;
    const cam8Canvas = document.getElementById("live6CamCanvas");
    const cam8Ctx = cam8Canvas ? cam8Canvas.getContext("2d") : null;

    const mainCam = new THREE.PerspectiveCamera(44, 16 / 10, 0.02, 5.0);
    const biTarget = new THREE.Vector3(-0.02, 0.12, 0.04);
    let biTheta = 1.06, biPhi = 1.02, biRadius = 1.24;
    let biTgtTheta = biTheta, biTgtPhi = biPhi, biTgtRadius = biRadius;
    let activePreset = "exo";

    // Studio state
    let curSceneId = "kitchen_prep";
    let mode = "replay"; // "replay" | "manual"
    let tool = "orbit";  // "orbit" | "move_prop"
    let controlHand = "R";
    let simTime = 0;
    let playing = true;
    let speed = 1.0;
    let showFrustums = true;
    let showAvatar = true;
    let faultTxMm = 0, faultTiltDeg = 0;
    let faultOcclude = false, faultSyncDrift = false, faultEncFreeze = false;
    let frozenRightDeg = 42;
    let manualState = {
      L: { x: -0.21, y: -0.02, z: 0.18, open: 48 },
      R: { x: 0.22, y: -0.02, z: 0.18, open: 46 },
    };
    const scopeHistory = [];
    let lastTickMs = performance.now();
    let prevL = new THREE.Vector3(-0.21, -0.02, 0.18), prevR = new THREE.Vector3(0.22, -0.02, 0.18);
    let prevVL = new THREE.Vector3(), prevVR = new THREE.Vector3();
    let frameTick = 0;

    function assetName(assetId) {
      const c = (a3d.catalog || []).find((x) => x.id === assetId);
      return c ? c.name_zh : assetId;
    }

    function addPropInstance(def) {
      const mesh = makeSceneObject(def.assetId);
      if (!mesh) return null;
      const p = {
        id: def.id || `${def.assetId}_${propCounter++}`,
        assetId: def.assetId,
        name_zh: assetName(def.assetId),
        mesh,
        pos: new THREE.Vector3(def.pos[0], def.pos[1], def.pos[2] || 0),
        rotDeg: Number(def.rotDeg || 0),
        scale: Number(def.scale || 1.0),
        static: !!def.static,
        grabbedBy: null,
      };
      mesh.userData = { propId: p.id };
      mesh.position.copy(p.pos);
      mesh.rotation.z = (p.rotDeg * Math.PI) / 180.0;
      mesh.scale.setScalar(p.scale);
      propGroup.add(mesh);
      props.push(p);
      return p;
    }

    function syncPropsList() {
      if (callbacks.onPropsChange) {
        callbacks.onPropsChange(
          props.map((p) => ({
            id: p.id, assetId: p.assetId, name_zh: p.name_zh,
            x: p.pos.x, y: p.pos.y, rotDeg: p.rotDeg, scale: p.scale, static: p.static,
          })),
          selectedPropId
        );
      }
    }

    function loadScene(sceneId) {
      const sc = (a3d.scenes && a3d.scenes[sceneId]) || Object.values(a3d.scenes)[0];
      if (!sc) return;
      curSceneId = sc.scene_id;
      // Apply environment theme
      tableMesh.material.color.set(sc.theme.table_color);
      matMesh.material.color.set(sc.theme.mat_color);
      wallMesh.material.color.set(sc.theme.wall_color);
      zoneRing.material.color.set(sc.theme.accent_color);
      const [zx, zy, zw, zh] = sc.theme.zone_box;
      zoneRing.geometry.setFromPoints([
        new THREE.Vector3(zx - zw / 2, zy - zh / 2, 0.003), new THREE.Vector3(zx + zw / 2, zy - zh / 2, 0.003),
        new THREE.Vector3(zx + zw / 2, zy + zh / 2, 0.003), new THREE.Vector3(zx - zw / 2, zy + zh / 2, 0.003),
      ]);

      while (propGroup.children.length) propGroup.remove(propGroup.children[0]);
      props = [];
      selectedPropId = null;
      (sc.props || []).forEach((d) => addPropInstance(d));
      simTime = 0;
      scopeHistory.length = 0;
      const scr = document.getElementById("biScrub");
      if (scr) { scr.max = sc.demo.duration_s; scr.value = 0; }
      if (callbacks.onSceneChange) callbacks.onSceneChange(sc);
      syncPropsList();
    }

    function interpDemo(wps, t) {
      let cur = wps[0], grabbed = null, released = [];
      for (let i = 0; i < wps.length - 1; i++) {
        const a = wps[i], b = wps[i + 1];
        if (a.grab && t >= a.t) grabbed = a.grab;
        if (a.release && t >= a.t) { if (grabbed === a.release) grabbed = null; released.push(a.release); }
        if (t >= a.t && t <= b.t) {
          const u = Math.max(0, Math.min(1, (t - a.t) / Math.max(0.001, b.t - a.t)));
          const s = u * u * (3 - 2 * u);
          return {
            pos: [a.pos[0] + (b.pos[0] - a.pos[0]) * s, a.pos[1] + (b.pos[1] - a.pos[1]) * s, a.pos[2] + (b.pos[2] - a.pos[2]) * s],
            open: a.open + (b.open - a.open) * s,
            grabbed,
          };
        }
        cur = b;
      }
      if (cur.release && grabbed === cur.release) grabbed = null;
      return { pos: cur.pos, open: cur.open, grabbed };
    }

    function computeTasks() {
      const sc = a3d.scenes[curSceneId];
      if (!sc || !sc.tasks) return [];
      return sc.tasks.map((t) => {
        const p = props.find((x) => x.id === t.propId);
        if (!p) return { ...t, done: false, distMm: 999 };
        const distMm = Math.hypot(p.pos.x - t.target[0], p.pos.y - t.target[1]) * 1000.0;
        return { ...t, done: distMm <= t.radiusMm, distMm: Math.round(distMm) };
      });
    }

    function updateSceneAndAvatar(dtSec) {
      const tcpOff = a3d.geom.tcp_local;
      const sc = a3d.scenes[curSceneId];
      let lTcp, rTcp, lOpen, rOpen;

      if (mode === "replay" && sc && sc.demo) {
        const dur = sc.demo.duration_s;
        if (playing) {
          const prevT = simTime;
          simTime = (simTime + dtSec * speed) % dur;
          if (simTime < prevT) {
            // Reset demo props cleanly at loop start
            sc.props.forEach((d) => {
              const p = props.find((x) => x.id === d.id);
              if (p) { p.pos.set(d.pos[0], d.pos[1], d.pos[2] || 0); p.mesh.position.copy(p.pos); }
            });
          }
        }
        const ls = interpDemo(sc.demo.left_wps, simTime);
        const rs = interpDemo(sc.demo.right_wps, simTime);
        lTcp = new THREE.Vector3(...ls.pos);
        rTcp = new THREE.Vector3(...rs.pos);
        lOpen = ls.open;
        rOpen = faultEncFreeze ? frozenRightDeg : rs.open;

        // Move grabbed props along with hands in replay
        if (ls.grabbed) {
          const p = props.find((x) => x.id === ls.grabbed);
          if (p) { p.pos.set(lTcp.x, lTcp.y, Math.max(0.0, lTcp.z - 0.032)); p.mesh.position.copy(p.pos); }
        }
        if (rs.grabbed && !faultEncFreeze) {
          const p = props.find((x) => x.id === rs.grabbed);
          if (p) { p.pos.set(rTcp.x, rTcp.y, Math.max(0.0, rTcp.z - 0.032)); p.mesh.position.copy(p.pos); }
        }
        const scr = document.getElementById("biScrub");
        const tlb = document.getElementById("biTimeLbl");
        if (scr && !scr.matches(":active")) scr.value = simTime.toFixed(2);
        if (tlb) tlb.textContent = `${simTime.toFixed(2)}s / ${dur.toFixed(2)}s`;
      } else {
        lTcp = new THREE.Vector3(manualState.L.x, manualState.L.y, manualState.L.z);
        rTcp = new THREE.Vector3(manualState.R.x, manualState.R.y, manualState.R.z);
        lOpen = manualState.L.open;
        rOpen = faultEncFreeze ? frozenRightDeg : manualState.R.open;

        props.forEach((p) => {
          if (p.static) return;
          if (!p.grabbedBy) {
            if (lOpen < 32 && lTcp.distanceTo(p.pos) < 0.088) p.grabbedBy = "L";
            else if (!faultEncFreeze && rOpen < 32 && rTcp.distanceTo(p.pos) < 0.088) p.grabbedBy = "R";
          } else {
            const ho = p.grabbedBy === "L" ? lOpen : rOpen;
            if (ho > 40) p.grabbedBy = null;
          }
          if (p.grabbedBy === "L") p.pos.set(lTcp.x, lTcp.y, Math.max(0.0, lTcp.z - 0.032));
          else if (p.grabbedBy === "R") p.pos.set(rTcp.x, rTcp.y, Math.max(0.0, rTcp.z - 0.032));
          else if (p.pos.z > 0.002) p.pos.z = Math.max(0.0, p.pos.z - 0.45 * dtSec);
          p.mesh.position.copy(p.pos);
        });
      }

      const lBase = new THREE.Vector3(lTcp.x - tcpOff[0], lTcp.y - tcpOff[1], lTcp.z - tcpOff[2]);
      const rBase = new THREE.Vector3(rTcp.x - tcpOff[0], rTcp.y - tcpOff[1], rTcp.z - tcpOff[2]);
      leftRig.rig.position.copy(lBase); leftRig.rig.rotation.set(0, 0, 0);
      rightRig.rig.position.copy(rBase); rightRig.rig.rotation.set(0, 0, 0);
      leftRig.setOpenDeg(lOpen); rightRig.setOpenDeg(rOpen);

      // Update Collector Avatar 2-bone IK wrists right behind the Velcro finger straps
      avatar.group.visible = showAvatar;
      if (showAvatar) {
        avatar.updatePose(
          new THREE.Vector3(lTcp.x - 0.015, lTcp.y - 0.045, lTcp.z + 0.085),
          new THREE.Vector3(rTcp.x + 0.015, rTcp.y - 0.045, rTcp.z + 0.085)
        );
      }

      leftRig.frustumGroup.visible = rightRig.frustumGroup.visible = showFrustums;
      rightRig.occluder.visible = faultOcclude;
      const tipShiftMm = rightRig.setPodError(faultTxMm, faultTiltDeg, Math.abs(faultTxMm) > 0.05 || Math.abs(faultTiltDeg) > 0.05);

      // Update selection ring
      const sp = props.find((x) => x.id === selectedPropId);
      selRing.visible = !!sp;
      if (sp) selRing.position.set(sp.pos.x, sp.pos.y, 0.004);

      // Live telemetry
      const invDt = Math.max(dtSec, 0.016);
      const vL = lTcp.clone().sub(prevL).divideScalar(invDt);
      const vR = rTcp.clone().sub(prevR).divideScalar(invDt);
      const jL = Math.min(85, vL.clone().sub(prevVL).length() * 2.2);
      const jR = Math.min(85, vR.clone().sub(prevVR).length() * 2.2);
      prevL.copy(lTcp); prevR.copy(rTcp); prevVL.copy(vL); prevVR.copy(vR);
      frameTick += 1;
      if (frameTick % 2 === 0) {
        scopeHistory.push({ lOpen, rOpen, jL, jR });
        if (scopeHistory.length > 120) scopeHistory.shift();
      }
      if (callbacks.onTelemetry) {
        callbacks.onTelemetry({
          tMs: Math.round(performance.now() % 100000),
          handDistMm: lTcp.distanceTo(rTcp) * 1000.0,
          tipShiftMm, faultOcclude, faultSyncDrift, faultEncFreeze,
          scopeHistory, tasks: computeTasks(),
        });
      }
    }

    function renderLiveAllViews() {
      if (!mainCanvas || !cam8Canvas) return;
      biScene.updateMatrixWorld(true);

      // Aim Ego head camera, Exo tripod head & Exo camera in Three.js world space (Y-up)
      const egoWorldTgt = mjWorld.localToWorld(avatar.egoTargetMj.clone());
      avatar.egoCam.up.set(0, 1, 0);
      avatar.egoCam.lookAt(egoWorldTgt);

      const exoWorldTgt = mjWorld.localToWorld(exo.targetMj.clone());
      exo.headPivot.up.set(0, 1, 0);
      exo.headPivot.lookAt(exoWorldTgt);
      exo.exoCam.up.set(0, 1, 0);
      exo.exoCam.lookAt(exoWorldTgt);

      biScene.updateMatrixWorld(true);

      // 1. Main 3D Interactive Stage
      const mw = mainCanvas.width, mh = mainCanvas.height;
      glRenderer.setSize(mw, mh, false);
      glRenderer.setViewport(0, 0, mw, mh);
      const stageCam = activePreset === "ego" ? avatar.egoCam : mainCam;
      stageCam.aspect = mw / mh; stageCam.updateProjectionMatrix();
      glRenderer.render(biScene, stageCam);
      mainCtx.clearRect(0, 0, mw, mh);
      mainCtx.drawImage(glRenderer.domElement, 0, 0, mw, mh);

      // 2. Live 8-View Grid (Top: Ego Head + Exo Tripod + L-RGB + R-RGB | Bottom: 4× SLAM Grayscale)
      const cw = 186, ch = 128, gap = 5, hdr = 20;
      const outW = cw * 4 + gap * 5, outH = (ch + hdr) * 2 + gap * 3;
      if (cam8Canvas.width !== outW || cam8Canvas.height !== outH) {
        cam8Canvas.width = outW; cam8Canvas.height = outH;
      }
      cam8Ctx.fillStyle = "#0f172a"; cam8Ctx.fillRect(0, 0, outW, outH);

      const prevF = leftRig.frustumGroup.visible, prevRing = selRing.visible;
      leftRig.frustumGroup.visible = rightRig.frustumGroup.visible = selRing.visible = false;
      glRenderer.setSize(cw, ch, false); glRenderer.setViewport(0, 0, cw, ch);

      const tNow = Math.round(performance.now() % 100000);
      const gridCams = [
        [0, 0, avatar.egoCam,         "Ego 头戴视角",  false, "#06b6d4", 0],
        [0, 1, exo.exoCam,            "Exo 外置视角",  false, "#a855f7", 0],
        [0, 2, leftRig.cameras.rgb,   "左爪 RGB",      false, "#3b82f6", 0],
        [0, 3, rightRig.cameras.rgb,  "右爪 RGB",      false, "#f59e0b", faultSyncDrift ? -68 : 0],
        [1, 0, leftRig.cameras.slamL, "左爪 SLAM-L",   true,  "#22c55e", -1],
        [1, 1, leftRig.cameras.slamR, "左爪 SLAM-R",   true,  "#f59e0b", 1],
        [1, 2, rightRig.cameras.slamL,"右爪 SLAM-L",   true,  "#22c55e", faultSyncDrift ? -67 : 1],
        [1, 3, rightRig.cameras.slamR,"右爪 SLAM-R",   true,  "#f59e0b", faultSyncDrift ? -66 : -1],
      ];
      gridCams.forEach(([r, c, cam, title, isSlam, dotHex, tOff]) => {
        cam.aspect = cw / ch; cam.updateProjectionMatrix();
        glRenderer.render(biScene, cam);
        const dx = gap + c * (cw + gap), dy = gap + r * (ch + hdr + gap);
        cam8Ctx.fillStyle = Math.abs(tOff) > 15 ? "#7f1d1d" : "#1e293b";
        cam8Ctx.fillRect(dx, dy, cw, hdr);
        cam8Ctx.fillStyle = dotHex; cam8Ctx.fillRect(dx + 4, dy + 5, 7, 10);
        cam8Ctx.fillStyle = "#f1f5f9"; cam8Ctx.font = "bold 10.5px sans-serif";
        cam8Ctx.fillText(`${title} ${tNow + tOff}ms`, dx + 14, dy + 14);
        cam8Ctx.save();
        cam8Ctx.filter = isSlam ? "grayscale(1) contrast(1.25) brightness(1.06)" : "none";
        cam8Ctx.drawImage(glRenderer.domElement, dx, dy + hdr, cw, ch);
        cam8Ctx.restore();
        if (isSlam) {
          cam8Ctx.strokeStyle = dotHex; cam8Ctx.lineWidth = 1;
          const cx = dx + cw * 0.5, cy = dy + hdr + ch * 0.5;
          cam8Ctx.beginPath(); cam8Ctx.moveTo(cx - 7, cy); cam8Ctx.lineTo(cx + 7, cy); cam8Ctx.moveTo(cx, cy - 7); cam8Ctx.lineTo(cx, cy + 7); cam8Ctx.stroke();
        }
        if (!isSlam && r === 0 && c === 3 && faultOcclude) {
          cam8Ctx.fillStyle = "rgba(220,38,38,0.88)"; cam8Ctx.fillRect(dx + 6, dy + hdr + ch - 24, 104, 18);
          cam8Ctx.fillStyle = "#fff"; cam8Ctx.font = "bold 10.5px sans-serif"; cam8Ctx.fillText("⚠ 视野遮挡", dx + 12, dy + hdr + ch - 11);
        }
      });

      leftRig.frustumGroup.visible = rightRig.frustumGroup.visible = prevF;
      selRing.visible = prevRing;
    }

    // Raycast prop click & drag on table plane (Z=0 in MuJoCo => Y=0 in Three.js)
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const tablePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hitPt = new THREE.Vector3();
    let draggingOrbit = false, draggingProp = null, lx = 0, ly = 0;

    function updatePointer(e) {
      const rect = mainCanvas.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    }

    if (mainCanvas) {
      mainCanvas.addEventListener("pointerdown", (e) => {
        lx = e.clientX; ly = e.clientY;
        if (tool === "move_prop") {
          updatePointer(e);
          raycaster.setFromCamera(pointer, mainCam);
          const hits = raycaster.intersectObjects(props.map((p) => p.mesh), true);
          if (hits.length > 0) {
            let obj = hits[0].object;
            while (obj && !obj.userData.propId) obj = obj.parent;
            if (obj) {
              selectedPropId = obj.userData.propId;
              draggingProp = props.find((p) => p.id === selectedPropId) || null;
              syncPropsList();
              return;
            }
          }
        }
        draggingOrbit = true;
      });
      window.addEventListener("pointermove", (e) => {
        if (draggingProp) {
          updatePointer(e);
          raycaster.setFromCamera(pointer, mainCam);
          if (raycaster.ray.intersectPlane(tablePlane, hitPt)) {
            // Convert Three.js (x, 0, z) back to MuJoCo (x, -z, 0)
            draggingProp.pos.x = Math.max(-0.36, Math.min(0.36, hitPt.x));
            draggingProp.pos.y = Math.max(-0.18, Math.min(0.24, -hitPt.z));
            draggingProp.mesh.position.copy(draggingProp.pos);
            syncPropsList();
          }
          return;
        }
        if (draggingOrbit) {
          activePreset = null;
          biTgtTheta -= (e.clientX - lx) * 0.008;
          biTgtPhi = Math.max(0.14, Math.min(1.50, biTgtPhi - (e.clientY - ly) * 0.008));
          lx = e.clientX; ly = e.clientY;
        }
      });
      window.addEventListener("pointerup", () => { draggingOrbit = false; draggingProp = null; });
      mainCanvas.addEventListener("wheel", (e) => {
        e.preventDefault();
        activePreset = null;
        biTgtRadius = Math.max(0.35, Math.min(1.95, biTgtRadius + e.deltaY * 0.0006));
      }, { passive: false });
    }

    // -------- Scene 2: Asset Library Inspector --------
    const assetScene = new THREE.Scene();
    assetScene.background = new THREE.Color(bgHex());
    addLights(assetScene);
    const assetGrid = new THREE.GridHelper(0.7, 14, 0x64748b, 0x475569);
    assetGrid.material.transparent = true; assetGrid.material.opacity = 0.42; assetGrid.position.y = -0.095;
    assetScene.add(assetGrid);
    const assetCam = new THREE.PerspectiveCamera(40, 16 / 10, 0.01, 5.0);
    const assetTarget = new THREE.Vector3(0, 0.01, -0.02);
    let asTheta = -2.35, asPhi = 1.15, asRadius = 0.34, asTgtTheta = asTheta, asTgtPhi = asPhi, asTgtRadius = asRadius;
    const assetRoot = new THREE.Group(); assetScene.add(assetRoot);
    const inspectGripper = buildGripperRig(THREE, a3d, sharedGeos, null, false); assetRoot.add(inspectGripper.rig);
    let currentAssetObj = null, assetWire = false, assetBbox = false, bboxHelper = null;
    const assetCanvas = document.getElementById("asset3dCanvas");
    const assetCtx = assetCanvas ? assetCanvas.getContext("2d") : null;

    if (assetCanvas) {
      let drag = false, ax = 0, ay = 0;
      assetCanvas.addEventListener("pointerdown", (e) => { drag = true; ax = e.clientX; ay = e.clientY; });
      window.addEventListener("pointermove", (e) => { if (!drag) return; asTgtTheta -= (e.clientX - ax) * 0.009; asTgtPhi = Math.max(0.16, Math.min(2.2, asTgtPhi - (e.clientY - ay) * 0.009)); ax = e.clientX; ay = e.clientY; });
      window.addEventListener("pointerup", () => { drag = false; });
      assetCanvas.addEventListener("wheel", (e) => { e.preventDefault(); asTgtRadius = Math.max(0.12, Math.min(0.75, asTgtRadius + e.deltaY * 0.0004)); }, { passive: false });
    }

    function selectAsset(id) {
      if (currentAssetObj) { assetRoot.remove(currentAssetObj); currentAssetObj = null; }
      if (bboxHelper) { assetScene.remove(bboxHelper); bboxHelper = null; }
      if (id === "umi_f3_full") {
        inspectGripper.rig.visible = true;
        Object.values(inspectGripper.meshes).forEach((m) => { m.visible = true; m.material.wireframe = assetWire; });
        inspectGripper.setOpenDeg(28); inspectGripper.setExplode(0);
        assetTarget.set(0, 0.01, -0.03); asTgtRadius = 0.34;
      } else if (a3d.parts[id]) {
        inspectGripper.rig.visible = true;
        Object.entries(inspectGripper.meshes).forEach(([k, m]) => { m.visible = k === id; m.material.wireframe = assetWire; });
        inspectGripper.setOpenDeg(0); inspectGripper.setExplode(0);
        assetTarget.set(0, 0.01, -0.02); asTgtRadius = 0.24;
      } else {
        inspectGripper.rig.visible = false;
        const m = makeSceneObject(id);
        if (m) {
          m.rotation.x = -Math.PI / 2;
          m.traverse((ch) => { if (ch.isMesh && ch.material) ch.material.wireframe = assetWire; });
          assetRoot.add(m); currentAssetObj = m;
          const box = new THREE.Box3().setFromObject(m);
          const center = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
          m.position.y -= box.min.y + 0.095;
          assetTarget.set(center.x, -0.095 + size.y * 0.5, center.z);
          asTgtRadius = Math.max(0.22, size.length() * 1.9);
        }
      }
      if (assetBbox) { bboxHelper = new THREE.BoxHelper(currentAssetObj || inspectGripper.rig, 0x38bdf8); assetScene.add(bboxHelper); }
    }

    // Keyboard controls for manual mode
    const keysDown = new Set();
    window.addEventListener("keydown", (e) => {
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "q", "e", " "].includes(k) && document.getElementById("view-live").classList.contains("active") && mode === "manual") {
        if (k === " ") {
          e.preventDefault();
          const h = manualState[controlHand]; h.open = h.open > 32 ? 12 : 50;
          if (callbacks.onManualSync) callbacks.onManualSync(controlHand, h);
        } else { keysDown.add(k); }
      }
    });
    window.addEventListener("keyup", (e) => keysDown.delete(e.key.toLowerCase()));

    loadScene(curSceneId);
    selectAsset("umi_f3_full");

    function tick(now) {
      requestAnimationFrame(tick);
      const dtSec = Math.min(0.05, (now - lastTickMs) / 1000.0);
      lastTickMs = now;
      if (document.getElementById("view-live").classList.contains("active")) {
        if (mode === "manual" && keysDown.size) {
          const h = manualState[controlHand]; const spd = 0.28 * dtSec;
          if (keysDown.has("a")) h.x = Math.max(-0.36, h.x - spd);
          if (keysDown.has("d")) h.x = Math.min(0.36, h.x + spd);
          if (keysDown.has("w")) h.y = Math.min(0.24, h.y + spd);
          if (keysDown.has("s")) h.y = Math.max(-0.20, h.y - spd);
          if (keysDown.has("q")) h.z = Math.max(0.025, h.z - spd);
          if (keysDown.has("e")) h.z = Math.min(0.28, h.z + spd);
          if (callbacks.onManualSync) callbacks.onManualSync(controlHand, h);
        }
        biTheta += (biTgtTheta - biTheta) * 0.16; biPhi += (biTgtPhi - biPhi) * 0.16; biRadius += (biTgtRadius - biRadius) * 0.16;
        mainCam.position.set(biTarget.x + biRadius * Math.sin(biPhi) * Math.sin(biTheta), biTarget.y + biRadius * Math.cos(biPhi), biTarget.z + biRadius * Math.sin(biPhi) * Math.cos(biTheta));
        mainCam.lookAt(biTarget);
        updateSceneAndAvatar(dtSec);
        renderLiveAllViews();
      } else if (document.getElementById("view-assets").classList.contains("active") && assetCanvas && assetCtx) {
        asTheta += (asTgtTheta - asTheta) * 0.16; asPhi += (asTgtPhi - asPhi) * 0.16; asRadius += (asTgtRadius - asRadius) * 0.16;
        assetCam.position.set(assetTarget.x + asRadius * Math.sin(asPhi) * Math.sin(asTheta), assetTarget.y + asRadius * Math.cos(asPhi), assetTarget.z + asRadius * Math.sin(asPhi) * Math.cos(asTheta));
        assetCam.lookAt(assetTarget);
        glRenderer.setSize(assetCanvas.width, assetCanvas.height, false);
        glRenderer.setViewport(0, 0, assetCanvas.width, assetCanvas.height);
        assetCam.aspect = assetCanvas.width / assetCanvas.height; assetCam.updateProjectionMatrix();
        glRenderer.render(assetScene, assetCam);
        assetCtx.clearRect(0, 0, assetCanvas.width, assetCanvas.height);
        assetCtx.drawImage(glRenderer.domElement, 0, 0, assetCanvas.width, assetCanvas.height);
      }
    }
    requestAnimationFrame(tick);

    return {
      setTheme(t) { isDark = t === "dark"; const c = new THREE.Color(bgHex()); biScene.background = assetScene.background = c; },
      setScene: loadScene,
      resetScene() { loadScene(curSceneId); },
      setMode(m) { mode = m; },
      setTool(t) { tool = t; if (mainCanvas) mainCanvas.style.cursor = t === "move_prop" ? "move" : "grab"; },
      setControlHand(h) { controlHand = h; },
      getManualHand(h) { return manualState[h]; },
      setManualHand(h, patch) { Object.assign(manualState[h], patch); },
      setPlaying(p) { playing = p; },
      setSpeed(s) { speed = s; },
      setSimTime(t) { simTime = t; },
      setShowFrustums(f) { showFrustums = f; },
      setAvatarVisible(f) { showAvatar = f; },
      setPreset(name) {
        activePreset = name;
        if (name === "exo") { biTgtTheta = 1.06; biTgtPhi = 1.02; biTgtRadius = 1.24; biTarget.set(-0.02, 0.12, 0.04); }
        else if (name === "ego") { /* renders directly from avatar.egoCam */ }
        else if (name === "side") { biTgtTheta = 1.50; biTgtPhi = 1.12; biTgtRadius = 1.18; biTarget.set(0, 0.12, 0.04); }
        else if (name === "top") { biTgtTheta = 0.0; biTgtPhi = 0.22; biTgtRadius = 1.18; biTarget.set(0, 0.04, 0.04); }
      },
      setFaults({ txMm, tiltDeg, occlude, syncDrift, encFreeze }) {
        if (txMm != null) faultTxMm = Number(txMm);
        if (tiltDeg != null) faultTiltDeg = Number(tiltDeg);
        if (occlude != null) faultOcclude = !!occlude;
        if (syncDrift != null) faultSyncDrift = !!syncDrift;
        if (encFreeze != null) { if (encFreeze && !faultEncFreeze) frozenRightDeg = manualState.R.open; faultEncFreeze = !!encFreeze; }
      },
      addProp(assetId) {
        const jx = (Math.random() - 0.5) * 0.24, jy = -0.03 + Math.random() * 0.16;
        const p = addPropInstance({ assetId, pos: [jx, jy, 0.0], rotDeg: 0, scale: 1.0, static: false });
        if (p) { selectedPropId = p.id; syncPropsList(); }
      },
      selectProp(id) { selectedPropId = id; syncPropsList(); },
      updateSelectedProp({ x, y, rotDeg, scale }) {
        const p = props.find((item) => item.id === selectedPropId); if (!p) return;
        if (x != null) p.pos.x = Number(x);
        if (y != null) p.pos.y = Number(y);
        if (rotDeg != null) p.rotDeg = Number(rotDeg);
        if (scale != null) p.scale = Number(scale);
        p.mesh.position.copy(p.pos);
        p.mesh.rotation.z = (p.rotDeg * Math.PI) / 180.0;
        p.mesh.scale.setScalar(p.scale);
        syncPropsList();
      },
      deleteSelectedProp() {
        if (!selectedPropId) return;
        const idx = props.findIndex((x) => x.id === selectedPropId);
        if (idx >= 0) {
          propGroup.remove(props[idx].mesh);
          props.splice(idx, 1);
          selectedPropId = null;
          syncPropsList();
        }
      },
      selectAsset,
      setAssetOpenDeg(v) { inspectGripper.setOpenDeg(Number(v)); },
      setAssetExplode(v) { inspectGripper.setExplode(Number(v)); },
      setAssetRobotMode(f) { inspectGripper.setRobotMode(!!f); },
      setAssetWireframe(f) {
        assetWire = !!f;
        Object.values(inspectGripper.meshes).forEach((m) => { if (m.material) m.material.wireframe = assetWire; });
        if (currentAssetObj) currentAssetObj.traverse((ch) => { if (ch.isMesh && ch.material) ch.material.wireframe = assetWire; });
      },
      setAssetBbox(f) {
        assetBbox = !!f;
        if (bboxHelper) { assetScene.remove(bboxHelper); bboxHelper = null; }
        if (assetBbox) { bboxHelper = new THREE.BoxHelper(currentAssetObj || inspectGripper.rig, 0x38bdf8); assetScene.add(bboxHelper); }
      },
    };
  }

  window.createUnifiedStudio = createUnifiedStudio;
})();
