/* Unified Single-WebGL-Context 3D Engine:
 * 1) Live Bimanual Dual-Gripper Studio (interactive manual grab/place + 6 LIVE onboard cameras)
 * 2) Interactive 3D Asset & Part Inspector (all hardware parts + scene objects)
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
    part_sensor_pod:    [0, 0.052, 0.014],
    part_camera_optics: [0, 0.052, -0.026],
    part_hinge_hub:     [0, -0.026, 0.024],
    part_jaw_left:      [-0.032, 0.006, -0.016],
    part_jaw_right:     [0.032, 0.006, -0.016],
    part_pad_left:      [0.012, 0.024, -0.030],
    part_pad_right:     [-0.012, 0.024, -0.030],
    part_strap_left:    [-0.024, -0.042, -0.010],
    part_strap_right:   [0.024, -0.042, -0.010],
  };

  function makeGeo(THREE, verts, faces) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    g.setIndex(faces);
    g.computeVertexNormals();
    return g;
  }

  function buildProceduralObject(THREE, id) {
    if (id === "cup_obj") {
      const grp = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.032, 0.030, 0.080, 28, 1, true),
        new THREE.MeshStandardMaterial({ color: 0xe05747, roughness: 0.42, side: THREE.DoubleSide })
      );
      body.position.z = 0.040;
      body.rotation.x = Math.PI / 2;
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(0.030, 0.030, 0.005, 28),
        new THREE.MeshStandardMaterial({ color: 0xd14b3c, roughness: 0.5 })
      );
      base.position.z = 0.0025;
      base.rotation.x = Math.PI / 2;
      const rim = new THREE.Mesh(
        new THREE.TorusGeometry(0.032, 0.0022, 10, 28),
        new THREE.MeshStandardMaterial({ color: 0xf7efe0, roughness: 0.35 })
      );
      rim.position.z = 0.080;
      grp.add(body, base, rim);
      return grp;
    }
    if (id === "peg_obj") {
      const grp = new THREE.Group();
      const peg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.010, 0.010, 0.078, 22),
        new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.32 })
      );
      peg.rotation.x = Math.PI / 2;
      peg.position.z = 0.039;
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0103, 0.0103, 0.005, 22),
        new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.3 })
      );
      cap.rotation.x = Math.PI / 2;
      cap.position.z = 0.076;
      grp.add(peg, cap);
      return grp;
    }
    if (id === "socket_block") {
      const grp = new THREE.Group();
      const blk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.042, 0.042, 0.044, 28),
        new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55 })
      );
      blk.rotation.x = Math.PI / 2;
      blk.position.z = 0.022;
      const hole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.013, 0.013, 0.045, 24),
        new THREE.MeshBasicMaterial({ color: 0x0b1120 })
      );
      hole.rotation.x = Math.PI / 2;
      hole.position.z = 0.022;
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.0155, 0.0022, 10, 28),
        new THREE.MeshBasicMaterial({ color: 0x22d3ee })
      );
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
    const selectable = [];
    Object.entries(a3d.parts).forEach(([name, p]) => {
      const mc = MAT_DEF[name] || { color: 0xe2e8f0, metalness: 0.1, roughness: 0.4 };
      const mat = new THREE.MeshStandardMaterial({ color: mc.color, metalness: mc.metalness, roughness: mc.roughness });
      const mesh = new THREE.Mesh(sharedGeos[name], mat);
      mesh.userData = { partName: name, info: p };
      if (p.frame === "left_hinge") lArm.add(mesh);
      else if (p.frame === "right_hinge") rArm.add(mesh);
      else if (name === "part_hinge_hub") rig.add(mesh);
      else podGroup.add(mesh);
      meshes[name] = mesh;
      selectable.push(mesh);
    });

    // Optical glass + cobalt accent + tactile dimples
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x091426, metalness: 0.85, roughness: 0.08 });
    const pupilMat = new THREE.MeshStandardMaterial({ color: 0x1e40af, metalness: 0.7, roughness: 0.12 });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, metalness: 0.15, roughness: 0.35 });
    const glintMat = new THREE.MeshBasicMaterial({ color: 0xbfe6ff });
    function addLens(x, y, z, r, rx, ry) {
      const d = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.0035, 22), glassMat);
      d.position.set(x, y, z); d.rotation.set(Math.PI / 2 + rx, 0, ry);
      opticsGroup.add(d);
      const pup = new THREE.Mesh(new THREE.SphereGeometry(r * 0.62, 14, 12), pupilMat);
      pup.position.set(x, y, z - 0.0012);
      opticsGroup.add(pup);
    }
    addLens(0, 0.056, -0.0195, 0.0076, 0, 0);
    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.0015, 8, 8), glintMat);
    glint.position.set(0.0018, 0.058, -0.0242);
    opticsGroup.add(glint);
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

    const dimpleGeo = new THREE.SphereGeometry(0.00135, 6, 6);
    const dimpleMat = new THREE.MeshStandardMaterial({ color: 0x0f2d6e, roughness: 0.8 });
    (a3d.dimples_left || []).forEach(([dx, dy, dz]) => {
      const m = new THREE.Mesh(dimpleGeo, dimpleMat); m.position.set(dx, dy, dz); padLGroup.add(m);
    });
    (a3d.dimples_right || []).forEach(([dx, dy, dz]) => {
      const m = new THREE.Mesh(dimpleGeo, dimpleMat); m.position.set(dx, dy, dz); padRGroup.add(m);
    });

    // Optional Robot Flange (hidden in handheld mode)
    const flangeGroup = new THREE.Group();
    const slateMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.55, roughness: 0.35 });
    const tiMat = new THREE.MeshStandardMaterial({ color: 0xb0bccb, metalness: 0.72, roughness: 0.25 });
    const pearlMat = new THREE.MeshStandardMaterial({ color: 0xecf1f8, metalness: 0.12, roughness: 0.30 });
    function addCylZ(len, r, z, mat) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 22), mat);
      c.rotation.x = Math.PI / 2; c.position.set(0, hy, z);
      flangeGroup.add(c);
    }
    addCylZ(0.022, 0.028, 0.046, slateMat);
    addCylZ(0.016, 0.022, 0.064, tiMat);
    addCylZ(0.116, 0.019, 0.128, pearlMat);
    addCylZ(0.014, 0.0205, 0.088, accentMat);
    flangeGroup.visible = false;
    rig.add(flangeGroup);

    // Optional palm/sleeve occluder attached inside podGroup (visible when occlusion fault enabled)
    const occluder = new THREE.Mesh(
      new THREE.BoxGeometry(0.072, 0.056, 0.008),
      new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92 })
    );
    occluder.position.set(0.008, 0.042, -0.052);
    occluder.rotation.set(0.28, -0.10, 0.18);
    occluder.visible = false;
    podGroup.add(occluder);

    // Hand badge dot
    if (tagHex != null) {
      const tag = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 12, 12), new THREE.MeshBasicMaterial({ color: tagHex }));
      tag.position.set(0, 0.078, 0.004);
      rig.add(tag);
    }

    // Lever arm & error dots
    const greenDot = new THREE.Mesh(new THREE.SphereGeometry(0.0052, 12, 12), new THREE.MeshBasicMaterial({ color: 0x22c55e }));
    greenDot.position.set(tx, ty, tz);
    const redDot = new THREE.Mesh(new THREE.SphereGeometry(0.0056, 12, 12), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
    redDot.position.set(tx, ty, tz);
    const leverGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(sx, sy, sz), new THREE.Vector3(tx, ty, tz)]);
    const leverLine = new THREE.Line(leverGeo, new THREE.LineBasicMaterial({ color: 0xfacc15 }));
    const errGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(tx, ty, tz), new THREE.Vector3(tx, ty, tz)]);
    const errLine = new THREE.Line(errGeo, new THREE.LineBasicMaterial({ color: 0xef4444 }));
    greenDot.visible = redDot.visible = leverLine.visible = errLine.visible = false;
    rig.add(greenDot, redDot, leverLine, errLine);

    // Real onboard 3-camera rigs mounted inside podGroup (move with misalignment!)
    const cameras = {};
    const frustumGroup = new THREE.Group();
    if (withOnboardCams) {
      const g = a3d.geom;
      function makeCam(pos, look, fovy, hex, fw, fh, depth) {
        const c = new THREE.PerspectiveCamera(fovy, 4 / 3, 0.015, 2.5);
        c.position.set(pos[0], pos[1], pos[2]);
        c.up.set(0, 1, 0);
        c.lookAt(look[0], look[1], look[2]);
        podGroup.add(c);
        // Wireframe frustum in podGroup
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
        frustumGroup.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: hex, transparent: true, opacity: 0.65 })));
        return c;
      }
      cameras.rgb = makeCam(g.cam_local, g.cam_lookat_local, g.cam_fovy_deg, tagHex || 0x3b82f6, 0.064, 0.044, 0.14);
      cameras.slamL = makeCam(g.slam_left_cam_local, g.slam_left_lookat_local, g.slam_fovy_deg, 0x22c55e, 0.048, 0.034, 0.12);
      cameras.slamR = makeCam(g.slam_right_cam_local, g.slam_right_lookat_local, g.slam_fovy_deg, 0xf59e0b, 0.048, 0.034, 0.12);
      rig.add(frustumGroup);
    }

    function setOpenDeg(deg) {
      const hr = (deg * Math.PI) / 360.0;
      lArm.rotation.y = hr;
      rArm.rotation.y = -hr;
    }

    function setExplode(pct) {
      const e = pct / 100.0;
      Object.entries(meshes).forEach(([name, m]) => {
        const d = EXPLODE_DIR[name] || [0, 0, 0];
        m.position.set(d[0] * e, d[1] * e, d[2] * e);
      });
      const pd = EXPLODE_DIR.part_sensor_pod;
      podDecorGroup.position.set(pd[0] * e, pd[1] * e, pd[2] * e);
      const od = EXPLODE_DIR.part_camera_optics;
      opticsGroup.position.set(od[0] * e, od[1] * e, od[2] * e);
      const pl = EXPLODE_DIR.part_pad_left;
      padLGroup.position.set(pl[0] * e, pl[1] * e, pl[2] * e);
      const pr = EXPLODE_DIR.part_pad_right;
      padRGroup.position.set(pr[0] * e, pr[1] * e, pr[2] * e);
      stripL.visible = e < 0.08;
      stripR.visible = e < 0.08;
    }

    function setPodError(txMm, tiltDeg, showGuides) {
      const txM = txMm / 1000.0;
      const tiltRad = (tiltDeg * Math.PI) / 180.0;
      podGroup.position.set(txM, 0, 0);
      podGroup.rotation.set(0, tiltRad, 0);
      const v = new THREE.Vector3(tx - sx, ty - sy, tz - sz).applyAxisAngle(new THREE.Vector3(0, 1, 0), tiltRad);
      const wrong = new THREE.Vector3(sx + txM + v.x, sy + v.y, sz + v.z);
      redDot.position.copy(wrong);
      leverGeo.setFromPoints([new THREE.Vector3(sx + txM, sy, sz), wrong]);
      errGeo.setFromPoints([new THREE.Vector3(tx, ty, tz), wrong]);
      const hasErr = Math.abs(txMm) > 0.05 || Math.abs(tiltDeg) > 0.05;
      greenDot.visible = !!showGuides;
      leverLine.visible = !!showGuides;
      redDot.visible = !!showGuides && hasErr;
      errLine.visible = !!showGuides && hasErr;
      return Math.hypot(wrong.x - tx, wrong.y - ty, wrong.z - tz) * 1000.0;
    }

    return {
      rig, podGroup, lArm, rArm, meshes, selectable, cameras, frustumGroup, occluder, flangeGroup,
      setOpenDeg, setExplode, setPodError,
      setRobotMode(flag) {
        meshes.part_strap_left.visible = !flag;
        meshes.part_strap_right.visible = !flag;
        flangeGroup.visible = !!flag;
      },
      tcpWorldPos(targetVec) {
        return targetVec.set(tx, ty, tz).applyMatrix4(rig.matrixWorld);
      },
    };
  }

  // ==================== Unified Single-Renderer Engine ====================
  function createUnifiedStudio(callbacks) {
    const THREE = window.THREE;
    const a3d = window.UMI_ASSETS_3D;
    const bi = window.UMI_BIMANUAL;
    if (!THREE || !a3d) return null;

    // One shared offscreen WebGLRenderer (never loses WebGL context even across 3 tabs & 7 views!)
    const glRenderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    glRenderer.setSize(760, 460, false);
    glRenderer.setPixelRatio(1);
    glRenderer.autoClear = true;

    const sharedGeos = {};
    Object.entries(a3d.parts).forEach(([name, p]) => {
      sharedGeos[name] = makeGeo(THREE, p.vertices, p.faces);
    });
    const objGeos = {};
    Object.entries(a3d.scene_objects || {}).forEach(([name, s]) => {
      objGeos[name] = makeGeo(THREE, s.vertices, s.faces);
    });

    function makeSceneObject(name) {
      if (objGeos[name]) {
        const s = a3d.scene_objects[name];
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(s.rgb[0], s.rgb[1], s.rgb[2]),
          roughness: 0.42,
          metalness: 0.05,
        });
        return new THREE.Mesh(objGeos[name], mat);
      }
      return buildProceduralObject(THREE, name);
    }

    function addStudioLights(sc) {
      sc.add(new THREE.HemisphereLight(0xf1f5f9, 0x334155, 0.92));
      const k = new THREE.DirectionalLight(0xffffff, 0.95);
      k.position.set(0.55, 0.95, 0.72); sc.add(k);
      const f = new THREE.DirectionalLight(0xc2dcff, 0.45);
      f.position.set(-0.6, 0.5, -0.5); sc.add(f);
    }

    let isDark = document.documentElement.getAttribute("data-theme") === "dark";
    function bgHex() { return isDark ? 0x0f172a : 0x2c3a4f; }

    // -------- Scene 1: Live Bimanual Studio + 6 Onboard Real-Time Cameras --------
    const biScene = new THREE.Scene();
    biScene.background = new THREE.Color(bgHex());
    addStudioLights(biScene);
    const biGrid = new THREE.GridHelper(1.3, 26, 0x64748b, 0x475569);
    biGrid.material.transparent = true; biGrid.material.opacity = 0.42;
    biScene.add(biGrid);

    const mjWorld = new THREE.Group();
    mjWorld.rotation.x = -Math.PI / 2; // MuJoCo Z-up -> Three.js Y-up
    biScene.add(mjWorld);

    const leftRig = buildGripperRig(THREE, a3d, sharedGeos, 0x3b82f6, true);
    const rightRig = buildGripperRig(THREE, a3d, sharedGeos, 0xf59e0b, true);
    mjWorld.add(leftRig.rig, rightRig.rig);

    const objGroup = new THREE.Group();
    mjWorld.add(objGroup);
    let dynObjs = {};     // name -> { mesh, basePos, grabbedBy: null|'L'|'R' }
    let staticObjs = [];  // [{ name, mesh, pos }]

    const mainCanvas = document.getElementById("liveMainCanvas");
    const mainCtx = mainCanvas ? mainCanvas.getContext("2d") : null;
    const cam6Canvas = document.getElementById("live6CamCanvas");
    const cam6Ctx = cam6Canvas ? cam6Canvas.getContext("2d") : null;

    // Main orbit camera for live stage
    const mainCam = new THREE.PerspectiveCamera(44, 16 / 10, 0.01, 5.0);
    const biTarget = new THREE.Vector3(0, 0.12, 0.0);
    let biTheta = 0.0, biPhi = 0.88, biRadius = 0.80;
    let biTgtTheta = biTheta, biTgtPhi = biPhi, biTgtRadius = biRadius;

    // Studio state
    let mode = "replay"; // "replay" | "manual"
    let controlHand = "R";
    let scenarioId = "bimanual_bottle_pack";
    let simTime = 0;
    let playing = true;
    let speed = 1.0;
    let showFrustums = true;
    let faultTxMm = 0, faultTiltDeg = 0;
    let faultOcclude = false, faultSyncDrift = false, faultEncFreeze = false;
    let frozenRightDeg = 42;
    let manualState = {
      L: { x: -0.18, y: 0.01, z: 0.18, open: 46 },
      R: { x: 0.18, y: -0.01, z: 0.18, open: 46 },
    };
    const scopeHistory = []; // live rolling telemetry buffer (last 110 ticks)
    let lastTickMs = performance.now();
    let prevL = new THREE.Vector3(-0.18, 0.01, 0.18), prevR = new THREE.Vector3(0.18, -0.01, 0.18);
    let prevVL = new THREE.Vector3(), prevVR = new THREE.Vector3();
    let lastFrameCounter = 0;

    function loadScenario(id) {
      scenarioId = id;
      while (objGroup.children.length) objGroup.remove(objGroup.children[0]);
      dynObjs = {}; staticObjs = [];
      const sc = (bi && bi.sessions && bi.sessions[id]) || null;
      if (sc) {
        (sc.static_objs || []).forEach((so) => {
          const m = makeSceneObject(so.name);
          if (m) {
            m.position.set(so.pos[0], so.pos[1], so.pos[2]);
            objGroup.add(m);
            staticObjs.push({ name: so.name, mesh: m, pos: so.pos });
          }
        });
        (sc.dynamic_objs || []).forEach((dn) => {
          const m = makeSceneObject(dn);
          if (m) {
            const p0 = (sc.frames && sc.frames[0] && sc.frames[0].objs && sc.frames[0].objs[dn]) ? sc.frames[0].objs[dn].pos : [0.16, 0, 0.001];
            m.position.set(p0[0], p0[1], p0[2]);
            objGroup.add(m);
            dynObjs[dn] = { mesh: m, grabbedBy: null, pos: new THREE.Vector3(p0[0], p0[1], p0[2]) };
          }
        });
        simTime = 0;
        const scr = document.getElementById("biScrub");
        if (scr) { scr.max = sc.duration_s; scr.value = 0; }
        if (callbacks.onScenarioChange) callbacks.onScenarioChange(sc);
      }
      scopeHistory.length = 0;
    }

    function spawnCustomAsset(assetId) {
      const m = makeSceneObject(assetId);
      if (!m) return;
      const spec = a3d.catalog.find((x) => x.id === assetId);
      const isContainer = spec && spec.category === "container";
      const pos = isContainer ? [0.0, 0.0, 0.001] : [0.14, -0.02, 0.001];
      m.position.set(pos[0], pos[1], pos[2]);
      objGroup.add(m);
      if (isContainer) {
        staticObjs.push({ name: assetId, mesh: m, pos });
      } else {
        dynObjs[assetId + "_" + Date.now()] = { mesh: m, grabbedBy: null, pos: new THREE.Vector3(pos[0], pos[1], pos[2]) };
      }
      mode = "manual";
      if (callbacks.onModeChange) callbacks.onModeChange("manual", spec ? spec.name_zh : assetId);
    }

    // Grab / release logic in Manual Mode
    const tmpTcpL = new THREE.Vector3(), tmpTcpR = new THREE.Vector3();
    function updateManualPhysics(dtSec) {
      leftRig.rig.updateMatrixWorld(true);
      rightRig.rig.updateMatrixWorld(true);
      const tcpLocal = new THREE.Vector3(...a3d.geom.tcp_local);
      tmpTcpL.copy(tcpLocal).applyMatrix4(leftRig.rig.matrixWorld);
      tmpTcpR.copy(tcpLocal).applyMatrix4(rightRig.rig.matrixWorld);

      // Convert back to mjWorld coords for simple distance checks
      const invMj = new THREE.Matrix4().copy(mjWorld.matrixWorld).invert();
      const lMj = tmpTcpL.clone().applyMatrix4(invMj);
      const rMj = tmpTcpR.clone().applyMatrix4(invMj);

      const rOpenEff = faultEncFreeze ? frozenRightDeg : manualState.R.open;
      Object.values(dynObjs).forEach((o) => {
        // Check grab start
        if (!o.grabbedBy) {
          if (manualState.L.open < 34 && lMj.distanceTo(o.pos) < 0.085) o.grabbedBy = "L";
          else if (!faultEncFreeze && rOpenEff < 34 && rMj.distanceTo(o.pos) < 0.085) o.grabbedBy = "R";
        } else {
          const handOpen = o.grabbedBy === "L" ? manualState.L.open : rOpenEff;
          if (handOpen > 42) {
            o.grabbedBy = null;
          }
        }
        if (o.grabbedBy === "L") {
          o.pos.set(lMj.x, lMj.y, Math.max(0.001, lMj.z - 0.032));
        } else if (o.grabbedBy === "R") {
          o.pos.set(rMj.x, rMj.y, Math.max(0.001, rMj.z - 0.032));
        } else if (o.pos.z > 0.002) {
          o.pos.z = Math.max(0.001, o.pos.z - 0.45 * dtSec);
        }
        o.mesh.position.copy(o.pos);
        o.mesh.rotation.set(0, 0, 0);
      });
    }

    function applyBimanualState(dtSec) {
      const tcpOff = a3d.geom.tcp_local;
      let lOpen = 46, rOpen = 46;
      let lPos, rPos;
      if (mode === "replay" && bi && bi.sessions && bi.sessions[scenarioId]) {
        const sc = bi.sessions[scenarioId];
        if (playing) simTime = (simTime + dtSec * speed) % sc.duration_s;
        const frames = sc.frames;
        const idx = Math.min(frames.length - 1, Math.max(0, Math.floor((simTime / sc.duration_s) * (frames.length - 1))));
        const fr = frames[idx];
        leftRig.rig.position.set(fr.l_pos[0], fr.l_pos[1], fr.l_pos[2]);
        leftRig.rig.quaternion.set(fr.l_quat[0], fr.l_quat[1], fr.l_quat[2], fr.l_quat[3]);
        rightRig.rig.position.set(fr.r_pos[0], fr.r_pos[1], fr.r_pos[2]);
        rightRig.rig.quaternion.set(fr.r_quat[0], fr.r_quat[1], fr.r_quat[2], fr.r_quat[3]);
        lOpen = fr.l_open_deg;
        rOpen = faultEncFreeze ? frozenRightDeg : fr.r_open_deg;
        leftRig.setOpenDeg(lOpen);
        rightRig.setOpenDeg(rOpen);
        lPos = new THREE.Vector3(...fr.l_pos);
        rPos = new THREE.Vector3(...fr.r_pos);

        Object.entries(fr.objs || {}).forEach(([oname, ost]) => {
          const d = dynObjs[oname];
          if (!d) return;
          d.pos.set(ost.pos[0], ost.pos[1], ost.pos[2]);
          d.mesh.position.copy(d.pos);
          d.mesh.quaternion.set(ost.quat[0], ost.quat[1], ost.quat[2], ost.quat[3]);
        });
        const scr = document.getElementById("biScrub");
        const tlb = document.getElementById("biTimeLbl");
        if (scr && !scr.matches(":active")) scr.value = fr.t.toFixed(2);
        if (tlb) tlb.textContent = `${fr.t.toFixed(2)}s / ${sc.duration_s.toFixed(2)}s`;
      } else {
        // Manual interactive mode
        lPos = new THREE.Vector3(manualState.L.x - tcpOff[0], manualState.L.y - tcpOff[1], manualState.L.z - tcpOff[2]);
        rPos = new THREE.Vector3(manualState.R.x - tcpOff[0], manualState.R.y - tcpOff[1], manualState.R.z - tcpOff[2]);
        leftRig.rig.position.copy(lPos);
        leftRig.rig.rotation.set(0, 0, 0);
        rightRig.rig.position.copy(rPos);
        rightRig.rig.rotation.set(0, 0, 0);
        lOpen = manualState.L.open;
        rOpen = faultEncFreeze ? frozenRightDeg : manualState.R.open;
        leftRig.setOpenDeg(lOpen);
        rightRig.setOpenDeg(rOpen);
        updateManualPhysics(dtSec);
      }

      leftRig.frustumGroup.visible = showFrustums;
      rightRig.frustumGroup.visible = showFrustums;
      rightRig.occluder.visible = faultOcclude;
      const tipShiftMm = rightRig.setPodError(faultTxMm, faultTiltDeg, Math.abs(faultTxMm) > 0.05 || Math.abs(faultTiltDeg) > 0.05);

      // Telemetry computation (real-time jerk & distance)
      const invDt = Math.max(dtSec, 0.016);
      const vL = lPos.clone().sub(prevL).divideScalar(invDt);
      const vR = rPos.clone().sub(prevR).divideScalar(invDt);
      const jL = Math.min(85, vL.clone().sub(prevVL).length() * 2.2);
      const jR = Math.min(85, vR.clone().sub(prevVR).length() * 2.2);
      prevL.copy(lPos); prevR.copy(rPos); prevVL.copy(vL); prevVR.copy(vR);
      const handDistMm = lPos.distanceTo(rPos) * 1000.0;

      lastFrameCounter += 1;
      if (lastFrameCounter % 2 === 0) {
        scopeHistory.push({ lOpen, rOpen, jL, jR });
        if (scopeHistory.length > 120) scopeHistory.shift();
      }
      if (callbacks.onTelemetry) {
        callbacks.onTelemetry({
          tMs: Math.round(performance.now() % 100000),
          handDistMm, tipShiftMm, lOpen, rOpen,
          faultOcclude, faultSyncDrift, faultEncFreeze,
          scopeHistory,
        });
      }
    }

    function renderLiveMainAnd6Cams() {
      if (!mainCanvas || !cam6Canvas) return;
      biScene.updateMatrixWorld(true);

      // 1. Render main 3D interactive stage -> copy to mainCanvas
      const mw = mainCanvas.width, mh = mainCanvas.height;
      glRenderer.setSize(mw, mh, false);
      glRenderer.setScissorTest(false);
      glRenderer.setViewport(0, 0, mw, mh);
      mainCam.aspect = mw / mh;
      mainCam.updateProjectionMatrix();
      glRenderer.render(biScene, mainCam);
      mainCtx.clearRect(0, 0, mw, mh);
      mainCtx.drawImage(glRenderer.domElement, 0, 0, mw, mh);

      // 2. Render 6 REAL onboard cameras (3 Left + 3 Right) from live 3D scene!
      const cw = 216, ch = 152, gap = 6, hdr = 22;
      const outW = cw * 3 + gap * 4;
      const outH = (ch + hdr) * 2 + gap * 3;
      if (cam6Canvas.width !== outW || cam6Canvas.height !== outH) {
        cam6Canvas.width = outW; cam6Canvas.height = outH;
      }
      cam6Ctx.fillStyle = "#0f172a";
      cam6Ctx.fillRect(0, 0, outW, outH);

      // Temporarily hide frustum wireframes & error dots while rendering onboard cameras so lenses stay clean!
      const prevF = leftRig.frustumGroup.visible;
      leftRig.frustumGroup.visible = false;
      rightRig.frustumGroup.visible = false;

      glRenderer.setSize(cw, ch, false);
      glRenderer.setViewport(0, 0, cw, ch);

      const tNow = Math.round(performance.now() % 100000);
      const camsLayout = [
        [0, 0, leftRig.cameras.rgb,   "左爪 · 顶部 RGB", false, "#3b82f6", 0],
        [0, 1, leftRig.cameras.slamL, "左爪 · SLAM-L",   true,  "#22c55e", -1],
        [0, 2, leftRig.cameras.slamR, "左爪 · SLAM-R",   true,  "#f59e0b", 1],
        [1, 0, rightRig.cameras.rgb,  "右爪 · 顶部 RGB", false, "#f59e0b", faultSyncDrift ? -68 : 0],
        [1, 1, rightRig.cameras.slamL,"右爪 · SLAM-L",   true,  "#22c55e", faultSyncDrift ? -67 : 1],
        [1, 2, rightRig.cameras.slamR,"右爪 · SLAM-R",   true,  "#f59e0b", faultSyncDrift ? -66 : -1],
      ];

      camsLayout.forEach(([r, c, cam, title, isSlam, dotHex, tOff]) => {
        cam.aspect = cw / ch;
        cam.updateProjectionMatrix();
        glRenderer.render(biScene, cam);
        const dx = gap + c * (cw + gap);
        const dy = gap + r * (ch + hdr + gap);

        // Header bar
        cam6Ctx.fillStyle = Math.abs(tOff) > 15 ? "#7f1d1d" : "#1e293b";
        cam6Ctx.fillRect(dx, dy, cw, hdr);
        cam6Ctx.fillStyle = dotHex;
        cam6Ctx.fillRect(dx + 5, dy + 6, 8, 10);
        cam6Ctx.fillStyle = "#f1f5f9";
        cam6Ctx.font = "bold 11px sans-serif";
        cam6Ctx.fillText(`${title}  ${tNow + tOff}ms`, dx + 17, dy + 15);

        // Draw live WebGL view (grayscale high-contrast for SLAM eyes!)
        cam6Ctx.save();
        cam6Ctx.filter = isSlam ? "grayscale(1) contrast(1.25) brightness(1.06)" : "none";
        cam6Ctx.drawImage(glRenderer.domElement, dx, dy + hdr, cw, ch);
        cam6Ctx.restore();

        // Subtle live SLAM crosshair reticle
        if (isSlam) {
          cam6Ctx.strokeStyle = dotHex;
          cam6Ctx.lineWidth = 1;
          const cx = dx + cw * 0.5, cy = dy + hdr + ch * 0.5;
          cam6Ctx.beginPath();
          cam6Ctx.moveTo(cx - 8, cy); cam6Ctx.lineTo(cx + 8, cy);
          cam6Ctx.moveTo(cx, cy - 8); cam6Ctx.lineTo(cx, cy + 8);
          cam6Ctx.stroke();
        }
        // Alert tint if RGB occluded
        if (!isSlam && r === 1 && faultOcclude) {
          cam6Ctx.fillStyle = "rgba(220,38,38,0.85)";
          cam6Ctx.fillRect(dx + 8, dy + hdr + ch - 26, 118, 20);
          cam6Ctx.fillStyle = "#fff";
          cam6Ctx.font = "bold 11px sans-serif";
          cam6Ctx.fillText("⚠ 视野遮挡告警", dx + 14, dy + hdr + ch - 12);
        }
      });

      leftRig.frustumGroup.visible = prevF;
      rightRig.frustumGroup.visible = prevF;
    }

    // -------- Scene 2: Interactive 3D Asset Library Inspector --------
    const assetScene = new THREE.Scene();
    assetScene.background = new THREE.Color(bgHex());
    addStudioLights(assetScene);
    const assetGrid = new THREE.GridHelper(0.7, 14, 0x64748b, 0x475569);
    assetGrid.material.transparent = true; assetGrid.material.opacity = 0.42;
    assetGrid.position.y = -0.095;
    assetScene.add(assetGrid);

    const assetCam = new THREE.PerspectiveCamera(40, 16 / 10, 0.01, 5.0);
    const assetTarget = new THREE.Vector3(0, 0.01, -0.02);
    let asTheta = -2.35, asPhi = 1.15, asRadius = 0.34;
    let asTgtTheta = asTheta, asTgtPhi = asPhi, asTgtRadius = asRadius;

    const assetRoot = new THREE.Group();
    assetScene.add(assetRoot);
    const inspectGripper = buildGripperRig(THREE, a3d, sharedGeos, null, false);
    assetRoot.add(inspectGripper.rig);
    let currentAssetObj = null;
    let currentAssetId = "umi_f3_full";
    let assetWireframe = false;
    let assetShowBbox = false;
    let bboxHelper = null;

    const assetCanvas = document.getElementById("asset3dCanvas");
    const assetCtx = assetCanvas ? assetCanvas.getContext("2d") : null;

    function selectAsset(id) {
      currentAssetId = id;
      if (currentAssetObj) { assetRoot.remove(currentAssetObj); currentAssetObj = null; }
      if (bboxHelper) { assetScene.remove(bboxHelper); bboxHelper = null; }

      if (id === "umi_f3_full") {
        inspectGripper.rig.visible = true;
        Object.values(inspectGripper.meshes).forEach((m) => { m.visible = true; m.material.wireframe = assetWireframe; });
        inspectGripper.flangeGroup.visible = false;
        inspectGripper.setOpenDeg(28);
        inspectGripper.setExplode(0);
        assetTarget.set(0, 0.01, -0.03);
        asTgtRadius = 0.34; asTgtTheta = -2.35; asTgtPhi = 1.15;
      } else if (a3d.parts[id]) {
        inspectGripper.rig.visible = true;
        Object.entries(inspectGripper.meshes).forEach(([k, m]) => { m.visible = k === id; m.material.wireframe = assetWireframe; });
        inspectGripper.flangeGroup.visible = false;
        inspectGripper.setOpenDeg(0);
        inspectGripper.setExplode(0);
        assetTarget.set(0, 0.01, -0.02);
        asTgtRadius = 0.24; asTgtTheta = -2.2; asTgtPhi = 1.15;
      } else {
        inspectGripper.rig.visible = false;
        const m = makeSceneObject(id);
        if (m) {
          m.rotation.x = -Math.PI / 2; // Z-up -> Y-up
          m.traverse((ch) => { if (ch.isMesh && ch.material) ch.material.wireframe = assetWireframe; });
          assetRoot.add(m);
          currentAssetObj = m;
          const box = new THREE.Box3().setFromObject(m);
          const center = box.getCenter(new THREE.Vector3());
          const size = box.getSize(new THREE.Vector3());
          m.position.y -= box.min.y + 0.095;
          assetTarget.set(center.x, -0.095 + size.y * 0.5, center.z);
          asTgtRadius = Math.max(0.20, size.length() * 1.9);
          asTgtTheta = -2.25; asTgtPhi = 1.05;
        }
      }
      updateBbox();
    }

    function updateBbox() {
      if (bboxHelper) { assetScene.remove(bboxHelper); bboxHelper = null; }
      if (!assetShowBbox) return;
      const targetObj = currentAssetObj || inspectGripper.rig;
      bboxHelper = new THREE.BoxHelper(targetObj, 0x38bdf8);
      assetScene.add(bboxHelper);
    }

    function renderAssetInspector() {
      if (!assetCanvas || !assetCtx) return;
      const w = assetCanvas.width, h = assetCanvas.height;
      glRenderer.setSize(w, h, false);
      glRenderer.setScissorTest(false);
      glRenderer.setViewport(0, 0, w, h);
      assetCam.aspect = w / h;
      assetCam.updateProjectionMatrix();
      glRenderer.render(assetScene, assetCam);
      assetCtx.clearRect(0, 0, w, h);
      assetCtx.drawImage(glRenderer.domElement, 0, 0, w, h);
    }

    // Orbit drag bindings for BOTH live main canvas and asset canvas
    function bindOrbit(canvasEl, onDrag, onWheel) {
      if (!canvasEl) return;
      let drag = false, lx = 0, ly = 0;
      canvasEl.addEventListener("pointerdown", (e) => { drag = true; lx = e.clientX; ly = e.clientY; });
      window.addEventListener("pointermove", (e) => {
        if (!drag) return;
        onDrag(e.clientX - lx, e.clientY - ly);
        lx = e.clientX; ly = e.clientY;
      });
      window.addEventListener("pointerup", () => { drag = false; });
      canvasEl.addEventListener("wheel", (e) => { e.preventDefault(); onWheel(e.deltaY); }, { passive: false });
    }
    bindOrbit(mainCanvas, (dx, dy) => {
      biTgtTheta -= dx * 0.008;
      biTgtPhi = Math.max(0.12, Math.min(1.52, biTgtPhi - dy * 0.008));
    }, (dy) => { biTgtRadius = Math.max(0.32, Math.min(1.25, biTgtRadius + dy * 0.0005)); });
    bindOrbit(assetCanvas, (dx, dy) => {
      asTgtTheta -= dx * 0.009;
      asTgtPhi = Math.max(0.16, Math.min(2.2, asTgtPhi - dy * 0.009));
    }, (dy) => { asTgtRadius = Math.max(0.12, Math.min(0.75, asTgtRadius + dy * 0.0004)); });

    // Keyboard controls when in manual mode
    const keysDown = new Set();
    window.addEventListener("keydown", (e) => {
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "q", "e", " "].includes(k)) {
        if (document.getElementById("view-live").classList.contains("active") && mode === "manual") {
          if (k === " ") {
            e.preventDefault();
            const h = manualState[controlHand];
            h.open = h.open > 32 ? 12 : 52;
            if (callbacks.onManualSync) callbacks.onManualSync(controlHand, h);
          } else {
            keysDown.add(k);
          }
        }
      }
    });
    window.addEventListener("keyup", (e) => keysDown.delete(e.key.toLowerCase()));

    // Animation loop renders ONLY the currently visible view
    loadScenario(scenarioId);
    selectAsset("umi_f3_full");

    function tick(now) {
      requestAnimationFrame(tick);
      const dtSec = Math.min(0.05, (now - lastTickMs) / 1000.0);
      lastTickMs = now;

      const liveActive = document.getElementById("view-live").classList.contains("active");
      const assetActive = document.getElementById("view-assets").classList.contains("active");

      if (liveActive) {
        if (mode === "manual" && keysDown.size) {
          const h = manualState[controlHand];
          const spd = 0.28 * dtSec;
          if (keysDown.has("a")) h.x = Math.max(-0.34, h.x - spd);
          if (keysDown.has("d")) h.x = Math.min(0.34, h.x + spd);
          if (keysDown.has("w")) h.y = Math.min(0.24, h.y + spd);
          if (keysDown.has("s")) h.y = Math.max(-0.24, h.y - spd);
          if (keysDown.has("q")) h.z = Math.max(0.025, h.z - spd);
          if (keysDown.has("e")) h.z = Math.min(0.28, h.z + spd);
          if (callbacks.onManualSync) callbacks.onManualSync(controlHand, h);
        }
        biTheta += (biTgtTheta - biTheta) * 0.16;
        biPhi += (biTgtPhi - biPhi) * 0.16;
        biRadius += (biTgtRadius - biRadius) * 0.16;
        mainCam.position.set(
          biTarget.x + biRadius * Math.sin(biPhi) * Math.sin(biTheta),
          biTarget.y + biRadius * Math.cos(biPhi),
          biTarget.z + biRadius * Math.sin(biPhi) * Math.cos(biTheta)
        );
        mainCam.lookAt(biTarget);
        applyBimanualState(dtSec);
        renderLiveMainAnd6Cams();
      } else if (assetActive) {
        asTheta += (asTgtTheta - asTheta) * 0.16;
        asPhi += (asTgtPhi - asPhi) * 0.16;
        asRadius += (asTgtRadius - asRadius) * 0.16;
        assetCam.position.set(
          assetTarget.x + asRadius * Math.sin(asPhi) * Math.sin(asTheta),
          assetTarget.y + asRadius * Math.cos(asPhi),
          assetTarget.z + asRadius * Math.sin(asPhi) * Math.cos(asTheta)
        );
        assetCam.lookAt(assetTarget);
        renderAssetInspector();
      }
    }
    requestAnimationFrame(tick);

    return {
      setTheme(theme) {
        isDark = theme === "dark";
        const c = new THREE.Color(bgHex());
        biScene.background = c;
        assetScene.background = c;
      },
      setMode(m) { mode = m; },
      setControlHand(h) { controlHand = h; },
      getManualHand(h) { return manualState[h]; },
      setManualHand(h, patch) { Object.assign(manualState[h], patch); },
      setPlaying(p) { playing = p; },
      setSpeed(sp) { speed = sp; },
      setSimTime(t) { simTime = t; },
      setShowFrustums(f) { showFrustums = f; },
      setPreset(name) {
        if (name === "pov") { biTgtTheta = 0.0; biTgtPhi = 0.90; biTgtRadius = 0.80; biTarget.set(0, 0.13, 0.0); }
        else if (name === "side") { biTgtTheta = 1.48; biTgtPhi = 1.15; biTgtRadius = 0.78; biTarget.set(0, 0.11, 0.0); }
        else if (name === "front") { biTgtTheta = Math.PI; biTgtPhi = 1.05; biTgtRadius = 0.78; biTarget.set(0, 0.12, 0.0); }
        else if (name === "top") { biTgtTheta = 0.0; biTgtPhi = 0.14; biTgtRadius = 0.84; biTarget.set(0, 0.02, 0.0); }
      },
      setFaults({ txMm, tiltDeg, occlude, syncDrift, encFreeze }) {
        if (txMm != null) faultTxMm = Number(txMm);
        if (tiltDeg != null) faultTiltDeg = Number(tiltDeg);
        if (occlude != null) faultOcclude = !!occlude;
        if (syncDrift != null) faultSyncDrift = !!syncDrift;
        if (encFreeze != null) {
          if (encFreeze && !faultEncFreeze) frozenRightDeg = manualState.R.open;
          faultEncFreeze = !!encFreeze;
        }
      },
      loadScenario,
      spawnCustomAsset,
      selectAsset,
      setAssetOpenDeg(v) { inspectGripper.setOpenDeg(Number(v)); },
      setAssetExplode(v) { inspectGripper.setExplode(Number(v)); },
      setAssetRobotMode(f) { inspectGripper.setRobotMode(!!f); },
      setAssetWireframe(f) {
        assetWireframe = !!f;
        Object.values(inspectGripper.meshes).forEach((m) => { if (m.material) m.material.wireframe = assetWireframe; });
        if (currentAssetObj) currentAssetObj.traverse((ch) => { if (ch.isMesh && ch.material) ch.material.wireframe = assetWireframe; });
      },
      setAssetBbox(f) { assetShowBbox = !!f; updateBbox(); },
    };
  }

  window.createUnifiedStudio = createUnifiedStudio;
})();
