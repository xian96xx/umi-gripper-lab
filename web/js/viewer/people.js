/* The person collecting data (two-bone IK arms, head camera) and the external camera on its tripod. */
(function () {
  "use strict";
  const THREE = window.THREE, EDL = (window.EDL = window.EDL || {});

  function buildCollectorAvatar() {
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
      // Head subtly tracks midpoint of both hands; egoCam is aimed in world space by the scene
      const mid = lWristMj.clone().add(rWristMj).multiplyScalar(0.5);
      const yaw = Math.atan2(mid.x, Math.max(0.25, mid.y + 0.35)) * 0.45;
      headGroup.rotation.z = -yaw;
      egoTargetMj.set(mid.x * 0.85, Math.max(0.02, mid.y + 0.08), Math.max(0.02, mid.z - 0.14));
    }

    group.traverse((m) => { if (m.isMesh) m.castShadow = m.receiveShadow = true; });
    return { group, egoCam, egoTargetMj, updatePose };
  }

  function buildExoTripod() {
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

  EDL.buildCollectorAvatar = buildCollectorAvatar;
  EDL.buildExoTripod = buildExoTripod;
})();
