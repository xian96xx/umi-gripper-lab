/* Interactive Three.js 3D Viewer for Blue & White UMI-F3 Hinged Gripper */
(function () {
  function initGripper3DViewer(opts) {
    const THREE = window.THREE;
    const data3d = window.UMI_GRIPPER_3D;
    const mount = opts.mount;
    if (!mount || !THREE || !data3d) {
      if (mount) {
        mount.innerHTML = '<div style="padding:32px;text-align:center;color:var(--text-2);">3D 引擎资源尚未加载，请刷新页面重试。</div>';
      }
      return null;
    }

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    } catch (e) {
      mount.innerHTML = '<div style="padding:32px;text-align:center;color:var(--text-2);">当前浏览器环境不支持 WebGL 3D 渲染，请切换到支持硬件加速的现代浏览器。</div>';
      return null;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    mount.innerHTML = "";
    mount.appendChild(renderer.domElement);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.domElement.style.touchAction = "none";

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, 16 / 10, 0.01, 5.0);

    // Lighting tailored for Pearl White + Cobalt Blue contrast
    const hemi = new THREE.HemisphereLight(0xf1f5f9, 0x334155, 0.85);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.92);
    keyLight.position.set(-0.42, 0.65, -0.58);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xbfd7ff, 0.42);
    fillLight.position.set(0.55, 0.25, 0.48);
    scene.add(fillLight);

    // Subtle studio floor grid
    const grid = new THREE.GridHelper(0.9, 18, 0x64748b, 0x475569);
    grid.position.y = -0.095;
    scene.add(grid);

    // Theme-aware background
    function applyBg(theme) {
      const dark = theme === "dark";
      scene.background = new THREE.Color(dark ? 0x0f172a : 0x334155);
      grid.material.opacity = dark ? 0.35 : 0.42;
      grid.material.transparent = true;
    }
    applyBg(document.documentElement.getAttribute("data-theme") || "light");

    // Helper: create BufferGeometry from flat arrays
    function makeGeo(verts, faces) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
      g.setIndex(faces);
      g.computeVertexNormals();
      return g;
    }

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

    const root = new THREE.Group();
    scene.add(root);

    const podGroup = new THREE.Group(); // moves with misalignment slider
    root.add(podGroup);

    const ginfo = data3d.geom;
    const [hx, hy, hz] = ginfo.hinge_local;
    const [tx, ty, tz] = ginfo.tcp_local;
    const [sx, sy, sz] = ginfo.slam_imu_local;

    const leftArm = new THREE.Group();
    leftArm.position.set(hx, hy, hz);
    root.add(leftArm);

    const rightArm = new THREE.Group();
    rightArm.position.set(hx, hy, hz);
    root.add(rightArm);

    const meshes = {};
    const selectable = [];
    Object.entries(data3d.parts).forEach(([name, p]) => {
      const mcfg = MAT_DEF[name] || { color: 0xe2e8f0, metalness: 0.1, roughness: 0.4 };
      const mat = new THREE.MeshStandardMaterial({
        color: mcfg.color,
        metalness: mcfg.metalness,
        roughness: mcfg.roughness,
        emissive: new THREE.Color(0x000000),
      });
      const mesh = new THREE.Mesh(makeGeo(p.vertices, p.faces), mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = { partName: name, info: p };
      if (p.frame === "left_hinge") leftArm.add(mesh);
      else if (p.frame === "right_hinge") rightArm.add(mesh);
      else if (name === "part_hinge_hub") root.add(mesh);
      else podGroup.add(mesh);
      meshes[name] = mesh;
      selectable.push(mesh);
    });

    // Dedicated explosion subgroups so lenses/dimples stay tightly attached to their parent parts
    const padLeftGroup = new THREE.Group();
    const padRightGroup = new THREE.Group();
    const opticsGroup = new THREE.Group();
    leftArm.add(padLeftGroup);
    rightArm.add(padRightGroup);
    podGroup.add(opticsGroup);

    // Decorative optics glass + cobalt pill emblem stay with opticsGroup / sensor pod
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x091426, metalness: 0.85, roughness: 0.08 });
    const pupilMat = new THREE.MeshStandardMaterial({ color: 0x1e40af, metalness: 0.7, roughness: 0.12 });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, metalness: 0.15, roughness: 0.35 });
    const glintMat = new THREE.MeshBasicMaterial({ color: 0xbfe6ff });

    function addLens(x, y, z, r, rx, ry) {
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.0035, 28), glassMat);
      disc.position.set(x, y, z);
      disc.rotation.set(Math.PI / 2 + rx, 0, ry);
      opticsGroup.add(disc);
      const pup = new THREE.Mesh(new THREE.SphereGeometry(r * 0.62, 18, 14), pupilMat);
      pup.position.set(x, y, z - 0.0012);
      opticsGroup.add(pup);
    }
    addLens(0, 0.056, -0.0195, 0.0076, 0, 0);
    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.0015, 10, 10), glintMat);
    glint.position.set(0.0018, 0.058, -0.0242);
    opticsGroup.add(glint);
    addLens(-0.0285, 0.0225, -0.0185, 0.0053, 0.10, 0.17);
    addLens(0.0285, 0.0225, -0.0185, 0.0053, 0.10, -0.17);

    const pill = new THREE.Mesh(new THREE.BoxGeometry(0.0085, 0.0035, 0.003), accentMat);
    pill.position.set(0, 0.0235, -0.018);
    const stripPod = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.0024, 0.0024), accentMat);
    stripPod.position.set(0, 0.0068, -0.017);
    const podDecorGroup = new THREE.Group();
    podDecorGroup.add(pill, stripPod);
    podGroup.add(podDecorGroup);

    // Cobalt side accent strips on white scissor arms
    const stripL = new THREE.Mesh(new THREE.BoxGeometry(0.0026, 0.0026, 0.060), accentMat);
    stripL.position.set(-0.0298, 0.0005, -0.058);
    leftArm.add(stripL);
    const stripR = new THREE.Mesh(new THREE.BoxGeometry(0.0026, 0.0026, 0.060), accentMat);
    stripR.position.set(0.0298, 0.0005, -0.058);
    rightArm.add(stripR);

    // Tactile dimples attached to padLeftGroup / padRightGroup so they explode with the blue pads
    const dimpleGeo = new THREE.SphereGeometry(0.00135, 8, 8);
    const dimpleMat = new THREE.MeshStandardMaterial({ color: 0x0f2d6e, roughness: 0.8 });
    (data3d.dimples_left || []).forEach(([dx, dy, dz]) => {
      const s = new THREE.Mesh(dimpleGeo, dimpleMat);
      s.position.set(dx, dy, dz);
      padLeftGroup.add(s);
    });
    (data3d.dimples_right || []).forEach(([dx, dy, dz]) => {
      const s = new THREE.Mesh(dimpleGeo, dimpleMat);
      s.position.set(dx, dy, dz);
      padRightGroup.add(s);
    });

    // Optional Robot Wrist Flange (hidden in handheld mode)
    const flangeGroup = new THREE.Group();
    const slateMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.55, roughness: 0.35 });
    const tiMat = new THREE.MeshStandardMaterial({ color: 0xb0bccb, metalness: 0.72, roughness: 0.25 });
    const pearlMat = new THREE.MeshStandardMaterial({ color: 0xecf1f8, metalness: 0.12, roughness: 0.30 });
    function addCylZ(len, r, z, mat) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 28), mat);
      c.rotation.x = Math.PI / 2;
      c.position.set(0, hy, z);
      flangeGroup.add(c);
    }
    addCylZ(0.022, 0.028, 0.046, slateMat);
    addCylZ(0.016, 0.022, 0.064, tiMat);
    addCylZ(0.116, 0.019, 0.128, pearlMat);
    addCylZ(0.014, 0.0205, 0.088, accentMat);
    flangeGroup.visible = false;
    root.add(flangeGroup);

    // Lever arm & TCP / misaligned TCP markers
    const greenDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.0052, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0x22c55e })
    );
    greenDot.position.set(tx, ty, tz);
    root.add(greenDot);

    const redDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.0055, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xef4444 })
    );
    redDot.position.set(tx, ty, tz);
    root.add(redDot);

    const slamDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.0048, 14, 14),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    slamDot.position.set(sx, sy, sz);
    root.add(slamDot);

    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(sx, sy, sz),
      new THREE.Vector3(tx, ty, tz),
    ]);
    const leverLine = new THREE.Line(
      lineGeo,
      new THREE.LineBasicMaterial({ color: 0xfacc15, linewidth: 2 })
    );
    root.add(leverLine);

    const errLineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(tx, ty, tz),
      new THREE.Vector3(tx, ty, tz),
    ]);
    const errLine = new THREE.Line(
      errLineGeo,
      new THREE.LineBasicMaterial({ color: 0xef4444, linewidth: 2 })
    );
    root.add(errLine);

    // Orbit camera state (smooth damped drag & wheel)
    const target = new THREE.Vector3(0, 0.008, -0.036);
    let sphTheta = -2.42;
    let sphPhi = 1.18;
    let sphRadius = 0.34;
    let tgtTheta = sphTheta, tgtPhi = sphPhi, tgtRadius = sphRadius;

    function updateCamPos() {
      sphTheta += (tgtTheta - sphTheta) * 0.16;
      sphPhi += (tgtPhi - sphPhi) * 0.16;
      sphRadius += (tgtRadius - sphRadius) * 0.16;
      const sinP = Math.sin(sphPhi);
      camera.position.set(
        target.x + sphRadius * sinP * Math.sin(sphTheta),
        target.y + sphRadius * Math.cos(sphPhi),
        target.z + sphRadius * sinP * Math.cos(sphTheta)
      );
      camera.lookAt(target);
    }

    // Pointer drag + click pick
    let dragging = false, moved = false, lastX = 0, lastY = 0;
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    renderer.domElement.addEventListener("pointerdown", (e) => {
      dragging = true;
      moved = false;
      lastX = e.clientX;
      lastY = e.clientY;
    });
    window.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      tgtTheta -= dx * 0.008;
      tgtPhi = Math.max(0.18, Math.min(2.3, tgtPhi - dy * 0.008));
      lastX = e.clientX;
      lastY = e.clientY;
    });
    window.addEventListener("pointerup", (e) => {
      if (dragging && !moved && opts.onSelectPart) {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster.intersectObjects(selectable, false);
        if (hits.length > 0) {
          selectPart(hits[0].object.userData.partName);
        }
      }
      dragging = false;
    });
    renderer.domElement.addEventListener("wheel", (e) => {
      e.preventDefault();
      tgtRadius = Math.max(0.16, Math.min(0.68, tgtRadius + e.deltaY * 0.00035));
    }, { passive: false });

    function selectPart(name) {
      Object.entries(meshes).forEach(([k, m]) => {
        m.material.emissive.setHex(k === name ? 0x1d4ed8 : 0x000000);
        m.material.emissiveIntensity = k === name ? 0.35 : 0.0;
      });
      if (opts.onSelectPart && meshes[name]) {
        opts.onSelectPart(name, meshes[name].userData.info);
      }
    }

    // Dynamic control state
    let openDeg = 28;
    let explodePct = 0;
    let errTxMm = 0;
    let errTiltDeg = 0;
    let robotMode = false;
    let autoPlay = false;
    let animT = 0;

    function syncTransforms() {
      const halfRad = (openDeg * Math.PI) / 360.0;
      leftArm.rotation.y = halfRad;
      rightArm.rotation.y = -halfRad;

      const e = explodePct / 100.0;
      Object.entries(meshes).forEach(([name, mesh]) => {
        const d = EXPLODE_DIR[name] || [0, 0, 0];
        mesh.position.set(d[0] * e, d[1] * e, d[2] * e);
      });
      const pd = EXPLODE_DIR.part_sensor_pod;
      podDecorGroup.position.set(pd[0] * e, pd[1] * e, pd[2] * e);
      const od = EXPLODE_DIR.part_camera_optics;
      opticsGroup.position.set(od[0] * e, od[1] * e, od[2] * e);
      const pl = EXPLODE_DIR.part_pad_left;
      padLeftGroup.position.set(pl[0] * e, pl[1] * e, pl[2] * e);
      const pr = EXPLODE_DIR.part_pad_right;
      padRightGroup.position.set(pr[0] * e, pr[1] * e, pr[2] * e);
      stripL.visible = e < 0.08;
      stripR.visible = e < 0.08;

      const showStraps = !robotMode;
      meshes.part_strap_left.visible = showStraps;
      meshes.part_strap_right.visible = showStraps;
      flangeGroup.visible = robotMode;

      // Misalignment visualization at dorsal SLAM pod -> real TCP swing
      const txM = errTxMm / 1000.0;
      const tiltRad = (errTiltDeg * Math.PI) / 180.0;
      podGroup.position.set(txM, 0, 0);
      podGroup.rotation.set(0, tiltRad, 0);

      // Compute shifted tip position relative to ideal TCP using lever arm
      const v = new THREE.Vector3(tx - sx, ty - sy, tz - sz);
      v.applyAxisAngle(new THREE.Vector3(0, 1, 0), tiltRad);
      const wrongTip = new THREE.Vector3(sx + txM + v.x, sy + v.y, sz + v.z);
      redDot.position.copy(wrongTip);
      redDot.visible = Math.abs(errTxMm) > 0.05 || Math.abs(errTiltDeg) > 0.05;
      slamDot.position.set(sx + txM, sy, sz);

      lineGeo.setFromPoints([new THREE.Vector3(sx + txM, sy, sz), wrongTip]);
      errLineGeo.setFromPoints([new THREE.Vector3(tx, ty, tz), wrongTip]);
      errLine.visible = redDot.visible;

      const shiftMm = Math.hypot(wrongTip.x - tx, wrongTip.y - ty, wrongTip.z - tz) * 1000.0;
      if (opts.onTipShift) opts.onTipShift(shiftMm);
    }

    function resize() {
      const w = mount.clientWidth || 640;
      const h = mount.clientHeight || 420;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    resize();
    window.addEventListener("resize", resize);

    let rafId = 0;
    function tick() {
      rafId = requestAnimationFrame(tick);
      if (autoPlay) {
        animT += 0.035;
        openDeg = 46 + Math.sin(animT) * 38;
        if (opts.onOpenDegChange) opts.onOpenDegChange(Math.round(openDeg));
      }
      syncTransforms();
      updateCamPos();
      renderer.render(scene, camera);
    }
    tick();

    return {
      setOpenDeg(v) { openDeg = Number(v); autoPlay = false; },
      setAutoPlay(flag) { autoPlay = !!flag; },
      setExplode(v) { explodePct = Number(v); },
      setError(txMm, tiltDeg) { errTxMm = Number(txMm); errTiltDeg = Number(tiltDeg); },
      setRobotMode(flag) { robotMode = !!flag; },
      setTheme(theme) { applyBg(theme); },
      resize,
      selectPart,
      setPreset(name) {
        if (name === "hero") { tgtTheta = -2.42; tgtPhi = 1.18; tgtRadius = 0.34; }
        else if (name === "side") { tgtTheta = Math.PI / 2; tgtPhi = 1.50; tgtRadius = 0.34; }
        else if (name === "top") { tgtTheta = Math.PI; tgtPhi = 0.22; tgtRadius = 0.36; }
        else if (name === "front") { tgtTheta = Math.PI; tgtPhi = 1.38; tgtRadius = 0.31; }
      },
      destroy() { cancelAnimationFrame(rafId); renderer.dispose(); },
    };
  }

  window.initGripper3DViewer = initGripper3DViewer;
})();
