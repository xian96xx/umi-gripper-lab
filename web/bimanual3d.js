/* Real-time Dual-Gripper (Left + Right UMI-F3) 3D Stage, 8-Channel Timestamp Sync & Live Oscilloscope */
(function () {
  function initBimanualStudio() {
    const THREE = window.THREE;
    const g3d = window.UMI_GRIPPER_3D;
    const bi = window.UMI_BIMANUAL;
    const mount = document.getElementById("bi3dMount");
    const videoEl = document.getElementById("bi6camVideo");
    if (!mount || !THREE || !g3d || !bi || !bi.sessions) return null;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    } catch (e) {
      mount.innerHTML = '<div style="padding:28px;text-align:center;color:var(--text-2);">当前浏览器不支持 WebGL。</div>';
      return null;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    mount.innerHTML = "";
    mount.appendChild(renderer.domElement);
    renderer.domElement.style.cssText = "width:100%;height:100%;display:block;touch-action:none;";

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(44, 16 / 10, 0.01, 5.0);

    // Coordinate mapping: MuJoCo (Z-up, +Y away/front) -> Three.js (Y-up, -Z forward)
    // Apply world quaternion rotation Rx(-90°) on a container group so all MuJoCo pos/quat map verbatim!
    const mjWorld = new THREE.Group();
    mjWorld.rotation.x = -Math.PI / 2;
    scene.add(mjWorld);

    const hemi = new THREE.HemisphereLight(0xf1f5f9, 0x334155, 0.90);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.95);
    keyLight.position.set(0.5, 0.9, 0.7);
    keyLight.castShadow = true;
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xc2dcff, 0.45);
    fillLight.position.set(-0.6, 0.5, -0.5);
    scene.add(fillLight);

    const grid = new THREE.GridHelper(1.2, 24, 0x64748b, 0x475569);
    grid.position.y = 0.0;
    scene.add(grid);

    function applyTheme(mode) {
      const dark = mode === "dark";
      scene.background = new THREE.Color(dark ? 0x0f172a : 0x334155);
      grid.material.opacity = dark ? 0.36 : 0.44;
      grid.material.transparent = true;
    }
    applyTheme(document.documentElement.getAttribute("data-theme") || "light");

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

    const sharedGeos = {};
    Object.entries(g3d.parts).forEach(([name, p]) => {
      sharedGeos[name] = makeGeo(p.vertices, p.faces);
    });
    const [hx, hy, hz] = g3d.geom.hinge_local;

    function buildGripperRig(tagColorHex) {
      const rig = new THREE.Group();
      const lArm = new THREE.Group();
      lArm.position.set(hx, hy, hz);
      const rArm = new THREE.Group();
      rArm.position.set(hx, hy, hz);
      rig.add(lArm, rArm);

      Object.entries(g3d.parts).forEach(([name, p]) => {
        const mc = MAT_DEF[name] || { color: 0xe2e8f0, metalness: 0.1, roughness: 0.4 };
        const mat = new THREE.MeshStandardMaterial({ color: mc.color, metalness: mc.metalness, roughness: mc.roughness });
        const m = new THREE.Mesh(sharedGeos[name], mat);
        if (p.frame === "left_hinge") lArm.add(m);
        else if (p.frame === "right_hinge") rArm.add(m);
        else rig.add(m);
      });

      // Tiny colored hand tag ring on rear hinge top for instant L/R distinction
      const tag = new THREE.Mesh(
        new THREE.SphereGeometry(0.0085, 14, 14),
        new THREE.MeshBasicMaterial({ color: tagColorHex })
      );
      tag.position.set(0, 0.078, 0.004);
      rig.add(tag);

      // 3-camera FOV frustum wireframes (top RGB + dual SLAM)
      const frustumGroup = new THREE.Group();
      function addFrustum(ox, oy, oz, tx, ty, tz, hw, hh, hex) {
        const pts = [
          new THREE.Vector3(ox, oy, oz), new THREE.Vector3(tx - hw, ty - hh, tz),
          new THREE.Vector3(ox, oy, oz), new THREE.Vector3(tx + hw, ty - hh, tz),
          new THREE.Vector3(ox, oy, oz), new THREE.Vector3(tx + hw, ty + hh, tz),
          new THREE.Vector3(ox, oy, oz), new THREE.Vector3(tx - hw, ty + hh, tz),
          new THREE.Vector3(tx - hw, ty - hh, tz), new THREE.Vector3(tx + hw, ty - hh, tz),
          new THREE.Vector3(tx + hw, ty - hh, tz), new THREE.Vector3(tx + hw, ty + hh, tz),
          new THREE.Vector3(tx + hw, ty + hh, tz), new THREE.Vector3(tx - hw, ty + hh, tz),
          new THREE.Vector3(tx - hw, ty + hh, tz), new THREE.Vector3(tx - hw, ty - hh, tz),
        ];
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        const line = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: hex, transparent: true, opacity: 0.72 }));
        frustumGroup.add(line);
      }
      addFrustum(0, 0.056, -0.024, 0, -0.012, -0.155, 0.068, 0.048, tagColorHex);       // RGB
      addFrustum(-0.030, 0.022, -0.022, -0.062, 0.0, -0.145, 0.050, 0.036, 0x22c55e);  // SLAM-L
      addFrustum(0.030, 0.022, -0.022, 0.062, 0.0, -0.145, 0.050, 0.036, 0xf59e0b);    // SLAM-R
      frustumGroup.visible = true;
      rig.add(frustumGroup);

      return { rig, lArm, rArm, frustumGroup };
    }

    const leftRig = buildGripperRig(0x3b82f6);  // Blue = Left hand
    const rightRig = buildGripperRig(0xf59e0b); // Amber = Right hand
    mjWorld.add(leftRig.rig, rightRig.rig);

    // Task object container rebuilt per scenario
    const objGroup = new THREE.Group();
    mjWorld.add(objGroup);
    let dynMeshes = {};

    function loadScenarioObjects(sc) {
      while (objGroup.children.length) objGroup.remove(objGroup.children[0]);
      dynMeshes = {};
      const sObjs = g3d.scene_objects || {};

      function addMeshObj(name, posArr) {
        if (name === "socket_block") {
          const sb = new THREE.Group();
          const cyl = new THREE.Mesh(
            new THREE.CylinderGeometry(0.042, 0.042, 0.044, 24),
            new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 })
          );
          cyl.rotation.x = Math.PI / 2;
          cyl.position.z = 0.022;
          const ring = new THREE.Mesh(
            new THREE.TorusGeometry(0.015, 0.0022, 10, 24),
            new THREE.MeshBasicMaterial({ color: 0x22d3ee })
          );
          ring.position.z = 0.045;
          sb.add(cyl, ring);
          sb.position.set(posArr[0], posArr[1], posArr[2]);
          objGroup.add(sb);
          return sb;
        }
        if (name === "peg_obj") {
          const pg = new THREE.Mesh(
            new THREE.CylinderGeometry(0.010, 0.010, 0.078, 20),
            new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.35 })
          );
          pg.rotation.x = Math.PI / 2;
          pg.geometry.translate(0, 0.039, 0);
          objGroup.add(pg);
          return pg;
        }
        const def = sObjs[name];
        if (!def) return null;
        const m = new THREE.Mesh(
          makeGeo(def.vertices, def.faces),
          new THREE.MeshStandardMaterial({ color: new THREE.Color(def.rgb[0], def.rgb[1], def.rgb[2]), roughness: 0.42 })
        );
        if (posArr) m.position.set(posArr[0], posArr[1], posArr[2]);
        objGroup.add(m);
        return m;
      }

      (sc.static_objs || []).forEach((so) => addMeshObj(so.name, so.pos));
      (sc.dynamic_objs || []).forEach((dn) => {
        const m = addMeshObj(dn, [0, 0, 0]);
        if (m) dynMeshes[dn] = m;
      });
    }

    // Orbit camera presets (Three.js Y-up coordinates)
    const camTarget = new THREE.Vector3(0, 0.08, 0.0);
    let sphTheta = 0.0, sphPhi = 0.88, sphRadius = 0.62;
    let tgtTheta = sphTheta, tgtPhi = sphPhi, tgtRadius = sphRadius;

    function setPreset(name) {
      if (name === "pov") {
        // Operator first-person chest/head view framing both full trinocular pods + table
        tgtTheta = 0.0; tgtPhi = 0.90; tgtRadius = 0.80; camTarget.set(0, 0.13, 0.0);
      } else if (name === "side") {
        tgtTheta = 1.48; tgtPhi = 1.15; tgtRadius = 0.78; camTarget.set(0, 0.11, 0.0);
      } else if (name === "front") {
        tgtTheta = Math.PI; tgtPhi = 1.05; tgtRadius = 0.78; camTarget.set(0, 0.12, 0.0);
      } else if (name === "top") {
        tgtTheta = 0.0; tgtPhi = 0.14; tgtRadius = 0.84; camTarget.set(0, 0.02, 0.0);
      }
    }

    let dragging = false, lx = 0, ly = 0;
    renderer.domElement.addEventListener("pointerdown", (e) => { dragging = true; lx = e.clientX; ly = e.clientY; });
    window.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      tgtTheta -= (e.clientX - lx) * 0.008;
      tgtPhi = Math.max(0.12, Math.min(1.52, tgtPhi - (e.clientY - ly) * 0.008));
      lx = e.clientX; ly = e.clientY;
    });
    window.addEventListener("pointerup", () => { dragging = false; });
    renderer.domElement.addEventListener("wheel", (e) => {
      e.preventDefault();
      tgtRadius = Math.max(0.28, Math.min(1.2, tgtRadius + e.deltaY * 0.0005));
    }, { passive: false });

    // Scenario & playback state
    let curScenarioId = "bimanual_bottle_pack";
    let driftInjected = false;
    let simTime = 0;
    let playing = true;
    let speed = 1.0;

    function curScenario() { return bi.sessions[curScenarioId]; }

    function selectScenario(id) {
      if (!bi.sessions[id]) return;
      curScenarioId = id;
      const sc = curScenario();
      loadScenarioObjects(sc);
      if (videoEl) {
        videoEl.src = sc.video_rel;
        videoEl.currentTime = 0;
        videoEl.playbackRate = speed;
        if (playing) videoEl.play().catch(() => {});
      }
      simTime = 0;
      const desc = document.getElementById("biDesc");
      if (desc) desc.textContent = sc.desc_zh;
      const rng = document.getElementById("biScrub");
      if (rng) { rng.max = sc.duration_s; rng.value = 0; }
    }

    // Live 8-channel timestamp table + Canvas oscilloscope
    const scopeCanvas = document.getElementById("biScopeCanvas");
    const scopeCtx = scopeCanvas ? scopeCanvas.getContext("2d") : null;

    function updateTelemetryPanels(frame) {
      const tMs = Math.round(frame.t * 1000);
      const off = { ...frame.offsets_ms };
      if (driftInjected) {
        off.R_rgb_cam = Number((off.R_rgb_cam + 68.0).toFixed(1));
        off.R_slam_l_cam = Number((off.R_slam_l_cam + 66.5).toFixed(1));
        off.R_slam_r_cam = Number((off.R_slam_r_cam + 67.2).toFixed(1));
        off.R_enc = Number((off.R_enc + 64.0).toFixed(1));
      }
      const maxDt = Math.max(...Object.values(off).map((v) => Math.abs(v)));
      const syncBad = maxDt > 15.0;

      const dtBadge = document.getElementById("biMaxDtBadge");
      if (dtBadge) {
        dtBadge.textContent = `max Δt = ${maxDt.toFixed(1)} ms${syncBad ? " · 错帧告警" : " · 同步正常"}`;
        dtBadge.className = `pill ${syncBad ? "FAIL" : "PASS"}`;
      }
      const distBadge = document.getElementById("biDistBadge");
      if (distBadge) distBadge.textContent = `双手间距 ${frame.inter_hand_mm.toFixed(0)} mm`;

      const chMeta = [
        ["L_rgb_cam", "左爪 RGB", "30 Hz", "#3b82f6"],
        ["L_slam_l_cam", "左爪 SLAM-L", "60 Hz", "#16a34a"],
        ["L_slam_r_cam", "左爪 SLAM-R", "60 Hz", "#0ea5e9"],
        ["L_enc", "左爪 磁编", "100 Hz", "#6366f1"],
        ["R_rgb_cam", "右爪 RGB", "30 Hz", "#f59e0b"],
        ["R_slam_l_cam", "右爪 SLAM-L", "60 Hz", "#16a34a"],
        ["R_slam_r_cam", "右爪 SLAM-R", "60 Hz", "#0ea5e9"],
        ["R_enc", "右爪 磁编", "100 Hz", "#6366f1"],
      ];
      const box = document.getElementById("biSyncGrid");
      if (box) {
        box.innerHTML = chMeta
          .map(([k, lbl, hz, col]) => {
            const o = off[k] || 0;
            const bad = Math.abs(o) > 15.0;
            const pct = Math.min(100, Math.abs(o) / 75.0 * 100);
            return `<div class="sync-row ${bad ? "bad" : ""}">
              <span class="sync-name"><i style="background:${col};"></i>${lbl} <small>${hz}</small></span>
              <span class="sync-ts">${(tMs + o).toFixed(0)} ms (${o >= 0 ? "+" : ""}${o.toFixed(1)})</span>
              <div class="sync-bar"><b style="width:${pct}%;background:${bad ? "#dc2626" : "#16a34a"};"></b></div>
            </div>`;
          })
          .join("");
      }

      // Draw live dual-waveform oscilloscope
      if (scopeCtx && scopeCanvas) {
        const sc = curScenario();
        const frames = sc.frames;
        const w = scopeCanvas.width, h = scopeCanvas.height;
        const dark = document.documentElement.getAttribute("data-theme") === "dark";
        scopeCtx.fillStyle = dark ? "#0f172a" : "#f8fafc";
        scopeCtx.fillRect(0, 0, w, h);

        // Grid lines
        scopeCtx.strokeStyle = dark ? "#1e293b" : "#e2e8f0";
        scopeCtx.lineWidth = 1;
        for (let i = 1; i < 4; i++) {
          const gy = (h / 4) * i;
          scopeCtx.beginPath(); scopeCtx.moveTo(0, gy); scopeCtx.lineTo(w, gy); scopeCtx.stroke();
        }
        // Threshold line at bottom panel (jerk 60 m/s³ is top of lower half)
        const midY = h * 0.54;
        scopeCtx.fillStyle = dark ? "#94a3b8" : "#64748b";
        scopeCtx.font = "11px sans-serif";
        scopeCtx.fillText("开合角 (0°~100°)  蓝=左爪  橙=右爪", 10, 15);
        scopeCtx.fillText("轨迹急动度 (m/s³)  红虚线=60", 10, midY + 14);

        function plotLine(getter, yTop, yBot, maxVal, color) {
          scopeCtx.strokeStyle = color;
          scopeCtx.lineWidth = 2;
          scopeCtx.beginPath();
          frames.forEach((fr, idx) => {
            const x = (idx / Math.max(1, frames.length - 1)) * (w - 16) + 8;
            const v = Math.min(maxVal, Math.max(0, getter(fr)));
            const y = yBot - (v / maxVal) * (yBot - yTop);
            if (idx === 0) scopeCtx.moveTo(x, y); else scopeCtx.lineTo(x, y);
          });
          scopeCtx.stroke();
        }
        plotLine((f) => f.l_open_deg, 22, midY - 10, 70, "#3b82f6");
        plotLine((f) => f.r_open_deg, 22, midY - 10, 70, "#f59e0b");
        plotLine((f) => f.l_jerk, midY + 20, h - 10, 75, "#0ea5e9");
        plotLine((f) => f.r_jerk, midY + 20, h - 10, 75, "#f97316");

        // Red dashed jerk threshold (60 m/s³)
        const thrY = (h - 10) - (60 / 75) * (h - 10 - (midY + 20));
        scopeCtx.setLineDash([4, 4]);
        scopeCtx.strokeStyle = "#dc2626";
        scopeCtx.lineWidth = 1;
        scopeCtx.beginPath(); scopeCtx.moveTo(8, thrY); scopeCtx.lineTo(w - 8, thrY); scopeCtx.stroke();
        scopeCtx.setLineDash([]);

        // Playhead cursor
        const px = (frame.t / Math.max(0.01, sc.duration_s)) * (w - 16) + 8;
        scopeCtx.strokeStyle = dark ? "#e2e8f0" : "#0f172a";
        scopeCtx.lineWidth = 1.5;
        scopeCtx.beginPath(); scopeCtx.moveTo(px, 0); scopeCtx.lineTo(px, h); scopeCtx.stroke();
      }
    }

    function applyFrame(t) {
      const sc = curScenario();
      const frames = sc.frames;
      if (!frames || !frames.length) return;
      const idx = Math.min(frames.length - 1, Math.max(0, Math.floor((t / sc.duration_s) * (frames.length - 1))));
      const fr = frames[idx];

      leftRig.rig.position.set(fr.l_pos[0], fr.l_pos[1], fr.l_pos[2]);
      leftRig.rig.quaternion.set(fr.l_quat[0], fr.l_quat[1], fr.l_quat[2], fr.l_quat[3]);
      const la = (fr.l_open_deg * Math.PI) / 360.0;
      leftRig.lArm.rotation.y = la;
      leftRig.rArm.rotation.y = -la;

      rightRig.rig.position.set(fr.r_pos[0], fr.r_pos[1], fr.r_pos[2]);
      rightRig.rig.quaternion.set(fr.r_quat[0], fr.r_quat[1], fr.r_quat[2], fr.r_quat[3]);
      const ra = (fr.r_open_deg * Math.PI) / 360.0;
      rightRig.lArm.rotation.y = ra;
      rightRig.rArm.rotation.y = -ra;

      Object.entries(fr.objs || {}).forEach(([oname, ost]) => {
        const m = dynMeshes[oname];
        if (!m) return;
        m.position.set(ost.pos[0], ost.pos[1], ost.pos[2]);
        m.quaternion.set(ost.quat[0], ost.quat[1], ost.quat[2], ost.quat[3]);
      });

      const rng = document.getElementById("biScrub");
      const lbl = document.getElementById("biTimeLbl");
      if (rng && !rng.matches(":active")) rng.value = fr.t.toFixed(2);
      if (lbl) lbl.textContent = `${fr.t.toFixed(2)}s / ${sc.duration_s.toFixed(2)}s`;
      updateTelemetryPanels(fr);
    }

    function resize() {
      const w = mount.clientWidth || 600;
      const h = mount.clientHeight || 380;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }

    // Wire UI controls
    document.querySelectorAll("[data-biscenario]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-biscenario]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        selectScenario(btn.dataset.biscenario);
      });
    });
    document.querySelectorAll("[data-bipreset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-bipreset]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        setPreset(btn.dataset.bipreset);
      });
    });
    document.getElementById("biToggleFrustum").addEventListener("click", (e) => {
      const show = !leftRig.frustumGroup.visible;
      leftRig.frustumGroup.visible = show;
      rightRig.frustumGroup.visible = show;
      e.currentTarget.classList.toggle("active", show);
      e.currentTarget.textContent = show ? "隐藏 6 路视锥" : "显示 6 路视锥";
    });
    const playBtn = document.getElementById("biPlayBtn");
    playBtn.addEventListener("click", () => {
      playing = !playing;
      playBtn.textContent = playing ? "暂停" : "播放";
      if (videoEl) {
        if (playing) videoEl.play().catch(() => {});
        else videoEl.pause();
      }
    });
    document.getElementById("biScrub").addEventListener("input", (e) => {
      simTime = Number(e.target.value);
      if (videoEl) videoEl.currentTime = simTime;
      applyFrame(simTime);
    });
    document.getElementById("biSpeedSel").addEventListener("change", (e) => {
      speed = Number(e.target.value);
      if (videoEl) videoEl.playbackRate = speed;
    });
    const driftBtn = document.getElementById("biDriftBtn");
    driftBtn.addEventListener("click", () => {
      driftInjected = !driftInjected;
      driftBtn.textContent = driftInjected ? "一键帧头时间戳重对齐" : "演练右爪时钟漂移 (68 ms)";
      driftBtn.className = `act-btn ${driftInjected ? "pass" : "pipe"}`;
      applyFrame(simTime);
    });

    selectScenario("bimanual_bottle_pack");
    setPreset("pov");
    resize();
    window.addEventListener("resize", resize);

    let lastTs = performance.now();
    function tick(now) {
      requestAnimationFrame(tick);
      const dtSec = Math.min(0.1, (now - lastTs) / 1000.0);
      lastTs = now;
      const sc = curScenario();
      if (playing) {
        if (videoEl && !videoEl.paused && videoEl.readyState >= 2) {
          // Only pull from videoEl when playing smoothly to keep 3D & video locked
          simTime = videoEl.currentTime;
        } else {
          simTime = (simTime + dtSec * speed) % sc.duration_s;
        }
      }
      sphTheta += (tgtTheta - sphTheta) * 0.16;
      sphPhi += (tgtPhi - sphPhi) * 0.16;
      sphRadius += (tgtRadius - sphRadius) * 0.16;
      camera.position.set(
        camTarget.x + sphRadius * Math.sin(sphPhi) * Math.sin(sphTheta),
        camTarget.y + sphRadius * Math.cos(sphPhi),
        camTarget.z + sphRadius * Math.sin(sphPhi) * Math.cos(sphTheta)
      );
      camera.lookAt(camTarget);
      applyFrame(simTime);
      renderer.render(scene, camera);
    }
    requestAnimationFrame(tick);

    return { resize, setTheme: applyTheme, selectScenario };
  }

  window.initBimanualStudio = initBimanualStudio;
})();
